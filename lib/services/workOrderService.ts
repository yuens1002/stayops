/**
 * Work-order service (Track B, D3) — the prescribed-workflow status machine.
 *
 * docs/PLAN.md "Prescribed workflows": the core business rule of the app is
 * THE SUBMIT GATE — a work order cannot reach `submitted_for_review` while
 * any prescribed step lacks a completion satisfying its template
 * requirements (photo / note / stock levels).
 *
 * Status machine (work_order_status enum, frozen T1 contract):
 *
 *   requested → assigned → in_progress → submitted_for_review → approved → paid
 *                                              ⇅
 *                                        needs_revision
 *
 * "Accept" is NOT a status (the enum has none): accepting an `assigned` job
 * stamps `accepted_at` and moves it into the contractor's active list
 * (lib/db/schema/workflows.ts). `startWorkOrder` requires that stamp, so the
 * effective flow is requested→assigned→(accept)→in_progress.
 *
 * needs_revision requires a non-empty review note and REOPENS step
 * completions: recording is permitted again (see STEP_RECORDING_STATUSES)
 * and resubmission passes back through the same submit gate.
 *
 * Approval mirrors the recorded cost into `expenses` (reporting source of
 * truth for work-order costs); actual contractor payment happens outside
 * the app and is tracked by the approved→paid transition.
 */
import { and, asc, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  expenses,
  units,
  workflowTemplateSteps,
  workflowTypeEnum,
  workOrderRequestedByEnum,
  workOrders,
  workOrderStatusEnum,
  workOrderStepCompletions,
  type StockLevel,
} from "@/lib/db/schema";

export type WorkOrder = typeof workOrders.$inferSelect;
export type WorkOrderStatus = (typeof workOrderStatusEnum.enumValues)[number];
export type WorkflowTemplateStep = typeof workflowTemplateSteps.$inferSelect;
export type WorkOrderStepCompletion =
  typeof workOrderStepCompletions.$inferSelect;
export type Expense = typeof expenses.$inferSelect;

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type WorkOrderErrorCode =
  | "WORK_ORDER_NOT_FOUND"
  | "STEP_NOT_FOUND"
  | "INVALID_TRANSITION"
  | "NOT_ACCEPTED"
  | "ALREADY_ACCEPTED"
  | "REVIEW_NOTE_REQUIRED"
  | "STEP_RECORDING_CLOSED"
  | "STEP_REQUIREMENTS_UNMET"
  | "SUBMIT_GATE_UNMET"
  | "EDIT_WINDOW_CLOSED";

export class WorkOrderServiceError extends Error {
  constructor(
    readonly code: WorkOrderErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "WorkOrderServiceError";
  }
}

// ---------------------------------------------------------------------------
// Status machine (data-driven — single source of truth for legal transitions)
// ---------------------------------------------------------------------------

export const WORK_ORDER_TRANSITIONS = {
  requested: ["assigned"],
  assigned: ["in_progress"],
  in_progress: ["submitted_for_review"],
  submitted_for_review: ["approved", "needs_revision"],
  needs_revision: ["submitted_for_review"],
  approved: ["paid"],
  paid: [],
} as const satisfies Record<WorkOrderStatus, readonly WorkOrderStatus[]>;

/**
 * Statuses in which step completions may be recorded. `needs_revision` is
 * here BY DESIGN — request-changes reopens the checklist (PLAN.md:
 * "needs_revision re-opens the contractor checklist editable").
 */
export const STEP_RECORDING_STATUSES = [
  "in_progress",
  "needs_revision",
] as const satisfies readonly WorkOrderStatus[];

function assertTransition(current: WorkOrderStatus, next: WorkOrderStatus) {
  const allowed: readonly WorkOrderStatus[] = WORK_ORDER_TRANSITIONS[current];
  if (!allowed.includes(next)) {
    throw new WorkOrderServiceError(
      "INVALID_TRANSITION",
      `Cannot transition work order from "${current}" to "${next}".`,
    );
  }
}

/**
 * Guarded status update: the WHERE clause re-checks the expected current
 * status so a concurrent transition loses instead of silently clobbering.
 */
async function transitionWorkOrder(
  id: string,
  from: WorkOrderStatus,
  to: WorkOrderStatus,
  extra: Partial<typeof workOrders.$inferInsert> = {},
): Promise<WorkOrder> {
  assertTransition(from, to);
  const [updated] = await db
    .update(workOrders)
    .set({ status: to, ...extra })
    .where(and(eq(workOrders.id, id), eq(workOrders.status, from)))
    .returning();
  if (!updated) {
    throw new WorkOrderServiceError(
      "INVALID_TRANSITION",
      `Work order ${id} is no longer in status "${from}".`,
    );
  }
  return updated;
}

async function requireWorkOrder(id: string): Promise<WorkOrder> {
  const [row] = await db
    .select()
    .from(workOrders)
    .where(eq(workOrders.id, id))
    .limit(1);
  if (!row) {
    throw new WorkOrderServiceError(
      "WORK_ORDER_NOT_FOUND",
      `Work order ${id} not found.`,
    );
  }
  return row;
}

// ---------------------------------------------------------------------------
// Input schemas (Zod at the service boundary; agent tools reuse these)
// ---------------------------------------------------------------------------

const stockLevelSchema: z.ZodType<StockLevel> = z.enum([
  "stocked",
  "low",
  "out",
]);

export const createWorkOrderInputSchema = z.object({
  unitId: z.uuid(),
  type: z.enum(workflowTypeEnum.enumValues),
  scope: z.string().trim().min(1),
  bookingId: z.uuid().optional(),
  workflowTemplateId: z.uuid().optional(),
  scheduledAt: z.coerce.date().optional(),
  requestedBy: z.enum(workOrderRequestedByEnum.enumValues).default("owner"),
  notes: z.string().trim().min(1).optional(),
});
export type CreateWorkOrderInput = z.input<typeof createWorkOrderInputSchema>;

export const recordStepCompletionInputSchema = z.object({
  workOrderId: z.uuid(),
  stepId: z.uuid(),
  note: z.string().trim().min(1).optional(),
  /** Blob URLs returned by the upload endpoint (lib/uploads/contract.ts). */
  photoUrls: z.array(z.url()).optional(),
  stockLevels: z.record(z.string(), stockLevelSchema).optional(),
});
export type RecordStepCompletionInput = z.input<
  typeof recordStepCompletionInputSchema
>;

export const approveWorkOrderInputSchema = z.object({
  workOrderId: z.uuid(),
  /** Approved cost — required: approval is what records + mirrors the cost. */
  costCents: z.number().int().nonnegative(),
  /** Optional bookkeeping note for the mirrored expense row. */
  expenseNotes: z.string().trim().min(1).optional(),
});
export type ApproveWorkOrderInput = z.input<typeof approveWorkOrderInputSchema>;

// ---------------------------------------------------------------------------
// Requirement gate (shared by per-step recording and the submit gate)
// ---------------------------------------------------------------------------

type StepEvidence = Pick<
  WorkOrderStepCompletion,
  "note" | "photoUrls" | "stockLevels"
>;

/**
 * What a completion is still missing for a given template step. Empty array
 * means the step's requirements are satisfied. `evidence: null` means no
 * completion exists at all.
 */
export function stepRequirementGaps(
  step: WorkflowTemplateStep,
  evidence: StepEvidence | null,
): string[] {
  if (!evidence) return ["completion"];
  const gaps: string[] = [];
  if (step.requiresPhoto && !(evidence.photoUrls?.length ?? 0)) {
    gaps.push("photo");
  }
  if (step.requiresNote && !evidence.note?.trim()) {
    gaps.push("note");
  }
  for (const item of step.stockItems ?? []) {
    if (!evidence.stockLevels?.[item]) {
      gaps.push(`stock level: ${item}`);
    }
  }
  return gaps;
}

export interface SubmitGap {
  stepId: string;
  label: string;
  missing: string[];
}

export interface WorkOrderChecklist {
  workOrder: WorkOrder;
  /** Prescribed steps in template order; empty when no template attached. */
  steps: WorkflowTemplateStep[];
  completions: WorkOrderStepCompletion[];
}

/** Work order + prescribed steps + recorded completions (contractor surface + gate). */
export async function getWorkOrderChecklist(
  workOrderId: string,
): Promise<WorkOrderChecklist> {
  const workOrder = await requireWorkOrder(workOrderId);
  const steps = workOrder.workflowTemplateId
    ? await db
        .select()
        .from(workflowTemplateSteps)
        .where(eq(workflowTemplateSteps.templateId, workOrder.workflowTemplateId))
        .orderBy(asc(workflowTemplateSteps.order))
    : [];
  const completions = await db
    .select()
    .from(workOrderStepCompletions)
    .where(eq(workOrderStepCompletions.workOrderId, workOrderId));
  return { workOrder, steps, completions };
}

/**
 * THE SUBMIT GATE, as a query: every prescribed step must have a completion
 * row satisfying its requirements. Non-empty result ⇒ submission is refused.
 * Exported so the contractor surface/tools can show remaining work with the
 * exact same rule the server enforces.
 */
export async function getSubmitGaps(workOrderId: string): Promise<SubmitGap[]> {
  const { steps, completions } = await getWorkOrderChecklist(workOrderId);
  const byStepId = new Map(completions.map((c) => [c.stepId, c]));
  return steps
    .map((step) => ({
      stepId: step.id,
      label: step.label,
      missing: stepRequirementGaps(step, byStepId.get(step.id) ?? null),
    }))
    .filter((gap) => gap.missing.length > 0);
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

/**
 * Create a work order in `requested`. Callers: owner chat, guest
 * report-a-problem (D8), calendar-sync turnover auto-create (D6,
 * requestedBy="system").
 */
export async function createWorkOrder(
  input: CreateWorkOrderInput,
): Promise<WorkOrder> {
  const parsed = createWorkOrderInputSchema.parse(input);
  const [row] = await db.insert(workOrders).values(parsed).returning();
  return row;
}

/** Work orders assigned to a contact, newest first (contractor job list). */
export async function listWorkOrdersByContact(
  contactId: string,
): Promise<WorkOrder[]> {
  return db
    .select()
    .from(workOrders)
    .where(eq(workOrders.contactId, contactId))
    .orderBy(desc(workOrders.createdAt));
}

/**
 * Portfolio-wide work orders, newest first (owner Jobs + Calendar surfaces).
 * Optional filters: by `statuses`, and by a half-open `scheduledAt` window
 * (`[scheduledFrom, scheduledTo)`) for the calendar's turnover/maintenance
 * markers — a window filter also excludes rows with no `scheduledAt`, which is
 * intended (an unscheduled job has no marker day). No filter returns them all.
 */
export async function listWorkOrders(filter?: {
  statuses?: readonly WorkOrderStatus[];
  scheduledFrom?: Date;
  scheduledTo?: Date;
}): Promise<WorkOrder[]> {
  const conditions = [
    filter?.statuses && filter.statuses.length > 0
      ? inArray(workOrders.status, [...filter.statuses])
      : undefined,
    filter?.scheduledFrom
      ? gte(workOrders.scheduledAt, filter.scheduledFrom)
      : undefined,
    filter?.scheduledTo
      ? lt(workOrders.scheduledAt, filter.scheduledTo)
      : undefined,
  ].filter((c) => c !== undefined);
  return db
    .select()
    .from(workOrders)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(workOrders.createdAt));
}

/** requested → assigned; attaches the contractor contact. */
export async function assignWorkOrder(
  workOrderId: string,
  contactId: string,
  scheduledAt?: Date,
): Promise<WorkOrder> {
  const workOrder = await requireWorkOrder(workOrderId);
  return transitionWorkOrder(workOrderId, workOrder.status, "assigned", {
    contactId,
    ...(scheduledAt ? { scheduledAt } : {}),
  });
}

/**
 * Accept an assigned job: stamps `accepted_at` (status stays `assigned` —
 * "accepted" is not an enum status; see module doc). Accepting twice throws.
 */
export async function acceptWorkOrder(workOrderId: string): Promise<WorkOrder> {
  const workOrder = await requireWorkOrder(workOrderId);
  if (workOrder.status !== "assigned") {
    throw new WorkOrderServiceError(
      "INVALID_TRANSITION",
      `Only an "assigned" work order can be accepted (status: "${workOrder.status}").`,
    );
  }
  if (workOrder.acceptedAt) {
    throw new WorkOrderServiceError(
      "ALREADY_ACCEPTED",
      `Work order ${workOrderId} was already accepted at ${workOrder.acceptedAt.toISOString()}.`,
    );
  }
  const [updated] = await db
    .update(workOrders)
    .set({ acceptedAt: new Date() })
    .where(and(eq(workOrders.id, workOrderId), eq(workOrders.status, "assigned")))
    .returning();
  if (!updated) {
    throw new WorkOrderServiceError(
      "INVALID_TRANSITION",
      `Work order ${workOrderId} is no longer "assigned".`,
    );
  }
  return updated;
}

/** assigned → in_progress; requires the accept stamp first. */
export async function startWorkOrder(workOrderId: string): Promise<WorkOrder> {
  const workOrder = await requireWorkOrder(workOrderId);
  if (workOrder.status === "assigned" && !workOrder.acceptedAt) {
    throw new WorkOrderServiceError(
      "NOT_ACCEPTED",
      `Work order ${workOrderId} must be accepted before work starts.`,
    );
  }
  return transitionWorkOrder(workOrderId, workOrder.status, "in_progress");
}

/**
 * Record (or re-record) a step completion. Enforces the same per-step
 * requirement gate as the checklist UI (AC-FN-9): a step that requires a
 * photo/note/stock answers cannot be marked complete without them. Upserts
 * on (work_order_id, step_id) so needs_revision rework overwrites in place.
 */
export async function recordStepCompletion(
  input: RecordStepCompletionInput,
): Promise<WorkOrderStepCompletion> {
  const parsed = recordStepCompletionInputSchema.parse(input);
  const workOrder = await requireWorkOrder(parsed.workOrderId);

  const recordable: readonly WorkOrderStatus[] = STEP_RECORDING_STATUSES;
  if (!recordable.includes(workOrder.status)) {
    throw new WorkOrderServiceError(
      "STEP_RECORDING_CLOSED",
      `Step completions can only be recorded while "in_progress" or "needs_revision" (status: "${workOrder.status}").`,
    );
  }

  const [step] = await db
    .select()
    .from(workflowTemplateSteps)
    .where(eq(workflowTemplateSteps.id, parsed.stepId))
    .limit(1);
  if (
    !step ||
    !workOrder.workflowTemplateId ||
    step.templateId !== workOrder.workflowTemplateId
  ) {
    throw new WorkOrderServiceError(
      "STEP_NOT_FOUND",
      `Step ${parsed.stepId} is not a prescribed step of work order ${parsed.workOrderId}.`,
    );
  }

  const evidence: StepEvidence = {
    note: parsed.note ?? null,
    photoUrls: parsed.photoUrls ?? null,
    stockLevels: parsed.stockLevels ?? null,
  };
  const gaps = stepRequirementGaps(step, evidence);
  if (gaps.length > 0) {
    throw new WorkOrderServiceError(
      "STEP_REQUIREMENTS_UNMET",
      `Step "${step.label}" is missing: ${gaps.join(", ")}.`,
    );
  }

  const [completion] = await db
    .insert(workOrderStepCompletions)
    .values({
      workOrderId: parsed.workOrderId,
      stepId: parsed.stepId,
      ...evidence,
      completedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        workOrderStepCompletions.workOrderId,
        workOrderStepCompletions.stepId,
      ],
      set: { ...evidence, completedAt: new Date() },
    })
    .returning();
  return completion;
}

/**
 * in_progress|needs_revision → submitted_for_review — THE SUBMIT GATE.
 * REJECTED server-side while any prescribed step lacks a completion
 * satisfying its photo/note/stock requirements. Stamps `submitted_at`.
 */
export async function submitForReview(workOrderId: string): Promise<WorkOrder> {
  const workOrder = await requireWorkOrder(workOrderId);
  assertTransition(workOrder.status, "submitted_for_review");

  const gaps = await getSubmitGaps(workOrderId);
  if (gaps.length > 0) {
    const detail = gaps
      .map((gap) => `"${gap.label}" (${gap.missing.join(", ")})`)
      .join("; ");
    throw new WorkOrderServiceError(
      "SUBMIT_GATE_UNMET",
      `Cannot submit for review — incomplete required steps: ${detail}.`,
    );
  }

  return transitionWorkOrder(
    workOrderId,
    workOrder.status,
    "submitted_for_review",
    { submittedAt: new Date() },
  );
}

/**
 * submitted_for_review → needs_revision. REQUIRES a non-empty review note
 * (the owner's request-changes note, pinned on the job) and reopens step
 * completions for rework (see STEP_RECORDING_STATUSES).
 */
export async function requestChanges(
  workOrderId: string,
  reviewNote: string,
): Promise<WorkOrder> {
  const trimmed = reviewNote?.trim();
  if (!trimmed) {
    throw new WorkOrderServiceError(
      "REVIEW_NOTE_REQUIRED",
      "needs_revision requires a non-empty review note.",
    );
  }
  const workOrder = await requireWorkOrder(workOrderId);
  return transitionWorkOrder(workOrderId, workOrder.status, "needs_revision", {
    reviewNote: trimmed,
  });
}

/**
 * submitted_for_review → approved. Records `cost_cents`, stamps
 * `approved_at`, and mirrors the cost into `expenses` (category = the work
 * order's type, incurred at approval time) — the reporting source of truth
 * for work-order costs. Payment itself stays external (→ markWorkOrderPaid).
 */
export async function approveWorkOrder(
  input: ApproveWorkOrderInput,
): Promise<{ workOrder: WorkOrder; expense: Expense }> {
  const parsed = approveWorkOrderInputSchema.parse(input);
  const workOrder = await requireWorkOrder(parsed.workOrderId);

  const approvedAt = new Date();
  const updated = await transitionWorkOrder(
    parsed.workOrderId,
    workOrder.status,
    "approved",
    { approvedAt, costCents: parsed.costCents },
  );

  const [unit] = await db
    .select({ propertyId: units.propertyId })
    .from(units)
    .where(eq(units.id, updated.unitId))
    .limit(1);

  const [expense] = await db
    .insert(expenses)
    .values({
      propertyId: unit?.propertyId ?? null,
      unitId: updated.unitId,
      workOrderId: updated.id,
      category: updated.type,
      amountCents: parsed.costCents,
      incurredAt: approvedAt,
      notes: parsed.expenseNotes ?? null,
    })
    .returning();

  return { workOrder: updated, expense };
}

/** approved → paid (contractor was paid outside the app — Venmo/cash/check). */
export async function markWorkOrderPaid(
  workOrderId: string,
): Promise<WorkOrder> {
  const workOrder = await requireWorkOrder(workOrderId);
  return transitionWorkOrder(workOrderId, workOrder.status, "paid");
}

// ---------------------------------------------------------------------------
// Iteration 2B / D10 — edit a submitted work order within the due window
// ---------------------------------------------------------------------------

/**
 * The job's due date/time is its `scheduledAt` (docs/features/surface-features
 * plan.md, D10 — "before the job's due date/time"). The frozen schema carries
 * no separate `due_at`, so `scheduledAt` IS the deadline the edit window closes
 * on; a work order with no `scheduledAt` has no open window (nothing to be
 * "before").
 */
export function workOrderDueAt(workOrder: WorkOrder): Date | null {
  return workOrder.scheduledAt;
}

/**
 * Whether a `submitted_for_review` work order can still be reopened and revised
 * by the contractor (D10 / AC-FN-6, AC-UI-7). Editable ONLY while:
 *   - it is in `submitted_for_review` (approved/paid/needs_revision are past the
 *     reviewable point — an approved or rejected order is out of the window), AND
 *   - it has a due date/time (`scheduledAt`) that is still in the future.
 *
 * Pure predicate (no DB) so the owner/contractor UI shows the edit affordance
 * on EXACTLY the same rule the server enforces in {@link reopenSubmittedWorkOrder}
 * — the control is present only while the reopen would actually succeed.
 */
export function isWorkOrderEditable(
  workOrder: WorkOrder,
  now: Date = new Date(),
): boolean {
  if (workOrder.status !== "submitted_for_review") return false;
  const dueAt = workOrderDueAt(workOrder);
  return dueAt !== null && now.getTime() < dueAt.getTime();
}

/**
 * D10: a contractor reopens a `submitted_for_review` work order to revise it,
 * while it is still before the job's due date/time and has not yet been approved
 * or rejected. Refused SERVER-SIDE outside that window:
 *   - not `submitted_for_review` (already approved/paid, or already reopened) →
 *     `INVALID_TRANSITION`;
 *   - past the due date/time (or no due date) → `EDIT_WINDOW_CLOSED`.
 *
 * On success the order returns to `needs_revision`, which reopens the checklist
 * for recording (see {@link STEP_RECORDING_STATUSES}); resubmission then passes
 * back through {@link submitForReview} — THE SAME submit gate as first time, so
 * a revision that drops a required step's evidence is rejected exactly as on
 * first submit. Unlike {@link requestChanges} (the owner's request-changes path)
 * this is contractor-initiated and takes no review note.
 */
export async function reopenSubmittedWorkOrder(
  workOrderId: string,
  now: Date = new Date(),
): Promise<WorkOrder> {
  const workOrder = await requireWorkOrder(workOrderId);

  if (workOrder.status !== "submitted_for_review") {
    throw new WorkOrderServiceError(
      "INVALID_TRANSITION",
      `Only a "submitted_for_review" work order can be reopened for revision (status: "${workOrder.status}").`,
    );
  }

  const dueAt = workOrderDueAt(workOrder);
  if (dueAt === null || now.getTime() >= dueAt.getTime()) {
    throw new WorkOrderServiceError(
      "EDIT_WINDOW_CLOSED",
      dueAt === null
        ? `Work order ${workOrderId} has no due date, so its edit window is closed.`
        : `The edit window closed at ${dueAt.toISOString()} — a past-due work order can no longer be revised.`,
    );
  }

  return transitionWorkOrder(
    workOrderId,
    "submitted_for_review",
    "needs_revision",
  );
}

/**
 * D10 / AC-UI-7 — the contractor "Revise submission" edit-window derivation.
 *
 * ONE place turns a work order's edit-window state into the three things the
 * contractor affordance needs to render: whether the affordance is relevant at
 * all (`visible`), whether it is genuinely usable right now (`editable`), and,
 * when it is not, the human reason it is closed (`closedReason`).
 *
 * It is DRIVEN BY the frozen predicate {@link isWorkOrderEditable} — never a
 * re-implementation of the window rule — so the UI affordance can only ever be
 * enabled on EXACTLY the same condition the server enforces in
 * {@link reopenSubmittedWorkOrder}. That is the AC-UI-7 invariant: present +
 * enabled iff editable, else absent-or-disabled-with-the-reason, never
 * present-but-failing.
 *
 * Server-only module (it reaches `isWorkOrderEditable`, whose module constructs
 * the db client at import). The tokenized contractor page computes this at
 * render and hands the client the resulting {@link ReviseAffordance} as plain
 * data on `WorkOrderNav.editWindow`; the client chrome imports the TYPE only.
 */
import {
  isWorkOrderEditable,
  type WorkOrder,
  type WorkOrderStatus,
} from "@/lib/services/workOrderService";

/**
 * The plain, serialisable descriptor the server hands the contractor chrome for
 * one work order. No db types, no Date — safe across the RSC boundary and to
 * type-import from client components.
 */
export interface ReviseAffordance {
  /**
   * Whether the "Revise submission" affordance is shown at all. True only for a
   * work order at (or past) the review point; a job still being worked shows its
   * live checklist instead, so there is nothing to "revise".
   */
  visible: boolean;
  /** Enabled iff the edit window is genuinely open ({@link isWorkOrderEditable}). */
  editable: boolean;
  /** When not editable, why the control is closed; `null` while editable. */
  closedReason: string | null;
}

/** Only the two fields the window rule reads — all a caller must supply. */
export type EditWindowInput = Pick<WorkOrder, "status" | "scheduledAt">;

/**
 * Statuses at/after the review point where a "revise submission" affordance is
 * conceptually relevant. `needs_revision` is deliberately absent — a reopened
 * order shows its live, editable checklist, not this pull-back control.
 */
const REVIEW_STATES: readonly WorkOrderStatus[] = [
  "submitted_for_review",
  "approved",
  "paid",
];

/** Closed reason for terminal statuses (data-driven, per §8 status vocabulary). */
const CLOSED_REASON: Partial<Record<WorkOrderStatus, string>> = {
  approved: "Approved — no longer editable",
  paid: "Paid — no longer editable",
};

/**
 * Derive the contractor "Revise submission" affordance state for a work order.
 * Pure over its inputs + `now`; the editability branch delegates wholesale to
 * {@link isWorkOrderEditable} so the affordance never diverges from the server.
 */
export function reviseAffordance(
  input: EditWindowInput,
  now: Date = new Date(),
): ReviseAffordance {
  if (!REVIEW_STATES.includes(input.status)) {
    return { visible: false, editable: false, closedReason: null };
  }

  // The predicate reads only `status` + `scheduledAt`; the tokenized surface has
  // no full work-order row, so we hand it exactly those two fields. Cast is
  // isolated here (the input type pins the fields), never leaked to callers.
  if (isWorkOrderEditable(input as WorkOrder, now)) {
    return { visible: true, editable: true, closedReason: null };
  }

  const closedReason =
    CLOSED_REASON[input.status] ??
    (input.scheduledAt === null
      ? "Editing closed — no due time set"
      : "Editing closed — past the due time");
  return { visible: true, editable: false, closedReason };
}

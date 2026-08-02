/**
 * Triage service — Iteration 2B / D2 (AC-FN-2). The **NEEDS YOU** queue.
 *
 * ONE resolver returning everything blocked on the owner, each item carrying
 * its entity ref AND the agent request it should stage. The owner dashboard's
 * NEEDS YOU section renders these; D7's launcher turns each into a staged agent
 * request. Per the load-bearing rule (AC-FN-1), triage items are LAUNCHERS —
 * this service never mutates; it only composes what needs attention and the
 * request each tile pre-stages.
 *
 * Four sources, kept disjoint so nothing double-counts (owner spec §3, plan D2):
 *
 *   1. work_order_review — work orders in `submitted_for_review` awaiting the
 *      owner's approve/request-changes decision. EXCLUDES sync-flagged turnovers
 *      (source 2 owns those, even when they also sit in submitted_for_review).
 *   2. flagged_turnover  — system turnovers the calendar sync flagged when their
 *      platform booking cancelled mid-clean (the `TURNOVER_FLAG_SENTINEL` marker
 *      in `work_orders.notes`; lib/ingest/calendarSync.ts). Never auto-cancelled;
 *      the owner must reconcile.
 *   3. pending_confirm   — pending, non-expired confirm cards: a persisted
 *      `a2ui_surfaces` row whose components include a `ConfirmCard` in the
 *      `pending` state (owner spec §3.2 — `confirmed`/`cancelled`/`expired` cards
 *      are resolved or dead and excluded). Expiry is the card's own persisted
 *      `state`, not a clock here.
 *   4. unmatched_email   — Airbnb emails the enrichment reconciler could not
 *      match/parse, sitting in its review-bucket thread
 *      (lib/ingest/emailEnrichment.ts `listEnrichmentReviewBucket`).
 *
 * Deliberately absent: approved/rejected work orders, expired/resolved confirm
 * cards, matched mail — none are blocked on the owner.
 */
import { eq, like, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { a2uiSurfaces, units, workOrders } from "@/lib/db/schema";
import { formatMoney, WORK_ORDER_TYPE_LABELS } from "@/lib/format";
import { TURNOVER_FLAG_SENTINEL } from "@/lib/ingest/calendarSync";
import { listEnrichmentReviewBucket } from "@/lib/ingest/emailEnrichment";
import type { CatalogComponentName, ConfirmCardState } from "@/lib/a2ui/catalog";

// ---------------------------------------------------------------------------
// Public shape
// ---------------------------------------------------------------------------

/** The four kinds of thing that can be blocked on the owner. */
export const TRIAGE_SOURCES = [
  "work_order_review",
  "flagged_turnover",
  "pending_confirm",
  "unmatched_email",
] as const;
export type TriageSource = (typeof TRIAGE_SOURCES)[number];

/** The domain entity a triage item points back to (for deep-linking / context). */
export type TriageEntityRef =
  | { type: "workOrder"; id: string }
  | { type: "booking"; id: string }
  | { type: "message"; id: string }
  | { type: "surface"; id: string };

/**
 * The agent request a triage tile stages when tapped (AC-FN-1). A structured
 * intent — the launcher opens the agent sheet with this pre-loaded; it is NEVER
 * executed here. `kind` names the owner-agent action the tile leads with.
 */
export type TriageAgentRequest =
  | { kind: "approve_work_order"; workOrderId: string }
  | { kind: "review_flagged_turnover"; workOrderId: string }
  | {
      kind: "resume_confirm";
      surfaceId: string;
      conversationId: string;
      toolName: string;
    }
  | { kind: "resolve_unmatched_email"; messageId: string };

export interface TriageItem {
  /** Stable, source-prefixed key (dedupe + React key). */
  id: string;
  source: TriageSource;
  /** Primary line, e.g. "Main Cabin — Cleaning". */
  title: string;
  /** Secondary line — the scope/reason. */
  detail: string;
  /** CTA the launcher tile shows, e.g. "Approve & pay $120.00". */
  actionLabel: string;
  /** Set for money items so the tile can lead with the amount. */
  amountCents?: number;
  /** When it became (or was recorded as) blocking — the queue sort key. */
  occurredAt: Date;
  entityRef: TriageEntityRef;
  request: TriageAgentRequest;
}

// ---------------------------------------------------------------------------
// Data-driven constants (no magic literals)
// ---------------------------------------------------------------------------

/** Catalog component + state that identify a live, actionable confirm gate. */
const CONFIRM_CARD_TYPE: CatalogComponentName = "ConfirmCard";
const PENDING_CONFIRM_STATE: ConfirmCardState = "pending";

/**
 * JSONB containment probe: an `a2ui_surfaces.components` array that contains a
 * `ConfirmCard` element in the `pending` state. Prunes the scan to surfaces
 * with a live confirm gate before the per-card extraction in JS (a surface may
 * carry several components / several confirm cards).
 */
const PENDING_CONFIRM_MATCH = JSON.stringify([
  { type: CONFIRM_CARD_TYPE, props: { state: PENDING_CONFIRM_STATE } },
]);

// ---------------------------------------------------------------------------
// Source 1 + 2 — work orders (submitted-for-review vs sync-flagged turnovers)
// ---------------------------------------------------------------------------

const workOrderTriageColumns = {
  id: workOrders.id,
  type: workOrders.type,
  scope: workOrders.scope,
  notes: workOrders.notes,
  costCents: workOrders.costCents,
  submittedAt: workOrders.submittedAt,
  scheduledAt: workOrders.scheduledAt,
  createdAt: workOrders.createdAt,
  unitLabel: units.label,
} as const;

/** True when a work order carries the sync's booking-cancelled flag. */
function isFlaggedTurnover(notes: string | null): boolean {
  return (notes ?? "").includes(TURNOVER_FLAG_SENTINEL);
}

/**
 * Work orders in `submitted_for_review` — MINUS sync-flagged turnovers, which
 * are the more specific signal and belong to source 2. Each stages the
 * approve-&-pay action.
 */
async function submittedWorkOrderItems(): Promise<TriageItem[]> {
  const rows = await db
    .select(workOrderTriageColumns)
    .from(workOrders)
    .innerJoin(units, eq(units.id, workOrders.unitId))
    .where(eq(workOrders.status, "submitted_for_review"));

  return rows
    .filter((row) => !isFlaggedTurnover(row.notes))
    .map((row) => ({
      id: `wo-review:${row.id}`,
      source: "work_order_review" as const,
      title: `${row.unitLabel} — ${WORK_ORDER_TYPE_LABELS[row.type]}`,
      detail: row.scope,
      actionLabel:
        row.costCents != null
          ? `Approve & pay ${formatMoney(row.costCents)}`
          : "Approve & pay",
      amountCents: row.costCents ?? undefined,
      occurredAt: row.submittedAt ?? row.createdAt,
      entityRef: { type: "workOrder", id: row.id },
      request: { kind: "approve_work_order", workOrderId: row.id },
    }));
}

/**
 * System turnovers the calendar sync flagged when their platform booking
 * cancelled mid-clean (`TURNOVER_FLAG_SENTINEL` in `notes`). Any "started"
 * status can carry the flag; the marker — not the status — is the source of
 * truth (lib/ingest/calendarSync.ts).
 */
async function flaggedTurnoverItems(): Promise<TriageItem[]> {
  const rows = await db
    .select(workOrderTriageColumns)
    .from(workOrders)
    .innerJoin(units, eq(units.id, workOrders.unitId))
    .where(like(workOrders.notes, `%${TURNOVER_FLAG_SENTINEL}%`));

  return rows.map((row) => ({
    id: `turnover:${row.id}`,
    source: "flagged_turnover" as const,
    title: `${row.unitLabel} — turnover flagged`,
    detail:
      "Platform booking cancelled while this turnover was already in progress — needs your review.",
    actionLabel: "Review turnover",
    occurredAt: row.submittedAt ?? row.scheduledAt ?? row.createdAt,
    entityRef: { type: "workOrder", id: row.id },
    request: { kind: "review_flagged_turnover", workOrderId: row.id },
  }));
}

// ---------------------------------------------------------------------------
// Source 3 — pending confirm cards (a2ui_surfaces)
// ---------------------------------------------------------------------------

/** Loosely-typed stored component (validated shape lives in the catalog). */
interface StoredComponent {
  id?: unknown;
  type?: unknown;
  props?: {
    toolName?: unknown;
    summary?: unknown;
    confirmLabel?: unknown;
    amountCents?: unknown;
    state?: unknown;
  };
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * The confirm card is about whatever its surface's data model names — prefer a
 * work-order / booking ref when present, else fall back to the surface itself.
 */
function confirmEntityRef(surfaceId: string, dataModel: unknown): TriageEntityRef {
  if (dataModel && typeof dataModel === "object") {
    const model = dataModel as Record<string, unknown>;
    const workOrderId = asString(model.workOrderId);
    if (workOrderId) return { type: "workOrder", id: workOrderId };
    const bookingId = asString(model.bookingId);
    if (bookingId) return { type: "booking", id: bookingId };
  }
  return { type: "surface", id: surfaceId };
}

/**
 * Pending, non-expired confirm cards. One triage item per pending `ConfirmCard`
 * component across all persisted surfaces; the item stages a re-open of that
 * exact confirm gate in its originating conversation.
 */
async function pendingConfirmItems(): Promise<TriageItem[]> {
  const surfaces = await db
    .select()
    .from(a2uiSurfaces)
    .where(sql`${a2uiSurfaces.components} @> ${PENDING_CONFIRM_MATCH}::jsonb`);

  const items: TriageItem[] = [];
  for (const surface of surfaces) {
    const components = Array.isArray(surface.components)
      ? (surface.components as StoredComponent[])
      : [];
    for (const component of components) {
      if (
        component.type !== CONFIRM_CARD_TYPE ||
        component.props?.state !== PENDING_CONFIRM_STATE
      ) {
        continue;
      }
      const componentId = asString(component.id) ?? "confirm";
      const toolName = asString(component.props?.toolName) ?? "confirm_action";
      const amountCents =
        typeof component.props?.amountCents === "number"
          ? component.props.amountCents
          : undefined;
      items.push({
        id: `confirm:${surface.id}:${componentId}`,
        source: "pending_confirm",
        title: asString(component.props?.summary) ?? "Pending confirmation",
        detail: "Waiting on your confirmation before the agent runs it.",
        actionLabel: asString(component.props?.confirmLabel) ?? "Review & confirm",
        amountCents,
        occurredAt: surface.createdAt,
        entityRef: confirmEntityRef(surface.id, surface.dataModel),
        request: {
          kind: "resume_confirm",
          surfaceId: surface.id,
          conversationId: surface.conversationId,
          toolName,
        },
      });
    }
  }
  return items;
}

// ---------------------------------------------------------------------------
// Source 4 — unmatched enrichment mail (reuse the ingest review-bucket query)
// ---------------------------------------------------------------------------

const UNMATCHED_EMAIL_DETAIL = {
  unmatched: "Couldn't match this Airbnb email to a booking — take a look.",
  unparsed: "Couldn't read this Airbnb email — take a look.",
} as const;

async function unmatchedEmailItems(): Promise<TriageItem[]> {
  const bucket = await listEnrichmentReviewBucket();
  return bucket.map((entry) => ({
    id: `email:${entry.messageId}`,
    source: "unmatched_email" as const,
    title: entry.subject || "Unmatched Airbnb email",
    detail: UNMATCHED_EMAIL_DETAIL[entry.outcome],
    actionLabel: "Review email",
    occurredAt: entry.createdAt,
    entityRef: { type: "message", id: entry.messageId },
    request: { kind: "resolve_unmatched_email", messageId: entry.messageId },
  }));
}

// ---------------------------------------------------------------------------
// The queue
// ---------------------------------------------------------------------------

/**
 * The NEEDS YOU queue: every open item blocked on the owner, newest-blocking
 * first (stable — `id` breaks ties). Empty array is the good-news state (D1
 * renders it as all-clear, not as an error).
 */
export async function getTriageQueue(): Promise<TriageItem[]> {
  const [submitted, flagged, confirms, emails] = await Promise.all([
    submittedWorkOrderItems(),
    flaggedTurnoverItems(),
    pendingConfirmItems(),
    unmatchedEmailItems(),
  ]);

  return [...submitted, ...flagged, ...confirms, ...emails].sort((a, b) => {
    const delta = b.occurredAt.getTime() - a.occurredAt.getTime();
    return delta !== 0 ? delta : a.id.localeCompare(b.id);
  });
}

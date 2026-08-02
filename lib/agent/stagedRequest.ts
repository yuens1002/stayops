/**
 * Staged agent request — Iteration 2B / D7 (AC-FN-1). The launcher CONTRACT.
 *
 * This is the descriptor a dashboard tile hands the agent launcher when tapped.
 * It is **pure data** — a structured intent plus the human prompt to pre-load
 * into the composer, and the entity to put in context. There is deliberately NO
 * callback field: a tile cannot pass "run this" to the launcher, only "stage
 * this ask". That shape is the load-bearing invariant — the reason a future
 * tile cannot accidentally become a direct-mutation control (plan.md, the
 * load-bearing design rule). Nothing here executes; the agent sheet renders the
 * staged prompt and the owner is the one who sends it.
 *
 * Pure module (no `"use client"`, no server deps) so the client launcher, the
 * server dashboard, and the tests can all reference it without pulling `db`.
 * The intent union and entity ref are reused from `triageService` via
 * type-only imports — one source of truth for "what a tile stages", erased at
 * build so the service (and its `db`) never reaches the client bundle.
 */
import { formatMoney } from "@/lib/format";
import type {
  TriageAgentRequest,
  TriageEntityRef,
  TriageItem,
} from "@/lib/services/triageService";

/**
 * The descriptor a tile stages. Every field is serialisable data — the launch
 * function's parameter type is this, so the compiler rejects any tile that
 * tries to hand the launcher a mutation callback instead of an ask.
 */
export interface StagedAgentRequest {
  /** The structured owner-agent intent (never executed — staged only). */
  request: TriageAgentRequest;
  /** The domain entity the ask is about, for the sheet's context banner. */
  entityRef: TriageEntityRef;
  /** Natural-language ask pre-loaded into the composer for the owner to send. */
  prompt: string;
  /** Short CTA label the staged banner leads with (mirrors the tile's CTA). */
  label: string;
  /** The entity's display title, shown in the staged context banner. */
  contextTitle: string;
}

/**
 * Intent kind → the sentence the composer is pre-filled with. Data-driven and
 * total over `TriageAgentRequest["kind"]`, so adding a triage kind forces an
 * author to write its staged prompt here rather than silently falling through.
 */
const STAGED_PROMPT: Record<
  TriageAgentRequest["kind"],
  (item: TriageItem) => string
> = {
  approve_work_order: (item) =>
    item.amountCents != null
      ? `Approve the ${item.title} work order and pay ${formatMoney(item.amountCents)}.`
      : `Approve the ${item.title} work order.`,
  review_flagged_turnover: (item) =>
    `Review the flagged turnover for ${item.title} — the platform booking cancelled while the clean was already under way.`,
  resume_confirm: (item) => `${item.actionLabel} — ${item.title}.`,
  resolve_unmatched_email: (item) =>
    `Help me resolve this unmatched Airbnb email: ${item.title}.`,
};

/**
 * Map a NEEDS-YOU triage item to the descriptor its tile stages. Pure — the
 * single place a triage item becomes an agent ask, so the tile stays a dumb
 * launcher and the mapping is unit-testable on its own (AC-FN-1 / AC-TST-1).
 */
export function stageTriageItem(item: TriageItem): StagedAgentRequest {
  return {
    request: item.request,
    entityRef: item.entityRef,
    prompt: STAGED_PROMPT[item.request.kind](item),
    label: item.actionLabel,
    contextTitle: item.title,
  };
}

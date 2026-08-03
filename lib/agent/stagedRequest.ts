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
 * Structured intents a THREAD summary card stages (Iteration 3 / D6). The owner
 * spec's reply path is "both": type directly into the thread, OR stage an
 * agent-drafted action from the summary. These are the staged actions — pure
 * data, never executed here; the agent sheet renders the ask and the owner
 * sends it. Kept a distinct union from `TriageAgentRequest` (a summary action is
 * not a NEEDS-YOU triage item), and deliberately OUTSIDE `STAGED_PROMPT` — its
 * prompts are authored inline by `threadStagedActions`, not the triage mapper.
 */
export type ThreadAgentRequest =
  | { kind: "draft_thread_reply"; conversationId: string }
  | { kind: "open_work_order_from_thread"; conversationId: string };

/**
 * The descriptor a tile stages. Every field is serialisable data — the launch
 * function's parameter type is this, so the compiler rejects any tile that
 * tries to hand the launcher a mutation callback instead of an ask.
 */
export interface StagedAgentRequest {
  /** The structured owner-agent intent (never executed — staged only). */
  request: TriageAgentRequest | ThreadAgentRequest;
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

/** The context a thread summary card needs to stage its actions. */
export interface ThreadSummaryContext {
  /** The open conversation the staged action acts within. */
  conversationId: string;
  /** The counterparty's display name, for the prompt and the context banner. */
  counterpartyName: string;
}

/**
 * The summary-card action set, data-driven so a new staged action is one entry
 * here (label + intent + prompt) rather than another hand-wired button. Each
 * builds a concrete `ThreadAgentRequest` variant (no widened `kind`, so the
 * discriminated union stays exact).
 */
const THREAD_STAGED_ACTIONS: readonly {
  request: (conversationId: string) => ThreadAgentRequest;
  label: string;
  prompt: (ctx: ThreadSummaryContext) => string;
}[] = [
  {
    request: (conversationId) => ({ kind: "draft_thread_reply", conversationId }),
    label: "Draft a reply",
    prompt: (ctx) =>
      `Draft a reply to ${ctx.counterpartyName} for this conversation.`,
  },
  {
    request: (conversationId) => ({
      kind: "open_work_order_from_thread",
      conversationId,
    }),
    label: "Create a work order",
    prompt: (ctx) =>
      `Open a work order for the issue ${ctx.counterpartyName} raised in this conversation.`,
  },
];

/**
 * Map a thread's context to the staged actions its summary card offers. Pure —
 * the single place a summary becomes an agent ask, so the card stays a dumb
 * launcher and this mapping is unit-testable on its own (mirrors
 * `stageTriageItem`). Every descriptor is plain data with no callback, so the
 * load-bearing launcher invariant holds: a summary action can only stage an
 * *ask*, never mutate.
 */
export function threadStagedActions(
  ctx: ThreadSummaryContext,
): StagedAgentRequest[] {
  return THREAD_STAGED_ACTIONS.map((action) => ({
    request: action.request(ctx.conversationId),
    entityRef: { type: "message", id: ctx.conversationId },
    prompt: action.prompt(ctx),
    label: action.label,
    contextTitle: ctx.counterpartyName,
  }));
}

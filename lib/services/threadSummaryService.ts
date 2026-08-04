/**
 * Thread summary — the cache-keyed, lazy-regenerate-on-read AI summary of a
 * `kind=direct` thread (Iteration 3 / D4; AC-FN-6, AC-FN-7, AC-FN-8).
 *
 * The owner's triage tool: an INDEX into the thread, never a replacement for
 * it. Every summarized claim carries the message id(s) it is drawn from, so the
 * UI (D6) can tap a claim through to its source message. A claim that cannot
 * cite its source is a bug, not a feature (plan §"Settled design decisions").
 *
 * CACHE CONTRACT (plan §"Summary generation — cache-keyed, lazy regenerate"):
 *  - A summary is one `thread_summaries` row per conversation, storing the
 *    `claims` and `covers_through` = the id of the NEWEST message it was
 *    computed over.
 *  - On read, one cheap check: does the thread's newest message id equal the
 *    cache's `covers_through`?
 *      HIT  (equal) → return the cached row, **zero model calls**.
 *      MISS (differs, or no row) → regenerate over the FULL thread (the whole
 *           thread fits one prompt — ~20 messages, so NO RAG), persist the new
 *           claims + `covers_through`, and return it.
 *  - The single model call lives BEHIND the miss branch: a cache hit returns
 *    before any model wiring is touched, so "a hit fires zero model calls" is
 *    true by construction (AC-FN-6), asserted with an injected mock provider.
 *  - Editing/deleting a message invalidates nothing eagerly. It leaves message
 *    ids untouched, so `covers_through` still matches until a NEWER message is
 *    appended; the next read past that append regenerates (AC-FN-7).
 *
 * CITATIONS degrade, never dangle (AC-FN-8): a citation to a tombstoned (or
 * otherwise absent) message resolves to a "message removed" placeholder via
 * {@link resolveClaimCitations} — never a broken link or a throw.
 *
 * MODEL WIRING is the agent pipe's: {@link import("@/lib/agent/pipe").agentModelId}
 * resolves the same `AGENT_MODEL_ID` default `"provider/model"` string through
 * the AI Gateway. Tests inject a mock provider via {@link GetThreadSummaryOptions.model},
 * exactly as the pipe accepts a model override.
 */
import { generateText, Output, type LanguageModel } from "ai";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { agentModelId } from "@/lib/agent/pipe";
import { db } from "@/lib/db";
import { threadSummaries } from "@/lib/db/schema";

import { listMessages, type Message, type ThreadMessage } from "./messageService";

export type ThreadSummaryRow = typeof threadSummaries.$inferSelect;

/**
 * One summarized point about the thread. `citations` are the ids of the
 * messages the claim is drawn from — the tap-through targets D6 resolves. This
 * shape matches the frozen `thread_summaries.claims` jsonb column type.
 */
export interface ThreadSummaryClaim {
  text: string;
  citations: string[];
}

export interface ThreadSummary {
  conversationId: string;
  claims: ThreadSummaryClaim[];
  /** The newest message id the claims were computed over (the cache key). */
  coversThrough: string | null;
  generatedAt: Date;
  /**
   * True when served straight from cache (no model call this request); false
   * when regenerated this request. The zero-model-call invariant (AC-FN-6) is
   * asserted by the injected mock's call count, but this flag lets a caller
   * (and the tests) read the cache decision cheaply.
   */
  cached: boolean;
}

export interface GetThreadSummaryOptions {
  /**
   * Model override — tests inject a mock provider; production resolves the AI
   * Gateway `"provider/model"` string via {@link agentModelId}. Mirrors the
   * agent pipe's `model` injection so the two share one mock contract.
   */
  model?: LanguageModel;
}

// ---------------------------------------------------------------------------
// Structured output contract (the model returns claims, each citing message ids)
// ---------------------------------------------------------------------------

const summaryClaimSchema = z.object({
  /** A single summarized point about the thread, in the owner's voice. */
  text: z.string().min(1),
  /**
   * Ids of the messages this claim is drawn from — copied verbatim from the
   * `[message <id> …]` tokens in the prompt. Every claim should cite at least
   * one source; unciteable claims are a bug (plan §"Settled design decisions").
   */
  citations: z.array(z.string()).default([]),
});

const summaryOutputSchema = z.object({
  claims: z.array(summaryClaimSchema).default([]),
});

const SUMMARY_SYSTEM_PROMPT =
  "You summarize a direct message thread between a short-term-rental owner and a " +
  "guest or contractor into a short list of factual claims for the owner to " +
  "triage at a glance. Rules: (1) Each claim MUST cite the id(s) of the " +
  "message(s) it is drawn from, copied exactly from the `[message <id> …]` " +
  "token that precedes each message — a claim with no citation is invalid. " +
  "(2) Summarize only what the messages say; never invent facts. (3) Ignore " +
  "messages marked `(removed)` — a deleted message is not part of the record to " +
  "summarize. (4) Prefer a handful of specific claims (requests, commitments, " +
  "open questions) over one vague paragraph.";

// ---------------------------------------------------------------------------
// Prompt rendering — the whole thread, each message tagged with its id so the
// model can cite by id (no RAG: the thread fits one prompt, plan §"no RAG").
// ---------------------------------------------------------------------------

/** A message's body as prompt text. `content` is jsonb — a plain string in the
 * common case, else JSON-encoded so structured content still summarizes. */
function messageText(message: Message): string {
  const content = message.content;
  if (typeof content === "string") return content;
  return JSON.stringify(content);
}

/** The full thread as one prompt block: `[message <id> · <role>] <text>` per
 * line, tombstones rendered `(removed)` so the model keeps their position but
 * never summarizes deleted content. */
function renderThreadForPrompt(messages: Message[]): string {
  const lines = messages.map((message) => {
    const tag = `[message ${message.id} · ${message.role}]`;
    if (message.deletedAt !== null) return `${tag} (removed)`;
    return `${tag} ${messageText(message)}`;
  });
  return [
    "Summarize the following thread. Cite message ids exactly as shown in each " +
      "`[message <id> …]` tag.",
    "",
    ...lines,
  ].join("\n");
}

/**
 * Keep only citations that name a real message in THIS thread. A tombstoned
 * message is still a real message (its id resolves), so its citation is kept
 * and degrades to "message removed" at render time; a hallucinated id that
 * matches no message is dropped so a claim never carries a dangling ref.
 *
 * A claim whose citations are ALL dropped (the model hallucinated every id) is
 * itself dropped — an uncited claim is invalid (AC-FN-8) and would render as an
 * unjumpable point, so it must never be persisted.
 */
function sanitizeClaims(
  claims: ThreadSummaryClaim[],
  messages: Message[],
): ThreadSummaryClaim[] {
  const knownIds = new Set(messages.map((m) => m.id));
  return claims
    .map((claim) => ({
      text: claim.text,
      citations: claim.citations.filter((id) => knownIds.has(id)),
    }))
    .filter((claim) => claim.citations.length > 0);
}

/**
 * The ONE model call — reachable only from the miss branch of
 * {@link getThreadSummary}. Regenerates the claim list over the full thread via
 * the AI Gateway (or the injected mock), returning citation-sanitized claims.
 */
async function generateClaims(
  messages: Message[],
  model: LanguageModel | undefined,
): Promise<ThreadSummaryClaim[]> {
  const { output } = await generateText({
    model: model ?? agentModelId(),
    output: Output.object({ schema: summaryOutputSchema }),
    system: SUMMARY_SYSTEM_PROMPT,
    prompt: renderThreadForPrompt(messages),
  });
  return sanitizeClaims(output.claims, messages);
}

/** Upsert the single per-conversation summary row (conversation_id is unique). */
async function persistSummary(
  conversationId: string,
  claims: ThreadSummaryClaim[],
  coversThrough: string | null,
): Promise<ThreadSummaryRow> {
  const generatedAt = new Date();
  const [row] = await db
    .insert(threadSummaries)
    .values({ conversationId, claims, coversThrough, generatedAt })
    .onConflictDoUpdate({
      target: threadSummaries.conversationId,
      set: { claims, coversThrough, generatedAt },
    })
    .returning();
  return row;
}

function toThreadSummary(row: ThreadSummaryRow, cached: boolean): ThreadSummary {
  return {
    conversationId: row.conversationId,
    claims: row.claims,
    coversThrough: row.coversThrough,
    generatedAt: row.generatedAt,
    cached,
  };
}

/**
 * The thread's summary — cached when current, regenerated when a newer message
 * has landed (D4; AC-FN-6, AC-FN-7).
 *
 * Flow, in order (the hit path returns BEFORE any model wiring — that is the
 * zero-model-call guarantee):
 *   1. Load the thread; its newest message id is the cache key.
 *   2. Empty thread → nothing to summarize: return empty claims, no model call.
 *   3. Cached row whose `covers_through` equals the newest id → HIT: return it,
 *      zero model calls.
 *   4. Otherwise → MISS: regenerate over the full thread, upsert, return.
 */
export async function getThreadSummary(
  conversationId: string,
  options: GetThreadSummaryOptions = {},
): Promise<ThreadSummary> {
  const id = z.uuid().parse(conversationId);

  // Send order, tombstones included in position (listMessages returns all).
  const messages = await listMessages(id);
  const newestId = messages.at(-1)?.id ?? null;

  const existing = await db.query.threadSummaries.findFirst({
    where: eq(threadSummaries.conversationId, id),
  });

  // An empty thread has nothing to summarize — never spend a model call on it.
  if (newestId === null) {
    if (existing) return toThreadSummary(existing, true);
    return {
      conversationId: id,
      claims: [],
      coversThrough: null,
      generatedAt: new Date(),
      cached: true,
    };
  }

  // HIT: the cache covers exactly the current newest message. Zero model calls
  // — this returns before `generateClaims` (the sole model call) is reachable.
  if (existing && existing.coversThrough === newestId) {
    return toThreadSummary(existing, true);
  }

  // MISS: regenerate over the full thread and persist the new cache key.
  const claims = await generateClaims(messages, options.model);
  const row = await persistSummary(id, claims, newestId);
  return toThreadSummary(row, false);
}

// ---------------------------------------------------------------------------
// Citation resolution (AC-FN-8) — every claim cite resolves, or degrades to a
// "message removed" placeholder. Never a dangling ref, never a throw.
// ---------------------------------------------------------------------------

/**
 * A resolved citation the UI can render: either the live source message (D6
 * scrolls to and highlights it) or a "removed" placeholder when the cited
 * message has been tombstoned or is no longer present in the thread.
 */
export type ResolvedCitation =
  | { messageId: string; status: "resolved"; message: ThreadMessage }
  | { messageId: string; status: "removed" };

export interface ResolvedClaim {
  text: string;
  citations: ResolvedCitation[];
}

/** Resolve one citation id against the thread. A missing or tombstoned target
 * degrades to `removed` — the "message removed" placeholder — never a throw. */
export function resolveCitation(
  messageId: string,
  byId: Map<string, Message>,
): ResolvedCitation {
  const message = byId.get(messageId);
  if (!message || message.deletedAt !== null) {
    return { messageId, status: "removed" };
  }
  return { messageId, status: "resolved", message };
}

/**
 * Resolve every claim's citations against the thread's messages for the UI
 * (D6). Pass the same message list the thread view already loaded — no extra
 * fetch. Each citation resolves to its live source message or to a "message
 * removed" placeholder (AC-FN-8); this function never throws on a bad ref.
 */
export function resolveClaimCitations(
  claims: ThreadSummaryClaim[],
  messages: Message[],
): ResolvedClaim[] {
  const byId = new Map(messages.map((m) => [m.id, m]));
  return claims.map((claim) => ({
    text: claim.text,
    citations: claim.citations.map((messageId) =>
      resolveCitation(messageId, byId),
    ),
  }));
}

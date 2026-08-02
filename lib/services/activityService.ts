/**
 * Activity feed service — Iteration 2B / D5 (AC-FN-5).
 *
 * The owner-landing "RECENT ACTIVITY" section and the contractor landing's
 * "Recent activity" section are ONE reverse-chronological stream that merges
 * three disjoint sources (owner spec §3.3 — "the owner-landing recent activity
 * feed derives from [the audit log] for free"):
 *
 *   1. `tool_invocations` — every EXECUTED agent action (Track B / shared.ts
 *      `recordToolInvocation`), carrying its actor + entity refs.
 *   2. Calendar-sync SYSTEM events — the `requested_by=system` turnovers the
 *      sync engine auto-creates/flags (lib/ingest/calendarSync.ts).
 *   3. Airbnb-email-enrichment SYSTEM events — the enrichment ledger the
 *      reconciler writes to its owner-inbox bucket thread
 *      (lib/ingest/emailEnrichment.ts).
 *
 * ── The attribution, which is the point (AC-FN-5) ───────────────────────────
 * Every entry resolves to exactly one {@link ActorClass} so the feed can say
 * *you did it / the agent did it for you / the system did it*:
 *
 *   - `owner_initiated` ← `tool_invocations.actor = owner_via_agent`. In this
 *     app the owner mutates nothing directly; an owner-driven agent action is
 *     the closest thing to "you did it".
 *   - `agent_executed`  ← `actor ∈ {contractor, guest}`. An agent action a
 *     non-owner party drove that the owner sees on the portfolio feed —
 *     "the agent did it (for you)".
 *   - `system`          ← `actor = system` tool calls AND every sync/enrichment
 *     event — "the system did it".
 *
 * The raw {@link ToolActor} is preserved alongside the derived class so the
 * component (D6) can phrase without re-deriving. Neutral one-line summaries
 * live here; actor-aware phrasing ("you"/"the agent"/"the system") is the
 * component's job.
 *
 * ── Pagination (stable, non-overlapping) ────────────────────────────────────
 * Keyset pagination over the total order `(occurredAt DESC, id DESC)`. Each
 * page carries an opaque `nextCursor` encoding its last entry; the next call
 * returns only entries STRICTLY before it, so concurrent inserts never shift a
 * page or duplicate a row across pages. Each source is queried with the same
 * composite "before cursor" predicate and `limit + 1` rows; the union's top
 * `limit + 1` is guaranteed to be a subset of the per-source top `limit + 1`,
 * so the merge is exact.
 */
import { and, desc, eq, lt, or, type Column, type SQL } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  conversations,
  messages,
  toolActorEnum,
  toolInvocations,
  workOrders,
} from "@/lib/db/schema";
import { ENRICHMENT_BUCKET } from "@/lib/ingest/emailEnrichment";
import { TURNOVER_FLAG_SENTINEL } from "@/lib/ingest/calendarSync";
import type { JsonObject } from "@/lib/a2ui/protocol";

// ---------------------------------------------------------------------------
// Actor classification
// ---------------------------------------------------------------------------

export type ToolActor = (typeof toolActorEnum.enumValues)[number];

/** The three-way attribution the feed renders (AC-FN-5). */
export type ActorClass = "owner_initiated" | "agent_executed" | "system";

/**
 * `tool_invocations.actor` → feed attribution. Data-driven single source of
 * truth so a new enum value forces a decision here rather than defaulting.
 */
const ACTOR_CLASS_BY_TOOL_ACTOR = {
  owner_via_agent: "owner_initiated",
  contractor: "agent_executed",
  guest: "agent_executed",
  system: "system",
} as const satisfies Record<ToolActor, ActorClass>;

/** Exposed so the component/tests classify without re-deriving the mapping. */
export function actorClassFor(actor: ToolActor): ActorClass {
  return ACTOR_CLASS_BY_TOOL_ACTOR[actor];
}

// ---------------------------------------------------------------------------
// Entry + page shapes
// ---------------------------------------------------------------------------

export type ActivitySource = "tool_invocation" | "sync" | "enrichment";

export interface ActivityEntry {
  /**
   * The underlying row uuid (globally unique across sources in practice).
   * Doubles as the pagination tiebreak key, so it MUST match the id the
   * source query orders/filters by.
   */
  id: string;
  source: ActivitySource;
  /** Raw audit actor (preserved — "guest" vs "contractor" is not decoration). */
  actor: ToolActor;
  /** Derived three-way attribution (AC-FN-5). */
  actorClass: ActorClass;
  /** Neutral one-line summary; the component wraps it in actor-aware phrasing. */
  summary: string;
  /** Present for tool-invocation entries; null for system events. */
  toolName: string | null;
  /** Domain rows the entry touched (booking/work-order/etc. ids). */
  entityRefs: JsonObject | null;
  /** Deep-link to the affected entity, when the source carried one. */
  href: string | null;
  /** false only for a failed tool invocation; system events are always true. */
  ok: boolean;
  occurredAt: Date;
}

export interface ActivityDay {
  /** UTC calendar day `YYYY-MM-DD` (matches lib/format's UTC convention). */
  date: string;
  entries: ActivityEntry[];
}

export interface ActivityFeedParams {
  /** Page size, clamped to [1, {@link MAX_PAGE_SIZE}]. */
  limit?: number;
  /** Opaque cursor from a prior page's `nextCursor`; omit for the first page. */
  cursor?: string | null;
}

export interface ActivityFeedPage {
  /** Flat, reverse-chronological — the stable unit of pagination. */
  entries: ActivityEntry[];
  /** The same entries grouped into contiguous UTC days (reverse-chron). */
  days: ActivityDay[];
  /** Cursor for the next page, or null when the stream is exhausted. */
  nextCursor: string | null;
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

// ---------------------------------------------------------------------------
// Cursor (opaque, encodes the total-order key of a page's last entry)
// ---------------------------------------------------------------------------

interface Cursor {
  occurredAt: Date;
  id: string;
}

const CURSOR_SEP = "|";

function encodeCursor(entry: ActivityEntry): string {
  const raw = `${entry.occurredAt.toISOString()}${CURSOR_SEP}${entry.id}`;
  return Buffer.from(raw, "utf8").toString("base64url");
}

function decodeCursor(raw: string | null | undefined): Cursor | null {
  if (!raw) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(raw, "base64url").toString("utf8");
  } catch {
    return null;
  }
  const sep = decoded.indexOf(CURSOR_SEP);
  if (sep < 0) return null;
  const occurredAt = new Date(decoded.slice(0, sep));
  const id = decoded.slice(sep + 1);
  if (Number.isNaN(occurredAt.getTime()) || !id) return null;
  return { occurredAt, id };
}

/**
 * Composite "strictly before the cursor" predicate for a source's
 * (createdAt, id) columns — `occurredAt < c.occurredAt OR (= AND id < c.id)`.
 * Undefined when there is no cursor (first page).
 */
function beforeCursor(
  createdAtCol: Column,
  idCol: Column,
  cursor: Cursor | null,
): SQL | undefined {
  if (!cursor) return undefined;
  return or(
    lt(createdAtCol, cursor.occurredAt),
    and(eq(createdAtCol, cursor.occurredAt), lt(idCol, cursor.id)),
  );
}

// ---------------------------------------------------------------------------
// Total order + merge
// ---------------------------------------------------------------------------

/** (occurredAt DESC, id DESC) — a total order over the merged stream. */
function compareEntriesDesc(a: ActivityEntry, b: ActivityEntry): number {
  const byTime = b.occurredAt.getTime() - a.occurredAt.getTime();
  if (byTime !== 0) return byTime;
  if (a.id < b.id) return 1;
  if (a.id > b.id) return -1;
  return 0;
}

// ---------------------------------------------------------------------------
// Per-source loaders (each returns its own top `limit + 1` before the cursor)
// ---------------------------------------------------------------------------

/** result jsonb written by runTool: `{ ok, outcome?, href?, code?, message? }`. */
function readToolResult(result: unknown): {
  ok: boolean;
  outcome?: string;
  href?: string;
  message?: string;
} {
  if (result && typeof result === "object") {
    const r = result as Record<string, unknown>;
    return {
      ok: r.ok !== false,
      outcome: typeof r.outcome === "string" ? r.outcome : undefined,
      href: typeof r.href === "string" ? r.href : undefined,
      message: typeof r.message === "string" ? r.message : undefined,
    };
  }
  return { ok: true };
}

async function loadToolInvocationEntries(
  cursor: Cursor | null,
  take: number,
): Promise<ActivityEntry[]> {
  const rows = await db
    .select()
    .from(toolInvocations)
    .where(beforeCursor(toolInvocations.createdAt, toolInvocations.id, cursor))
    .orderBy(desc(toolInvocations.createdAt), desc(toolInvocations.id))
    .limit(take);

  return rows.map((row) => {
    const result = readToolResult(row.result);
    const summary = result.outcome ?? result.message ?? row.toolName;
    return {
      id: row.id,
      source: "tool_invocation" as const,
      actor: row.actor,
      actorClass: actorClassFor(row.actor),
      summary,
      toolName: row.toolName,
      entityRefs: (row.entityRefs as JsonObject | null) ?? null,
      href: result.href ?? null,
      ok: result.ok,
      occurredAt: row.createdAt,
    };
  });
}

/** Calendar-sync auto-created turnovers: `requested_by=system` work orders. */
function syncSummary(notes: string | null): string {
  return notes?.includes(TURNOVER_FLAG_SENTINEL)
    ? "Calendar sync flagged a turnover — its booking was cancelled mid-clean"
    : "Calendar sync scheduled a turnover clean";
}

async function loadSyncEntries(
  cursor: Cursor | null,
  take: number,
): Promise<ActivityEntry[]> {
  const rows = await db
    .select()
    .from(workOrders)
    .where(
      and(
        eq(workOrders.requestedBy, "system"),
        beforeCursor(workOrders.createdAt, workOrders.id, cursor),
      ),
    )
    .orderBy(desc(workOrders.createdAt), desc(workOrders.id))
    .limit(take);

  return rows.map((row) => ({
    id: row.id,
    source: "sync" as const,
    actor: "system" as const,
    actorClass: "system" as const,
    summary: syncSummary(row.notes),
    toolName: null,
    entityRefs: {
      workOrderId: row.id,
      unitId: row.unitId,
      ...(row.bookingId ? { bookingId: row.bookingId } : {}),
    },
    href: null,
    ok: true,
    occurredAt: row.createdAt,
  }));
}

/** Airbnb-email-enrichment ledger outcome → owner-facing one-liner. */
const ENRICHMENT_SUMMARY: Record<string, string> = {
  matched: "Airbnb confirmation matched to a booking",
  cancellation_flagged: "Airbnb cancellation flagged for review",
  unmatched: "Airbnb email needs review — no matching booking",
  unparsed: "Unrecognized email routed to the review bucket",
};

function enrichmentSummary(content: Record<string, unknown> | null): string {
  const outcome = typeof content?.outcome === "string" ? content.outcome : "";
  return ENRICHMENT_SUMMARY[outcome] ?? "Airbnb email processed";
}

async function loadEnrichmentEntries(
  cursor: Cursor | null,
  take: number,
): Promise<ActivityEntry[]> {
  // The enrichment ledger is system-role messages in a single owner-inbox
  // bucket thread (lib/ingest/emailEnrichment.ts). No bucket yet ⇒ no events.
  const bucket = await db.query.conversations.findFirst({
    where: and(
      eq(conversations.kind, "direct"),
      eq(conversations.subjectType, ENRICHMENT_BUCKET.subjectType),
      eq(conversations.subjectRef, ENRICHMENT_BUCKET.subjectRef),
    ),
  });
  if (!bucket) return [];

  const rows = await db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.conversationId, bucket.id),
        eq(messages.role, "system"),
        beforeCursor(messages.createdAt, messages.id, cursor),
      ),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(take);

  return rows.map((row) => {
    const content = row.content as Record<string, unknown> | null;
    const bookingId =
      typeof content?.bookingId === "string" ? content.bookingId : undefined;
    return {
      id: row.id,
      source: "enrichment" as const,
      actor: "system" as const,
      actorClass: "system" as const,
      summary: enrichmentSummary(content),
      toolName: null,
      entityRefs: bookingId ? { bookingId } : null,
      href: null,
      ok: true,
      occurredAt: row.createdAt,
    };
  });
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Group a reverse-chronological entry list into contiguous UTC days. Pure —
 * exported so the shared component (D6) can regroup entries accumulated across
 * pages. Assumes the input is already reverse-chron (as {@link getActivityFeed}
 * returns); non-contiguous input yields repeated day headers.
 */
export function groupActivityByDay(entries: ActivityEntry[]): ActivityDay[] {
  const days: ActivityDay[] = [];
  let current: ActivityDay | null = null;
  for (const entry of entries) {
    const date = entry.occurredAt.toISOString().slice(0, 10);
    if (!current || current.date !== date) {
      current = { date, entries: [] };
      days.push(current);
    }
    current.entries.push(entry);
  }
  return days;
}

/**
 * One page of the merged activity feed, newest first. Merges the three sources
 * (tool invocations + sync + enrichment), applies the keyset cursor, and
 * returns a stable, non-overlapping page plus its day grouping and the cursor
 * for the next page.
 */
export async function getActivityFeed(
  params: ActivityFeedParams = {},
): Promise<ActivityFeedPage> {
  const limit = Math.min(
    Math.max(1, Math.floor(params.limit ?? DEFAULT_PAGE_SIZE)),
    MAX_PAGE_SIZE,
  );
  const cursor = decodeCursor(params.cursor);
  const take = limit + 1; // +1 sentinel decides whether another page exists

  const [toolEntries, syncEntries, enrichmentEntries] = await Promise.all([
    loadToolInvocationEntries(cursor, take),
    loadSyncEntries(cursor, take),
    loadEnrichmentEntries(cursor, take),
  ]);

  const merged = [...toolEntries, ...syncEntries, ...enrichmentEntries].sort(
    compareEntriesDesc,
  );

  const hasMore = merged.length > limit;
  const entries = merged.slice(0, limit);
  const nextCursor =
    hasMore && entries.length > 0
      ? encodeCursor(entries[entries.length - 1])
      : null;

  return { entries, days: groupActivityByDay(entries), nextCursor };
}

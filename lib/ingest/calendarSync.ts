/**
 * Calendar sync engine — Track B / D6 (AC-FN-6).
 *
 * Per `calendar_feeds` row: fetch the platform .ics, parse it, and reconcile
 * `bookings` against it (docs/PLAN.md "Booking ingestion" → iCal import is the
 * dates/existence authority for `source != manual`). The sync engine writes
 * synced rows through its OWN ingest path — NOT `bookingService`, whose manual
 * authority rule deliberately throws on `source != manual` rows (see that
 * service's module doc). `bookingService` is only the authority for the manual
 * path, which sync never touches.
 *
 * Reconciliation rules:
 *   - New event (UID unseen)  → create a `source=<platform>` booking AND
 *     auto-create a `requested_by=system` cleaning turnover for checkout day
 *     (default cleaning template).
 *   - Existing event, dates changed → update the booking's dates (sync is the
 *     authority) and reschedule its UNSTARTED turnover to the new checkout.
 *   - Event gone from the feed OR STATUS:CANCELLED → cancel the booking; its
 *     UNSTARTED auto-turnover is CANCELLED (deleted — the work-order enum has
 *     no cancelled state and an unstarted system turnover carries no history),
 *     an already-STARTED one is FLAGGED for owner review, never cancelled.
 *
 * `last_hash` short-circuit: when the fetched feed body hashes to the stored
 * `last_hash`, processing is skipped (only `last_synced_at` is bumped). All
 * writes are UID-keyed and existence-checked, so re-runs are idempotent
 * regardless of the hash gate.
 */
import { createHash } from "node:crypto";

import { and, eq, inArray, isNotNull } from "drizzle-orm";
import {
  sync as icalSync,
  type CalendarComponent,
  type ParameterValue,
  type VCalendar,
  type VEvent,
} from "node-ical";

import { db } from "@/lib/db";
import {
  bookings,
  calendarFeeds,
  calendarPlatformEnum,
  workflowTemplates,
  workOrders,
} from "@/lib/db/schema";
import { createWorkOrder, type WorkOrderStatus } from "@/lib/services/workOrderService";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CalendarFeedRow = typeof calendarFeeds.$inferSelect;
type BookingRow = typeof bookings.$inferSelect;
type BookingSource = BookingRow["source"];
type CalendarPlatform = (typeof calendarPlatformEnum.enumValues)[number];

/** A normalized VEVENT: dates + whether the platform marked it cancelled. */
export interface ParsedIcalEvent {
  uid: string;
  checkIn: Date;
  checkOut: Date;
  cancelled: boolean;
  summary: string | null;
}

export interface FeedSyncResult {
  feedId: string;
  unitId: string;
  /** True when nothing was reconciled (hash unchanged or unsupported platform). */
  skipped: boolean;
  reason?: "unchanged" | "unsupported_platform" | "error";
  error?: string;
  created: number;
  updated: number;
  cancelled: number;
  turnoversCreated: number;
  turnoversCancelled: number;
  turnoversFlagged: number;
  turnoversRescheduled: number;
}

// ---------------------------------------------------------------------------
// Constants (data-driven — no magic literals)
// ---------------------------------------------------------------------------

/**
 * Only these platforms map to a `bookings.source`. `other` has no source enum
 * value, so its feeds are skipped (not silently mis-attributed).
 */
const PLATFORM_TO_SOURCE = {
  airbnb: "airbnb",
  furnished_finder: "furnished_finder",
  other: null,
} as const satisfies Record<CalendarPlatform, BookingSource | null>;

/**
 * "Unstarted" work-order statuses — the UI maps these to "not started" (owner
 * spec §6). An auto-turnover in one of these is safe to cancel with its
 * booking; anything past this is "started" and gets flagged instead.
 */
const UNSTARTED_STATUSES: readonly WorkOrderStatus[] = ["requested", "assigned"];

/** Auto-turnovers are always this type (the "default cleaning template" flow). */
const TURNOVER_TYPE = "cleaning" as const;

/**
 * Marker prepended to a started turnover's notes when its booking cancels.
 * Exported so the ingest tests (D11) can assert the flag without cancelling.
 * Presence of this sentinel also makes flagging idempotent across re-runs.
 */
export const TURNOVER_FLAG_SENTINEL = "[sync:booking-cancelled]";

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

function isVEvent(
  component: CalendarComponent | VCalendar | undefined,
): component is VEvent {
  return !!component && component.type === "VEVENT";
}

/** node-ical returns a bare string or a `{ val, params }` wrapper. */
function paramValue(value: ParameterValue | undefined): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  return value.val ?? null;
}

/**
 * Parse an .ics body into normalized events. VEVENTs without a UID or without
 * a resolvable start/end are dropped (a feed row we can't key or date-bound is
 * not actionable). Exported for the ingest test suite.
 */
export function parseIcsEvents(icsText: string): ParsedIcalEvent[] {
  const data = icalSync.parseICS(icsText);
  const events: ParsedIcalEvent[] = [];
  for (const component of Object.values(data)) {
    if (!isVEvent(component)) continue;
    const uid = component.uid;
    const checkIn = component.start;
    // A VEVENT without DTEND is a zero-length hold — treat end as start.
    const checkOut = component.end ?? component.start;
    if (!uid || !checkIn || !checkOut) continue;
    events.push({
      uid,
      checkIn: new Date(checkIn),
      checkOut: new Date(checkOut),
      cancelled: component.status === "CANCELLED",
      summary: paramValue(component.summary),
    });
  }
  return events;
}

/** SHA-256 hex of the raw feed body — the `last_hash` short-circuit key. */
export function computeFeedHash(icsText: string): string {
  return createHash("sha256").update(icsText).digest("hex");
}

async function fetchIcsText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { Accept: "text/calendar" } });
  if (!res.ok) {
    throw new Error(`calendar feed fetch failed (${res.status}): ${url}`);
  }
  return res.text();
}

// ---------------------------------------------------------------------------
// Turnover side-effects
// ---------------------------------------------------------------------------

/** The default cleaning template id (earliest cleaning template), or null. */
async function getDefaultCleaningTemplateId(): Promise<string | null> {
  const [row] = await db
    .select({ id: workflowTemplates.id })
    .from(workflowTemplates)
    .where(eq(workflowTemplates.type, TURNOVER_TYPE))
    .orderBy(workflowTemplates.createdAt)
    .limit(1);
  return row?.id ?? null;
}

function turnoverScope(booking: {
  source: BookingSource;
  checkOut: Date;
}): string {
  const checkoutDay = booking.checkOut.toISOString().slice(0, 10);
  return `Turnover clean — auto-created from ${booking.source} booking sync (checkout ${checkoutDay}).`;
}

/** Loads the booking's system-created cleaning turnovers (0..n, usually 0-1). */
async function getSystemTurnovers(bookingId: string) {
  return db
    .select()
    .from(workOrders)
    .where(
      and(
        eq(workOrders.bookingId, bookingId),
        eq(workOrders.requestedBy, "system"),
        eq(workOrders.type, TURNOVER_TYPE),
      ),
    );
}

/**
 * Auto-create the checkout-day turnover if one does not already exist for the
 * booking (idempotent). Returns true when a work order was created.
 */
async function ensureTurnover(booking: {
  id: string;
  unitId: string;
  source: BookingSource;
  checkOut: Date;
}): Promise<boolean> {
  const existing = await getSystemTurnovers(booking.id);
  if (existing.length > 0) return false;
  const templateId = await getDefaultCleaningTemplateId();
  await createWorkOrder({
    unitId: booking.unitId,
    type: TURNOVER_TYPE,
    scope: turnoverScope(booking),
    bookingId: booking.id,
    workflowTemplateId: templateId ?? undefined,
    scheduledAt: booking.checkOut,
    requestedBy: "system",
  });
  return true;
}

/** Move any UNSTARTED system turnover to the new checkout. Returns count moved. */
async function rescheduleUnstartedTurnover(
  bookingId: string,
  newCheckOut: Date,
): Promise<number> {
  const moved = await db
    .update(workOrders)
    .set({ scheduledAt: newCheckOut })
    .where(
      and(
        eq(workOrders.bookingId, bookingId),
        eq(workOrders.requestedBy, "system"),
        eq(workOrders.type, TURNOVER_TYPE),
        inArray(workOrders.status, UNSTARTED_STATUSES),
      ),
    )
    .returning({ id: workOrders.id });
  return moved.length;
}

function composeFlagNote(existing: string | null): string {
  const flag =
    `${TURNOVER_FLAG_SENTINEL} Platform booking was cancelled while this ` +
    "turnover was already in progress — needs owner review.";
  return existing?.trim() ? `${existing}\n${flag}` : flag;
}

/**
 * A booking cancelled → reconcile its auto-turnover: an UNSTARTED one is
 * deleted (its step completions cascade); a STARTED one is FLAGGED (never
 * cancelled) exactly once. All branches are idempotent on re-run.
 */
async function reconcileCancelledTurnovers(
  bookingId: string,
): Promise<{ deleted: number; flagged: number }> {
  const turnovers = await getSystemTurnovers(bookingId);
  let deleted = 0;
  let flagged = 0;
  for (const wo of turnovers) {
    if (UNSTARTED_STATUSES.includes(wo.status)) {
      await db.delete(workOrders).where(eq(workOrders.id, wo.id));
      deleted++;
    } else if (!(wo.notes ?? "").includes(TURNOVER_FLAG_SENTINEL)) {
      await db
        .update(workOrders)
        .set({ notes: composeFlagNote(wo.notes) })
        .where(eq(workOrders.id, wo.id));
      flagged++;
    }
  }
  return { deleted, flagged };
}

// ---------------------------------------------------------------------------
// Per-feed sync
// ---------------------------------------------------------------------------

function emptyResult(feed: CalendarFeedRow): FeedSyncResult {
  return {
    feedId: feed.id,
    unitId: feed.unitId,
    skipped: false,
    created: 0,
    updated: 0,
    cancelled: 0,
    turnoversCreated: 0,
    turnoversCancelled: 0,
    turnoversFlagged: 0,
    turnoversRescheduled: 0,
  };
}

/**
 * Reconcile a single feed. `options.icsText` lets tests drive the engine with
 * a fixture body instead of a live fetch; production passes nothing and the
 * engine fetches `feed.url`.
 */
export async function syncCalendarFeed(
  feed: CalendarFeedRow,
  options: { icsText?: string } = {},
): Promise<FeedSyncResult> {
  const result = emptyResult(feed);

  const source = PLATFORM_TO_SOURCE[feed.platform];
  if (source === null) {
    return { ...result, skipped: true, reason: "unsupported_platform" };
  }

  const icsText = options.icsText ?? (await fetchIcsText(feed.url));
  const hash = computeFeedHash(icsText);

  // Hash short-circuit: unchanged feed → bump last_synced_at only.
  if (feed.lastHash && feed.lastHash === hash) {
    await db
      .update(calendarFeeds)
      .set({ lastSyncedAt: new Date() })
      .where(eq(calendarFeeds.id, feed.id));
    return { ...result, skipped: true, reason: "unchanged" };
  }

  // UID-key the feed (last occurrence wins) then partition active vs cancelled.
  const byUid = new Map<string, ParsedIcalEvent>();
  for (const event of parseIcsEvents(icsText)) byUid.set(event.uid, event);
  const activeEvents = [...byUid.values()].filter((e) => !e.cancelled);
  const activeUids = new Set(activeEvents.map((e) => e.uid));

  // Existing synced rows for THIS feed's unit+source (a unit may carry feeds
  // from more than one platform — never touch the other platform's mirror).
  const existing = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.unitId, feed.unitId),
        eq(bookings.source, source),
        isNotNull(bookings.externalRef),
      ),
    );
  const existingByUid = new Map(existing.map((b) => [b.externalRef!, b]));

  // --- upsert active events ---
  for (const event of activeEvents) {
    const prior = existingByUid.get(event.uid);
    if (!prior) {
      const [created] = await db
        .insert(bookings)
        .values({
          unitId: feed.unitId,
          kind: "booking",
          source,
          externalRef: event.uid,
          checkIn: event.checkIn,
          checkOut: event.checkOut,
          status: "confirmed",
        })
        .onConflictDoUpdate({
          target: bookings.externalRef,
          set: {
            checkIn: event.checkIn,
            checkOut: event.checkOut,
            status: "confirmed",
          },
        })
        .returning();
      result.created++;
      if (await ensureTurnover(created)) result.turnoversCreated++;
      continue;
    }

    const datesChanged =
      prior.checkIn.getTime() !== event.checkIn.getTime() ||
      prior.checkOut.getTime() !== event.checkOut.getTime();
    const wasCancelled = prior.status === "cancelled";
    if (!datesChanged && !wasCancelled) continue;

    await db
      .update(bookings)
      .set({
        checkIn: event.checkIn,
        checkOut: event.checkOut,
        status: "confirmed",
      })
      .where(eq(bookings.id, prior.id));
    result.updated++;

    // A resurrected (previously cancelled) booking may have lost its turnover.
    if (wasCancelled) {
      if (
        await ensureTurnover({
          id: prior.id,
          unitId: prior.unitId,
          source,
          checkOut: event.checkOut,
        })
      ) {
        result.turnoversCreated++;
      }
    }
    result.turnoversRescheduled += await rescheduleUnstartedTurnover(
      prior.id,
      event.checkOut,
    );
  }

  // --- cancel rows absent from (or cancelled in) the feed ---
  for (const booking of existing) {
    if (activeUids.has(booking.externalRef!)) continue;
    if (booking.status !== "cancelled") {
      await db
        .update(bookings)
        .set({ status: "cancelled" })
        .where(eq(bookings.id, booking.id));
      result.cancelled++;
    }
    const { deleted, flagged } = await reconcileCancelledTurnovers(booking.id);
    result.turnoversCancelled += deleted;
    result.turnoversFlagged += flagged;
  }

  await db
    .update(calendarFeeds)
    .set({ lastHash: hash, lastSyncedAt: new Date() })
    .where(eq(calendarFeeds.id, feed.id));

  return result;
}

// ---------------------------------------------------------------------------
// All-feeds sweep (the cron entry point)
// ---------------------------------------------------------------------------

export interface CalendarSyncSummary {
  feeds: number;
  results: FeedSyncResult[];
}

/**
 * Reconcile every `calendar_feeds` row. A single feed's failure is captured in
 * its result (reason="error") and never aborts the sweep — one bad platform
 * feed must not block the others.
 */
export async function syncAllCalendarFeeds(): Promise<CalendarSyncSummary> {
  const feeds = await db.select().from(calendarFeeds);
  const results: FeedSyncResult[] = [];
  for (const feed of feeds) {
    try {
      results.push(await syncCalendarFeed(feed));
    } catch (err) {
      results.push({
        ...emptyResult(feed),
        skipped: true,
        reason: "error",
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { feeds: feeds.length, results };
}

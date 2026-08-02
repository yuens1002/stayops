/**
 * Dashboard resolvers — Iteration 2B / D3 (AC-FN-3).
 *
 * Read-only queries that back the owner landing dashboard's portfolio-wide
 * sections. This module NEVER mutates: the dashboard's load-bearing rule
 * (AC-FN-1) is that tiles launch the agent, they don't act — so every export
 * here is a pure read the page chrome renders and the launcher stages from.
 *
 * ── getTodayTimeline (D3) ────────────────────────────────────────────────────
 * The TODAY section: for one calendar day, the portfolio's guest arrivals
 * (check-ins), departures (checkouts), and scheduled turnover cleans, merged
 * into one time-ordered stream, each row carrying its unit and (where it has
 * one) its booking. A day with no activity returns `[]` — an empty day is a
 * valid answer, never an error.
 *
 * ── getMonthMoney (D4) ───────────────────────────────────────────────────────
 * The THIS MONTH section: recorded booking payouts IN versus recorded expenses
 * OUT for one calendar month, portfolio-wide. This is a bookkeeping readout of
 * what has been RECORDED — annotated payouts (booking `amountCents`, filled in
 * from Airbnb confirmation emails) and mirrored expenses (the `expenses` rows
 * work-order approval writes) — NOT accounting truth, and the UI states that
 * basis (AC-FN-4). Cancelled bookings contribute nothing.
 *
 * ── Timezone ────────────────────────────────────────────────────────────────
 * The day/month is a UTC calendar bucket, matching lib/format.ts's "everything
 * renders in UTC" decision (no property timezone exists yet; UTC keeps the
 * server render and client hydration byte-identical). `getTodayTimeline(new
 * Date())` returns "today in UTC"; `getMonthMoney(new Date())` returns "this
 * month in UTC". Property-local bucketing arrives with the timezone backend
 * (M1), same as the formatter.
 */
import { and, asc, eq, gte, inArray, lt, ne } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  bookings,
  expenses,
  properties,
  units,
  workOrders,
} from "@/lib/db/schema";
import { formatMonthLabel } from "@/lib/format";

type BookingRow = typeof bookings.$inferSelect;
type WorkOrderRow = typeof workOrders.$inferSelect;

/** Milliseconds in a 24h day — the width of one UTC calendar-day bucket. */
const MS_PER_DAY = 86_400_000;

/**
 * Kinds that constitute a guest arrival/departure. A `block` is an owner
 * date-hold (personal use / maintenance window — lib/db/schema/bookings.ts),
 * not a guest check-in/checkout, so it never appears on the timeline.
 */
const CHECK_EVENT_KINDS = ["booking", "lease"] as const satisfies ReadonlyArray<
  BookingRow["kind"]
>;

/**
 * A "turnover" is a cleaning work order (docs/PLAN.md — the turnover clean
 * between guests; calendarSync's TURNOVER_TYPE). Owner- and system-created
 * cleaning jobs both count: the timeline shows every clean scheduled that day,
 * whoever requested it. Maintenance/other work orders are not turnovers.
 */
const TURNOVER_TYPE = "cleaning" as const satisfies WorkOrderRow["type"];

// ---------------------------------------------------------------------------
// Result shape (discriminated on `kind` so the D1 dashboard can branch)
// ---------------------------------------------------------------------------

export type TimelineKind = "check_in" | "check_out" | "turnover";

/** The unit an event happens at, with its parent property for context. */
export interface TimelineUnit {
  id: string;
  label: string;
  propertyId: string;
  propertyName: string;
}

/** The booking an event belongs to (the guest arrival/stay it concerns). */
export interface TimelineBooking {
  id: string;
  kind: BookingRow["kind"];
  status: BookingRow["status"];
  guestName: string | null;
  partySize: number | null;
  checkIn: Date;
  checkOut: Date;
}

/** The work order behind a turnover row. */
export interface TimelineTurnover {
  id: string;
  status: WorkOrderRow["status"];
  scope: string;
  scheduledAt: Date;
  contactId: string | null;
  requestedBy: WorkOrderRow["requestedBy"];
}

interface TimelineItemBase {
  /** The event instant used for ordering (check-in/out time or scheduledAt). */
  at: Date;
  unit: TimelineUnit;
}

/** A guest arrival or departure — the booking is always present. */
export interface BookingTimelineItem extends TimelineItemBase {
  kind: "check_in" | "check_out";
  booking: TimelineBooking;
}

/** A scheduled turnover clean — `booking` is the stay it follows, if linked. */
export interface TurnoverTimelineItem extends TimelineItemBase {
  kind: "turnover";
  turnover: TimelineTurnover;
  booking: TimelineBooking | null;
}

export type TimelineItem = BookingTimelineItem | TurnoverTimelineItem;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Half-open [start, end) bounds of the UTC calendar day containing `date`. */
function utcDayBounds(date: Date): { start: Date; end: Date } {
  const start = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  return { start, end: new Date(start.getTime() + MS_PER_DAY) };
}

/**
 * Tie-break rank when two events share an instant: departures, then their
 * turnover, then arrivals — the natural morning→midday→afternoon shape of a
 * turnover day, so equal-timestamped rows still read in operational order.
 */
const KIND_RANK: Record<TimelineKind, number> = {
  check_out: 0,
  turnover: 1,
  check_in: 2,
};

function toTimelineBooking(row: BookingRow): TimelineBooking {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    guestName: row.guestName,
    partySize: row.partySize,
    checkIn: row.checkIn,
    checkOut: row.checkOut,
  };
}

// ---------------------------------------------------------------------------
// D3 — today timeline
// ---------------------------------------------------------------------------

/**
 * The portfolio's check-ins, checkouts, and scheduled turnovers for the UTC
 * calendar day containing `date`, in time order. Cancelled bookings are
 * excluded (a cancelled stay has no arrival/departure); blocks are excluded
 * (they carry no guest). A day with no activity returns `[]`. Pure read.
 */
export async function getTodayTimeline(date: Date): Promise<TimelineItem[]> {
  const { start, end } = utcDayBounds(date);

  // Bookings arriving OR departing within the day (one query, filtered twice
  // below) — kind in booking|lease, never cancelled.
  const bookingRows = await db
    .select({
      booking: bookings,
      unit: {
        id: units.id,
        label: units.label,
        propertyId: properties.id,
        propertyName: properties.name,
      },
    })
    .from(bookings)
    .innerJoin(units, eq(bookings.unitId, units.id))
    .innerJoin(properties, eq(units.propertyId, properties.id))
    .where(
      and(
        inArray(bookings.kind, [...CHECK_EVENT_KINDS]),
        eq(bookings.status, "confirmed"),
      ),
    );

  const items: TimelineItem[] = [];

  for (const { booking, unit } of bookingRows) {
    if (booking.checkIn >= start && booking.checkIn < end) {
      items.push({
        kind: "check_in",
        at: booking.checkIn,
        unit,
        booking: toTimelineBooking(booking),
      });
    }
    if (booking.checkOut >= start && booking.checkOut < end) {
      items.push({
        kind: "check_out",
        at: booking.checkOut,
        unit,
        booking: toTimelineBooking(booking),
      });
    }
  }

  // Turnovers scheduled within the day — cleaning work orders, with their
  // unit and (left-joined) originating booking.
  const turnoverRows = await db
    .select({
      workOrder: workOrders,
      unit: {
        id: units.id,
        label: units.label,
        propertyId: properties.id,
        propertyName: properties.name,
      },
      booking: bookings,
    })
    .from(workOrders)
    .innerJoin(units, eq(workOrders.unitId, units.id))
    .innerJoin(properties, eq(units.propertyId, properties.id))
    .leftJoin(bookings, eq(workOrders.bookingId, bookings.id))
    .where(
      and(
        eq(workOrders.type, TURNOVER_TYPE),
        gte(workOrders.scheduledAt, start),
        lt(workOrders.scheduledAt, end),
      ),
    )
    .orderBy(asc(workOrders.scheduledAt));

  for (const { workOrder, unit, booking } of turnoverRows) {
    // scheduledAt is non-null here — the WHERE filtered it into the day.
    const scheduledAt = workOrder.scheduledAt as Date;
    items.push({
      kind: "turnover",
      at: scheduledAt,
      unit,
      turnover: {
        id: workOrder.id,
        status: workOrder.status,
        scope: workOrder.scope,
        scheduledAt,
        contactId: workOrder.contactId,
        requestedBy: workOrder.requestedBy,
      },
      booking: booking ? toTimelineBooking(booking) : null,
    });
  }

  // Time order across all three streams; deterministic on ties (see KIND_RANK,
  // then unit label, then a stable id) so pagination/tests never flap.
  items.sort((a, b) => {
    const byTime = a.at.getTime() - b.at.getTime();
    if (byTime !== 0) return byTime;
    const byKind = KIND_RANK[a.kind] - KIND_RANK[b.kind];
    if (byKind !== 0) return byKind;
    const byUnit = a.unit.label.localeCompare(b.unit.label);
    if (byUnit !== 0) return byUnit;
    return timelineRowId(a).localeCompare(timelineRowId(b));
  });

  return items;
}

/** The underlying row id for a final, stable tie-break. */
function timelineRowId(item: TimelineItem): string {
  return item.kind === "turnover" ? item.turnover.id : item.booking.id;
}

// ---------------------------------------------------------------------------
// D4 — month money summary (recorded payouts in vs recorded expenses out)
// ---------------------------------------------------------------------------

/**
 * The standing basis line the THIS MONTH section must render (AC-FN-4): this is
 * a sum of what has been RECORDED, not reconciled accounting. Single source so
 * the service and the UI never phrase the caveat differently.
 */
export const MONTH_MONEY_BASIS =
  "Recorded payouts vs recorded expenses — not accounting truth.";

export interface MonthMoney {
  /** Full year of the summarized month. */
  year: number;
  /** 1-based month (1 = January). */
  month: number;
  /** e.g. "August 2026" — via the shared formatter (font-heading in the UI). */
  monthLabel: string;
  /** Sum of non-cancelled booking payouts arriving this month (`amountCents`). */
  inCents: number;
  /** Sum of `expenses.amountCents` incurred this month. */
  outCents: number;
  /** `inCents - outCents` (may be negative). */
  netCents: number;
  /** The recorded-not-reconciled caveat the UI shows ({@link MONTH_MONEY_BASIS}). */
  basis: string;
}

/** Half-open [start, end) bounds of the UTC calendar month containing `date`. */
function utcMonthBounds(date: Date): { start: Date; end: Date } {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  return {
    start: new Date(Date.UTC(year, month, 1)),
    end: new Date(Date.UTC(year, month + 1, 1)),
  };
}

/**
 * The portfolio's recorded money for the UTC calendar month containing `date`:
 *
 *   IN  — booking payouts (`amountCents`) whose CHECK-IN falls in the month and
 *         whose booking is not cancelled. Check-in is the recognition date: the
 *         payout is realized for the month the stay begins. Rows with no
 *         recorded payout (iCal rows not yet enriched, leases billed monthly,
 *         owner blocks) contribute 0 — they are not payouts.
 *   OUT — `expenses.amountCents` whose `incurredAt` falls in the month (the
 *         work-order approval mirror plus non-work-order costs).
 *
 * A month with no recorded money returns zeros, never an error. Pure read —
 * like every dashboard resolver, this only reports (AC-FN-1).
 */
export async function getMonthMoney(date: Date): Promise<MonthMoney> {
  const { start, end } = utcMonthBounds(date);

  const [payoutRows, expenseRows] = await Promise.all([
    db
      .select({ amountCents: bookings.amountCents })
      .from(bookings)
      .where(
        and(
          gte(bookings.checkIn, start),
          lt(bookings.checkIn, end),
          ne(bookings.status, "cancelled"),
        ),
      ),
    db
      .select({ amountCents: expenses.amountCents })
      .from(expenses)
      .where(and(gte(expenses.incurredAt, start), lt(expenses.incurredAt, end))),
  ]);

  const inCents = payoutRows.reduce((sum, row) => sum + (row.amountCents ?? 0), 0);
  const outCents = expenseRows.reduce((sum, row) => sum + row.amountCents, 0);

  return {
    year: start.getUTCFullYear(),
    month: start.getUTCMonth() + 1,
    monthLabel: formatMonthLabel(start.getUTCFullYear(), start.getUTCMonth() + 1),
    inCents,
    outCents,
    netCents: inCents - outCents,
    basis: MONTH_MONEY_BASIS,
  };
}

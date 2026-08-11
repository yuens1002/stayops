/**
 * Calendar page — Track F / D6 (owner spec §5.2), interactive in 2B / D8;
 * repointed to live services in M1 / D6.
 *
 * Month timeline grid: rows = units, columns = days, bookings as horizontal
 * bars, with turnover / maintenance / routine markers and a legend. The grid
 * itself is `OwnerCalendarTimeline`, a client component that switches months
 * across the rolling window and reveals per-event detail in a popover. The
 * window is prepared here on the server; the client component owns only the
 * interaction — its props shape is unchanged, just fed real data.
 *
 * Live reads now back the window (was the `OWNER_CALENDAR_*` fixtures): one
 * `bookingService.listBookingsInRange` over the whole window → bars (bucketed
 * per month in JS, clamped to each month with continues-before/after flags);
 * one `workOrderService.listWorkOrders` over the window → turnover (cleaning) +
 * maintenance markers; `routineService` series + visits → routine markers.
 * Routine series attach to a PROPERTY, not a unit, so their visits are placed
 * on the property's first unit row (deterministic; no unit linkage exists).
 *
 * Day math is UTC to agree with `lib/format`. Server component; dynamic.
 */
import { OwnerCalendarTimeline } from "@/components/a2ui/owner-chrome/OwnerCalendarTimeline";
import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import type {
  OwnerCalendar,
  TimelineBar,
  TimelineMarker,
  TimelineRow,
} from "@/components/a2ui/owner-chrome/fixtures";
import { formatBedBath } from "@/lib/format";
import {
  listBookingsInRange,
  type BookingRow,
} from "@/lib/services/bookingService";
import { listProperties, listUnits } from "@/lib/services/propertyService";
import { listRoutineSeries, listRoutineVisits } from "@/lib/services/routineService";
import { listWorkOrders } from "@/lib/services/workOrderService";

export const dynamic = "force-dynamic";

const MS_PER_DAY = 86_400_000;

/** Rolling ~12-month window: 3 months back through 8 forward of the anchor. */
const WINDOW_MONTHS_BACK = 3;
const WINDOW_MONTHS_FORWARD = 8;

/** `"YYYY-MM"` key for a UTC year + 0-based month index. */
function monthKey(year: number, monthIndex: number): string {
  const at = new Date(Date.UTC(year, monthIndex, 1));
  const mm = String(at.getUTCMonth() + 1).padStart(2, "0");
  return `${at.getUTCFullYear()}-${mm}`;
}

/** UTC [start, end) bounds + day count for a `"YYYY-MM"` key. */
function monthBounds(key: string): {
  year: number;
  monthIndex: number;
  start: Date;
  end: Date;
  daysInMonth: number;
} {
  const [year, month] = key.split("-").map(Number);
  const monthIndex = month - 1;
  return {
    year,
    monthIndex,
    start: new Date(Date.UTC(year, monthIndex, 1)),
    end: new Date(Date.UTC(year, monthIndex + 1, 1)),
    daysInMonth: new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate(),
  };
}

/** A booking bar clamped to one month, or `null` when it doesn't overlap. */
function toBar(
  booking: BookingRow,
  key: string,
  bounds: ReturnType<typeof monthBounds>,
): TimelineBar | null {
  const { year, monthIndex, start, end, daysInMonth } = bounds;
  if (booking.checkIn.getTime() >= end.getTime()) return null;
  if (booking.checkOut.getTime() <= start.getTime()) return null;

  const inThisMonth = (d: Date) =>
    d.getUTCFullYear() === year && d.getUTCMonth() === monthIndex;

  const continuesBefore = booking.checkIn.getTime() < start.getTime();
  const startDay = inThisMonth(booking.checkIn) ? booking.checkIn.getUTCDate() : 1;

  let endDay: number;
  let continuesAfter: boolean;
  if (booking.checkOut.getTime() <= end.getTime()) {
    endDay = inThisMonth(booking.checkOut)
      ? booking.checkOut.getUTCDate()
      : daysInMonth;
    continuesAfter = false;
  } else {
    endDay = daysInMonth;
    continuesAfter = true;
  }
  endDay = Math.max(endDay, startDay);

  const label =
    booking.kind === "block"
      ? "Owner block"
      : (booking.guestName ?? (booking.kind === "lease" ? "Lease" : "Guest"));

  // Bar pricing is DERIVED from the recorded payout, never the unit's list rate
  // (that would fabricate money for synced bookings). Booking bars only.
  let nightlyRateCents: number | undefined;
  let totalCents: number | undefined;
  if (booking.kind === "booking" && booking.amountCents != null) {
    totalCents = booking.amountCents;
    const nights = Math.max(
      1,
      Math.round(
        (booking.checkOut.getTime() - booking.checkIn.getTime()) / MS_PER_DAY,
      ),
    );
    nightlyRateCents = Math.round(booking.amountCents / nights);
  }

  return {
    id: `${booking.id}:${key}`,
    label,
    partySize: booking.partySize ?? undefined,
    pets: booking.pets ? true : undefined,
    kind: booking.kind,
    startDay,
    endDay,
    continuesBefore: continuesBefore || undefined,
    continuesAfter: continuesAfter || undefined,
    nightlyRateCents,
    totalCents,
  };
}

/** A single-day marker (turnover / maintenance / routine) in a given month. */
type DatedMarker = { at: Date; kind: TimelineMarker["kind"]; label: string };

/** Markers falling within a month, deduped per (kind, day) and day-ordered. */
function markersForMonth(
  markers: readonly DatedMarker[],
  bounds: ReturnType<typeof monthBounds>,
): TimelineMarker[] {
  const { start, end } = bounds;
  const seen = new Set<string>();
  const out: TimelineMarker[] = [];
  for (const marker of markers) {
    if (marker.at.getTime() < start.getTime()) continue;
    if (marker.at.getTime() >= end.getTime()) continue;
    const day = marker.at.getUTCDate();
    const dedupeKey = `${marker.kind}-${day}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({ day, kind: marker.kind, label: marker.label });
  }
  return out.sort((a, b) => a.day - b.day);
}

export default async function CalendarPage() {
  const now = new Date();
  const anchorYear = now.getUTCFullYear();
  const anchorMonthIndex = now.getUTCMonth();

  const windowStart = new Date(
    Date.UTC(anchorYear, anchorMonthIndex - WINDOW_MONTHS_BACK, 1),
  );
  const windowEnd = new Date(
    Date.UTC(anchorYear, anchorMonthIndex + WINDOW_MONTHS_FORWARD + 1, 1),
  );

  const [units, properties, bookings, workOrders, series] = await Promise.all([
    listUnits(),
    listProperties(),
    listBookingsInRange({ from: windowStart, to: windowEnd }),
    listWorkOrders({ scheduledFrom: windowStart, scheduledTo: windowEnd }),
    listRoutineSeries(),
  ]);

  const propertyById = new Map(properties.map((p) => [p.id, p]));

  // The property's first unit row absorbs its (unit-less) routine markers.
  const firstUnitByProperty = new Map<string, string>();
  for (const unit of units) {
    if (!firstUnitByProperty.has(unit.propertyId)) {
      firstUnitByProperty.set(unit.propertyId, unit.id);
    }
  }

  // Bucket every event stream by unit id (one pass each).
  const bookingsByUnit = new Map<string, BookingRow[]>();
  for (const booking of bookings) {
    const list = bookingsByUnit.get(booking.unitId) ?? [];
    list.push(booking);
    bookingsByUnit.set(booking.unitId, list);
  }

  const markersByUnit = new Map<string, DatedMarker[]>();
  const pushMarker = (unitId: string, marker: DatedMarker) => {
    const list = markersByUnit.get(unitId) ?? [];
    list.push(marker);
    markersByUnit.set(unitId, list);
  };
  for (const workOrder of workOrders) {
    if (!workOrder.scheduledAt) continue;
    if (workOrder.type === "cleaning") {
      pushMarker(workOrder.unitId, {
        at: workOrder.scheduledAt,
        kind: "turnover",
        label: "Turnover",
      });
    } else if (workOrder.type === "maintenance") {
      pushMarker(workOrder.unitId, {
        at: workOrder.scheduledAt,
        kind: "maintenance",
        label: workOrder.scope,
      });
    }
  }
  await Promise.all(
    series.map(async (s) => {
      const unitId = firstUnitByProperty.get(s.propertyId);
      if (!unitId) return;
      const visits = await listRoutineVisits({
        seriesId: s.id,
        from: windowStart,
        to: windowEnd,
      });
      for (const visit of visits) {
        pushMarker(unitId, {
          at: visit.visitedAt,
          kind: "routine",
          label: s.title,
        });
      }
    }),
  );

  // Stable unit-row identity (same rows every month; bars/markers vary).
  const unitRows = units.map((unit) => ({
    unitId: unit.id,
    unitLabel: unit.label,
    config:
      unit.bedrooms != null && unit.bathrooms != null
        ? formatBedBath(unit.bedrooms, unit.bathrooms)
        : "",
    propertyName: propertyById.get(unit.propertyId)?.name ?? "",
  }));

  const windowLength = WINDOW_MONTHS_BACK + WINDOW_MONTHS_FORWARD + 1;
  const months: OwnerCalendar[] = Array.from({ length: windowLength }, (_, i) => {
    const key = monthKey(anchorYear, anchorMonthIndex - WINDOW_MONTHS_BACK + i);
    const bounds = monthBounds(key);
    const rows: TimelineRow[] = unitRows.map((row) => ({
      ...row,
      bars: (bookingsByUnit.get(row.unitId) ?? [])
        .map((booking) => toBar(booking, key, bounds))
        .filter((bar): bar is TimelineBar => bar !== null),
      markers: markersForMonth(markersByUnit.get(row.unitId) ?? [], bounds),
    }));
    return { month: key, rows };
  });

  const anchorMonth = monthKey(anchorYear, anchorMonthIndex);

  return (
    <div className="flex flex-col gap-5">
      <OwnerPageHeader
        title="Calendar"
        subtitle="Bookings, turnovers, and routine visits across your units."
      />
      <OwnerCalendarTimeline
        months={months}
        anchorMonth={anchorMonth}
        today={{ month: anchorMonth, day: now.getUTCDate() }}
      />
    </div>
  );
}

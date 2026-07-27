/**
 * `OwnerCalendarTimeline` — owner spec §5.2, revised in design-pass D4.
 *
 * The owner calendar is a month TIMELINE, not the guest's single-unit month
 * picker (`BookingCalendar`): rows = units, columns = days, bookings render as
 * horizontal bars spanning check-in → checkout. Design-pass D4 changes the
 * presentation:
 *   - the grid is BORDERLESS — no card frame, no row dividers;
 *   - unit name + config render in serif (`font-prose`);
 *   - guest names abbreviate to first name + last initial (`Priya R.`);
 *   - each bar carries its in-month PERIOD, and — where the data exists
 *     (booking bars) — the per-stay total and per-day rate. This supersedes
 *     §5.2's original "no pricing" rule (owner decision 2026-07-24).
 * Turnover / maintenance / routine events sit as single-day dots under the bars.
 *
 * Static rendering only — month switching and tap-to-reveal detail are 2B.
 *
 * Server component: a read-only view. Day math is UTC so server and client
 * renders agree (matches `lib/format`).
 */
import { PawPrintIcon } from "lucide-react";

import {
  abbreviateName,
  formatMoney,
  formatMonthLabel,
  formatShortDate,
} from "@/lib/format";
import { cn } from "@/lib/utils";

import type {
  OwnerCalendar,
  TimelineBar,
  TimelineBarKind,
  TimelineMarkerKind,
  TimelineRow,
} from "./fixtures";

/** Column width per day; drives the min-width that forces horizontal scroll. */
const DAY_COLUMN_REM = 1.85;
/** Sticky unit-label column width (widened for the serif unit + config line). */
const LABEL_COLUMN = "7.5rem";
/** Demo "today" within the pinned August-2026 month (see fixtures). */
const TODAY_DAY = 11;

const WEEKDAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"] as const;

const BAR_KIND_CLASSNAMES = {
  booking: "bg-primary text-primary-foreground",
  lease: "bg-accent-tint text-accent-strong ring-1 ring-card-border",
  block: "bg-muted text-muted-foreground ring-1 ring-card-border",
} as const satisfies Record<TimelineBarKind, string>;

const MARKER_KIND_CLASSNAMES = {
  turnover: "bg-status-success",
  maintenance: "bg-status-maintenance",
  routine: "bg-status-routine",
} as const satisfies Record<TimelineMarkerKind, string>;

const LEGEND = [
  { key: "booking", label: "Booking", swatch: "bg-primary" },
  { key: "lease", label: "Lease", swatch: "bg-accent-tint" },
  { key: "block", label: "Owner block", swatch: "bg-muted" },
  { key: "turnover", label: "Turnover", swatch: "bg-status-success" },
  { key: "maintenance", label: "Maintenance", swatch: "bg-status-maintenance" },
  { key: "routine", label: "Routine", swatch: "bg-status-routine" },
] as const;

function parseMonth(month: string): { year: number; monthIndex: number } {
  const [year, monthNumber] = month.split("-").map(Number);
  return { year, monthIndex: monthNumber };
}

/** `2026, 8, 8` → `"2026-08-08"` (zero-padded ISO for the shared formatters). */
function isoOfDay(year: number, monthIndex: number, day: number): string {
  const mm = String(monthIndex).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

/**
 * In-month span label: `"Aug 8 – 13"`. The month is drawn once from the start
 * day; the end is just its day number (all bars sit within the viewed month).
 */
function barPeriod(bar: TimelineBar, year: number, monthIndex: number): string {
  const start = formatShortDate(isoOfDay(year, monthIndex, bar.startDay));
  return `${start} – ${bar.endDay}`;
}

/** Guest / lease bars abbreviate the person; the owner block keeps its label. */
function barName(bar: TimelineBar): string {
  return bar.kind === "block" ? bar.label : abbreviateName(bar.label);
}

/** `"$825.00 · $165.00/night"` when the bar carries pricing, else `null`. */
function barPrice(bar: TimelineBar): string | null {
  if (bar.totalCents == null || bar.nightlyRateCents == null) return null;
  return `${formatMoney(bar.totalCents)} · ${formatMoney(bar.nightlyRateCents)}/night`;
}

function TimelineBarSpan({
  bar,
  year,
  monthIndex,
}: {
  bar: TimelineBar;
  year: number;
  monthIndex: number;
}) {
  const name = barName(bar);
  const price = barPrice(bar);
  const period = barPeriod(bar, year, monthIndex);
  const detail = price ? `${period} · ${price}` : period;

  return (
    <span
      data-timeline-bar={bar.id}
      data-bar-kind={bar.kind}
      style={{ gridColumn: `${bar.startDay} / ${bar.endDay + 1}`, gridRow: 1 }}
      className={cn(
        "z-10 flex min-w-0 flex-col justify-center gap-0.5 self-center overflow-hidden rounded-md px-2 py-1 text-[11px] leading-tight",
        BAR_KIND_CLASSNAMES[bar.kind],
        bar.continuesBefore && "rounded-l-none",
        bar.continuesAfter && "rounded-r-none",
      )}
    >
      <span className="flex items-center gap-1">
        {bar.continuesBefore ? <span aria-hidden="true">‹</span> : null}
        <span className="truncate font-medium">
          {bar.partySize ? `${name} · ${bar.partySize}` : name}
        </span>
        {bar.pets ? (
          <PawPrintIcon className="size-3 shrink-0" aria-label="Pets" />
        ) : null}
        {bar.continuesAfter ? (
          <span aria-hidden="true" className="ml-auto">
            ›
          </span>
        ) : null}
      </span>
      <span data-bar-detail className="truncate opacity-90">
        {detail}
      </span>
    </span>
  );
}

function TimelineUnitRow({
  row,
  daysInMonth,
  year,
  monthIndex,
}: {
  row: TimelineRow;
  daysInMonth: number;
  year: number;
  monthIndex: number;
}) {
  return (
    <div className="flex">
      <div
        style={{ width: LABEL_COLUMN }}
        className="sticky left-0 z-20 flex shrink-0 flex-col justify-center bg-background px-2 py-2"
      >
        {/* Unit name + config in serif (design-pass D4). */}
        <span className="font-prose text-sm font-semibold text-foreground">
          {row.unitLabel}
        </span>
        <span className="truncate font-prose text-[11px] text-muted-foreground">
          {row.config} · {row.propertyName}
        </span>
      </div>
      <div
        style={{
          gridTemplateColumns: `repeat(${daysInMonth}, ${DAY_COLUMN_REM}rem)`,
        }}
        className="grid grid-rows-[auto_auto] gap-y-0.5 py-2"
      >
        {row.bars.map((bar) => (
          <TimelineBarSpan
            key={bar.id}
            bar={bar}
            year={year}
            monthIndex={monthIndex}
          />
        ))}
        {row.markers.map((marker) => (
          <span
            key={`${marker.kind}-${marker.day}`}
            title={marker.label}
            style={{ gridColumn: marker.day, gridRow: 2 }}
            className="flex justify-center"
          >
            <span
              data-timeline-marker={marker.kind}
              className={cn(
                "size-2 rounded-full",
                MARKER_KIND_CLASSNAMES[marker.kind],
              )}
            />
            <span className="sr-only">{marker.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function OwnerCalendarTimeline({ calendar }: { calendar: OwnerCalendar }) {
  const { year, monthIndex } = parseMonth(calendar.month);
  const daysInMonth = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const days = Array.from({ length: daysInMonth }, (_, index) => {
    const day = index + 1;
    const weekday = new Date(Date.UTC(year, monthIndex - 1, day)).getUTCDay();
    return { day, weekday, isWeekend: weekday === 0 || weekday === 6 };
  });

  return (
    <section
      data-owner-chrome="calendar-timeline"
      className="flex flex-col gap-4"
    >
      {/* Borderless grid — no card frame, no row dividers (design-pass D4). */}
      <div className="overflow-x-auto">
        <div className="w-max min-w-full">
          {/* Header: month day axis */}
          <div className="flex">
            <div
              style={{ width: LABEL_COLUMN }}
              className="sticky left-0 z-20 flex shrink-0 items-center bg-background px-2 py-2"
            >
              <span className="font-heading text-xs font-bold text-foreground">
                {formatMonthLabel(year, monthIndex)}
              </span>
            </div>
            <div
              style={{
                gridTemplateColumns: `repeat(${daysInMonth}, ${DAY_COLUMN_REM}rem)`,
              }}
              className="grid py-1"
            >
              {days.map(({ day, weekday, isWeekend }) => (
                <div
                  key={day}
                  className={cn(
                    "flex flex-col items-center rounded-md py-0.5",
                    isWeekend && "bg-muted",
                    day === TODAY_DAY && "ring-1 ring-primary",
                  )}
                >
                  <span className="text-[11px] text-foreground">{day}</span>
                  <span className="text-[9px] text-muted-foreground">
                    {WEEKDAY_LETTERS[weekday]}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Unit rows */}
          {calendar.rows.map((row) => (
            <TimelineUnitRow
              key={row.unitId}
              row={row}
              daysInMonth={daysInMonth}
              year={year}
              monthIndex={monthIndex}
            />
          ))}
        </div>
      </div>

      <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {LEGEND.map((entry) => (
          <li key={entry.key} className="flex items-center gap-1.5">
            <span
              className={cn(
                "size-3 rounded-sm ring-1 ring-card-border",
                entry.swatch,
              )}
            />
            <span className="text-[11px] text-muted-foreground">
              {entry.label}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

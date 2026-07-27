/**
 * `OwnerCalendarTimeline` — Track F / D6 (owner spec §5.2).
 *
 * The owner calendar is a month TIMELINE, not the guest's single-unit month
 * picker (`BookingCalendar`): rows = units, columns = days, bookings render as
 * horizontal bars spanning check-in → checkout, with guest name, party size,
 * and a pet marker — but no pricing (§5.2). Turnover / maintenance / routine
 * events sit as single-day dots under the bars, keyed to the legend.
 *
 * Server component: a read-only view. Day math is UTC so server and client
 * renders agree (matches `lib/format`).
 */
import { PawPrintIcon } from "lucide-react";

import { formatMonthLabel } from "@/lib/format";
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
/** Sticky unit-label column width. */
const LABEL_COLUMN = "6.5rem";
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

/** Bar label: "Priya Raman · 4" (party size), pet icon rendered separately. */
function barSummary(bar: TimelineBar): string {
  return bar.partySize ? `${bar.label} · ${bar.partySize}` : bar.label;
}

function TimelineBarSpan({ bar }: { bar: TimelineBar }) {
  return (
    <span
      data-timeline-bar={bar.id}
      data-bar-kind={bar.kind}
      style={{ gridColumn: `${bar.startDay} / ${bar.endDay + 1}`, gridRow: 1 }}
      className={cn(
        "z-10 flex h-6 items-center gap-1 self-center overflow-hidden rounded-md px-1.5 text-[11px] font-medium whitespace-nowrap",
        BAR_KIND_CLASSNAMES[bar.kind],
        bar.continuesBefore && "rounded-l-none",
        bar.continuesAfter && "rounded-r-none",
      )}
    >
      {bar.continuesBefore ? <span aria-hidden="true">‹</span> : null}
      <span className="truncate">{barSummary(bar)}</span>
      {bar.pets ? (
        <PawPrintIcon className="size-3 shrink-0" aria-label="Pets" />
      ) : null}
      {bar.continuesAfter ? (
        <span aria-hidden="true" className="ml-auto">
          ›
        </span>
      ) : null}
    </span>
  );
}

function TimelineUnitRow({
  row,
  daysInMonth,
}: {
  row: TimelineRow;
  daysInMonth: number;
}) {
  return (
    <div className="flex border-b border-divider last:border-b-0">
      <div
        style={{ width: LABEL_COLUMN }}
        className="sticky left-0 z-20 flex shrink-0 flex-col justify-center bg-card px-2 py-2"
      >
        <span className="text-xs font-semibold text-foreground">
          {row.unitLabel}
        </span>
        <span className="truncate text-[10px] text-muted-foreground">
          {row.propertyName}
        </span>
      </div>
      <div
        style={{
          gridTemplateColumns: `repeat(${daysInMonth}, ${DAY_COLUMN_REM}rem)`,
        }}
        className="grid grid-rows-[auto_auto] gap-y-0.5 py-2"
      >
        {row.bars.map((bar) => (
          <TimelineBarSpan key={bar.id} bar={bar} />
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
      className="flex flex-col gap-3"
    >
      <div className="overflow-hidden rounded-xl bg-card ring-1 ring-card-border">
        <div className="overflow-x-auto">
          <div className="w-max min-w-full">
            {/* Header: month day axis */}
            <div className="flex border-b border-divider">
              <div
                style={{ width: LABEL_COLUMN }}
                className="sticky left-0 z-20 flex shrink-0 items-center bg-card px-2 py-2"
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
                    <span className="font-mono text-[11px] text-foreground">
                      {day}
                    </span>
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
              />
            ))}
          </div>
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

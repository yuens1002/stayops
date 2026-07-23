/**
 * `BookingCalendar` — Track F / D5.
 *
 * Month grid over one unit's availability (guest spec §5.5: date changes reuse
 * this card; range select over nights × rate). Renders the month in view, the
 * unavailable dates, the selected range with its endpoints, and the nights ×
 * nightly-rate total.
 *
 * Server component: the catalog carries no selection callback — `selectedRange`
 * arrives from the agent, so the grid is a view, not an input. All date math is
 * UTC so the server and client renders agree.
 */
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { BookingCalendarProps } from "@/lib/a2ui/catalog";
import { cn } from "@/lib/utils";

import { countNights, formatMonthLabel, formatUsdCents } from "./format";

/** Sunday-first column headings; `key` is stable, `label` is the single letter. */
const WEEKDAY_COLUMNS = [
  { key: "sun", label: "S" },
  { key: "mon", label: "M" },
  { key: "tue", label: "T" },
  { key: "wed", label: "W" },
  { key: "thu", label: "T" },
  { key: "fri", label: "F" },
  { key: "sat", label: "S" },
] as const;

type DayState = "available" | "unavailable" | "in-range" | "endpoint";

const DAY_STATE_CLASSNAMES = {
  available: "text-card-foreground",
  unavailable: "bg-muted text-muted-foreground line-through",
  "in-range": "bg-accent-tint text-accent-strong",
  endpoint: "bg-primary font-bold text-primary-foreground",
} as const satisfies Record<DayState, string>;

const LEGEND = [
  { key: "endpoint", label: "Check-in / out", swatch: "bg-primary" },
  { key: "in-range", label: "Your stay", swatch: "bg-accent-tint" },
  { key: "unavailable", label: "Unavailable", swatch: "bg-muted" },
] as const;

function parseMonth(month: string): { year: number; monthIndex: number } {
  const [year, monthNumber] = month.split("-").map(Number);
  return { year, monthIndex: monthNumber };
}

function isoDateFor(month: string, day: number): string {
  return `${month}-${String(day).padStart(2, "0")}`;
}

export function BookingCalendar({
  unitId,
  month,
  nightlyRateCents,
  unavailableDates,
  selectedRange,
}: BookingCalendarProps) {
  const { year, monthIndex } = parseMonth(month);
  const leadingBlanks = new Date(Date.UTC(year, monthIndex - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const unavailable = new Set(unavailableDates);

  const days = Array.from({ length: daysInMonth }, (_, index) => {
    const day = index + 1;
    const date = isoDateFor(month, day);
    let state: DayState = "available";
    if (
      selectedRange &&
      (date === selectedRange.checkIn || date === selectedRange.checkOut)
    ) {
      state = "endpoint";
    } else if (
      selectedRange &&
      date > selectedRange.checkIn &&
      date < selectedRange.checkOut
    ) {
      state = "in-range";
    } else if (unavailable.has(date)) {
      state = "unavailable";
    }
    return { day, date, state };
  });

  const nights = selectedRange
    ? countNights(selectedRange.checkIn, selectedRange.checkOut)
    : 0;

  return (
    <Card data-a2ui-component="BookingCalendar" data-unit-id={unitId}>
      <CardHeader>
        <CardTitle>{formatMonthLabel(year, monthIndex)}</CardTitle>
      </CardHeader>

      <CardContent>
        <div className="grid grid-cols-7 gap-1">
          {WEEKDAY_COLUMNS.map((column) => (
            <span
              key={column.key}
              className="pb-1 text-center font-heading text-[11px] font-bold text-muted-foreground"
            >
              {column.label}
            </span>
          ))}
          {Array.from({ length: leadingBlanks }, (_, index) => (
            <span key={`blank-${index}`} aria-hidden="true" />
          ))}
          {days.map(({ day, date, state }) => (
            <span
              key={date}
              data-date={date}
              data-day-state={state}
              className={cn(
                "flex aspect-square items-center justify-center rounded-md font-mono text-xs",
                DAY_STATE_CLASSNAMES[state],
              )}
            >
              {day}
            </span>
          ))}
        </div>
      </CardContent>

      <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {LEGEND.map((entry) => (
          <span key={entry.key} className="flex items-center gap-1.5">
            <span
              className={cn(
                "size-3 rounded-sm ring-1 ring-card-border",
                entry.swatch,
              )}
            />
            <span className="text-[11px] text-muted-foreground">
              {entry.label}
            </span>
          </span>
        ))}
      </CardContent>

      <CardContent>
        <dl className="border-t border-divider pt-3">
          <div className="flex items-baseline justify-between py-1">
            <dt className="text-xs text-muted-foreground">Nightly rate</dt>
            <dd className="font-mono text-xs">
              {formatUsdCents(nightlyRateCents)}
            </dd>
          </div>
          {selectedRange ? (
            <div className="flex items-baseline justify-between py-1">
              <dt className="text-xs text-muted-foreground">
                {nights} {nights === 1 ? "night" : "nights"} ×{" "}
                {formatUsdCents(nightlyRateCents)}
              </dt>
              <dd className="font-mono text-sm font-bold">
                {formatUsdCents(nights * nightlyRateCents)}
              </dd>
            </div>
          ) : null}
        </dl>
        {selectedRange ? null : (
          <p className="pt-1 font-serif text-sm text-muted-foreground">
            Pick your dates to see the total.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

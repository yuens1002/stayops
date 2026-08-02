"use client";

/**
 * `OwnerCalendarTimeline` — owner spec §5.2, revised in design-pass D4,
 * made interactive in 2B / D8 (AC-UI-4, AC-UI-5).
 *
 * The owner calendar is a month TIMELINE, not the guest's single-unit month
 * picker (`BookingCalendar`): rows = units, columns = days, bookings render as
 * horizontal bars spanning check-in → checkout. Design-pass D4 presentation:
 *   - the grid is BORDERLESS — no card frame, no row dividers;
 *   - unit name + config render in serif (`font-prose`);
 *   - guest names abbreviate to first name + last initial (`Priya R.`);
 *   - each bar carries its in-month PERIOD, and — where the data exists
 *     (booking bars) — the per-stay total and per-day rate.
 * Turnover / maintenance / routine events sit as single-day dots under the bars.
 *
 * 2B / D8 adds the two interactions the design review asked for:
 *   - a MONTH SWITCHER across a rolling ~12-month window, plus a **Today**
 *     control that returns to the anchor month, re-rendering the correct bars;
 *   - TAP-TO-REVEAL detail: every bar and every marker dot is a real button
 *     that opens a POPOVER (not a hover tooltip — there is no mouseover on
 *     mobile) with the guest first name + last initial, status, guests · nights
 *     and total. The popover is keyboard-accessible and dismissible by tap-away
 *     and Escape (Radix `Popover`).
 *
 * Client component: it owns the selected-month state and the popover triggers.
 * Day math is UTC so the numbers agree with `lib/format`. "Today" is anchored
 * to the demo month (`DEMO_TODAY`), not the wall clock, so the grid is
 * deterministic for the screenshot ACs.
 */
import { useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, PawPrintIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  abbreviateName,
  formatGuests,
  formatMoney,
  formatMonthLabel,
  formatShortDate,
} from "@/lib/format";
import { cn } from "@/lib/utils";

import {
  DEMO_TODAY,
  OWNER_CALENDAR_ANCHOR,
  OWNER_CALENDAR_MONTHS,
} from "./fixtures";
import type {
  OwnerCalendar,
  TimelineBar,
  TimelineBarKind,
  TimelineMarker,
  TimelineMarkerKind,
  TimelineRow,
} from "./fixtures";

/** Column width per day; drives the min-width that forces horizontal scroll. */
const DAY_COLUMN_REM = 1.85;
/** Sticky unit-label column width (widened for the serif unit + config line). */
const LABEL_COLUMN = "7.5rem";

const WEEKDAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"] as const;

/** One vocabulary for bar + marker kinds — feeds the legend AND the popover. */
const KIND_LABELS = {
  booking: "Booking",
  lease: "Lease · mid-term",
  block: "Owner block",
  turnover: "Turnover",
  maintenance: "Maintenance",
  routine: "Routine visit",
} as const satisfies Record<TimelineBarKind | TimelineMarkerKind, string>;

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
  { key: "booking", swatch: "bg-primary" },
  { key: "lease", swatch: "bg-accent-tint" },
  { key: "block", swatch: "bg-muted" },
  { key: "turnover", swatch: "bg-status-success" },
  { key: "maintenance", swatch: "bg-status-maintenance" },
  { key: "routine", swatch: "bg-status-routine" },
] as const satisfies readonly {
  key: TimelineBarKind | TimelineMarkerKind;
  swatch: string;
}[];

/** Short legend labels — the popover carries the fuller `KIND_LABELS` phrasing. */
const LEGEND_LABELS: Record<TimelineBarKind | TimelineMarkerKind, string> = {
  booking: "Booking",
  lease: "Lease",
  block: "Owner block",
  turnover: "Turnover",
  maintenance: "Maintenance",
  routine: "Routine",
};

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

/** In-month nights of a bounded bar (checkout day is not a night). */
function barNights(bar: TimelineBar): number {
  return bar.endDay - bar.startDay;
}

// ---------------------------------------------------------------------------
// Popover detail — the tap-to-reveal panel (AC-UI-5).
//
// Typography rule: everything here is a label / key-value (name, status,
// counts, money, dates) → the sans base face. No prose, no mono.
// ---------------------------------------------------------------------------

/** One key/value line inside a detail popover. */
function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-right text-xs font-medium text-foreground">
        {value}
      </dd>
    </div>
  );
}

function BarDetail({
  bar,
  year,
  monthIndex,
}: {
  bar: TimelineBar;
  year: number;
  monthIndex: number;
}) {
  const nights = barNights(bar);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <span
          className={cn(
            "size-2.5 shrink-0 rounded-full",
            bar.kind === "booking"
              ? "bg-primary"
              : bar.kind === "lease"
                ? "bg-accent-tint ring-1 ring-card-border"
                : "bg-muted ring-1 ring-card-border",
          )}
          aria-hidden="true"
        />
        <span className="font-heading text-sm font-semibold text-foreground">
          {barName(bar)}
        </span>
        {bar.pets ? (
          <PawPrintIcon className="size-3.5 text-muted-foreground" aria-label="Pets" />
        ) : null}
      </div>
      <dl className="flex flex-col gap-1">
        <DetailRow label="Status" value={KIND_LABELS[bar.kind]} />
        {bar.partySize ? (
          <DetailRow
            label="Party"
            value={
              bar.kind === "booking"
                ? `${formatGuests(bar.partySize)} · ${nights} ${nights === 1 ? "night" : "nights"}`
                : formatGuests(bar.partySize)
            }
          />
        ) : null}
        <DetailRow label="Dates" value={barPeriod(bar, year, monthIndex)} />
        {bar.totalCents != null ? (
          <DetailRow label="Total" value={formatMoney(bar.totalCents)} />
        ) : null}
      </dl>
    </div>
  );
}

function MarkerDetail({
  marker,
  year,
  monthIndex,
}: {
  marker: TimelineMarker;
  year: number;
  monthIndex: number;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5">
        <span
          className={cn(
            "size-2.5 shrink-0 rounded-full",
            MARKER_KIND_CLASSNAMES[marker.kind],
          )}
          aria-hidden="true"
        />
        <span className="font-heading text-sm font-semibold text-foreground">
          {marker.label}
        </span>
      </div>
      <dl className="flex flex-col gap-1">
        <DetailRow label="Type" value={KIND_LABELS[marker.kind]} />
        <DetailRow
          label="Date"
          value={formatShortDate(isoOfDay(year, monthIndex, marker.day))}
        />
      </dl>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Grid pieces
// ---------------------------------------------------------------------------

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
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-timeline-bar={bar.id}
          data-bar-kind={bar.kind}
          aria-label={`${name}, ${LEGEND_LABELS[bar.kind]}, ${period}`}
          style={{ gridColumn: `${bar.startDay} / ${bar.endDay + 1}`, gridRow: 1 }}
          className={cn(
            "z-10 flex min-w-0 cursor-pointer flex-col justify-center gap-0.5 self-center overflow-hidden rounded-md px-2 py-1 text-left text-[11px] leading-tight outline-none transition focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background aria-expanded:ring-2 aria-expanded:ring-ring",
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
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56">
        <BarDetail bar={bar} year={year} monthIndex={monthIndex} />
      </PopoverContent>
    </Popover>
  );
}

function TimelineMarkerDot({
  marker,
  year,
  monthIndex,
}: {
  marker: TimelineMarker;
  year: number;
  monthIndex: number;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-timeline-marker={marker.kind}
          aria-label={`${marker.label}, ${LEGEND_LABELS[marker.kind]}`}
          style={{ gridColumn: marker.day, gridRow: 2 }}
          className="group/marker flex cursor-pointer items-center justify-center rounded-full py-0.5 outline-none"
        >
          <span
            className={cn(
              "size-2 rounded-full ring-offset-1 ring-offset-background transition group-focus-visible/marker:ring-2 group-focus-visible/marker:ring-ring group-aria-expanded/marker:ring-2 group-aria-expanded/marker:ring-ring",
              MARKER_KIND_CLASSNAMES[marker.kind],
            )}
          />
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" className="w-52">
        <MarkerDetail marker={marker} year={year} monthIndex={monthIndex} />
      </PopoverContent>
    </Popover>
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
          <TimelineMarkerDot
            key={`${marker.kind}-${marker.day}`}
            marker={marker}
            year={year}
            monthIndex={monthIndex}
          />
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Month switcher + timeline
// ---------------------------------------------------------------------------

type Today = { month: string; day: number };

export function OwnerCalendarTimeline({
  months = OWNER_CALENDAR_MONTHS,
  anchorMonth = OWNER_CALENDAR_ANCHOR,
  today = DEMO_TODAY,
}: {
  months?: readonly OwnerCalendar[];
  anchorMonth?: string;
  today?: Today;
}) {
  const anchorIndex = Math.max(
    0,
    months.findIndex((entry) => entry.month === anchorMonth),
  );
  const [index, setIndex] = useState(anchorIndex);

  const calendar = months[index] ?? months[0];
  const { year, monthIndex } = parseMonth(calendar.month);
  const daysInMonth = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const days = Array.from({ length: daysInMonth }, (_, dayIndex) => {
    const day = dayIndex + 1;
    const weekday = new Date(Date.UTC(year, monthIndex - 1, day)).getUTCDay();
    return { day, weekday, isWeekend: weekday === 0 || weekday === 6 };
  });

  const atStart = index === 0;
  const atEnd = index === months.length - 1;
  const onAnchor = calendar.month === anchorMonth;
  const isTodayColumn = (day: number) =>
    calendar.month === today.month && day === today.day;

  return (
    <section
      data-owner-chrome="calendar-timeline"
      data-calendar-month={calendar.month}
      className="flex flex-col gap-4"
    >
      {/* Month switcher (D8 / AC-UI-4): prev / next across the window + Today. */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            data-calendar-nav="prev"
            aria-label="Previous month"
            disabled={atStart}
            onClick={() => setIndex((current) => Math.max(0, current - 1))}
          >
            <ChevronLeftIcon />
          </Button>
          <span
            aria-live="polite"
            className="min-w-[8.5rem] text-center font-heading text-sm font-bold text-foreground"
          >
            {formatMonthLabel(year, monthIndex)}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            data-calendar-nav="next"
            aria-label="Next month"
            disabled={atEnd}
            onClick={() =>
              setIndex((current) => Math.min(months.length - 1, current + 1))
            }
          >
            <ChevronRightIcon />
          </Button>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-calendar-nav="today"
          disabled={onAnchor}
          onClick={() => setIndex(anchorIndex)}
        >
          Today
        </Button>
      </div>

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
                    isTodayColumn(day) && "ring-1 ring-primary",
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
              {LEGEND_LABELS[entry.key]}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

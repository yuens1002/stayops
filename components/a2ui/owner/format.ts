/**
 * Presentation formatters + status vocabularies for the D5 catalog components
 * (`components/a2ui/owner/`).
 *
 * Scope note: D3 (guest) and D4 (contractor) land in the same wave and will
 * need the same money/date formatting. This module deliberately stays inside
 * the D5-owned directory; hoisting it to `lib/format.ts` once all three waves
 * have merged is the DRY follow-up (flagged to the orchestrator, not done here
 * to avoid two waves writing the same file concurrently).
 *
 * Every formatter pins `timeZone: "UTC"` so server and client renders agree —
 * viewer-local timezones arrive with real data in M1, not from fixtures.
 */
import type { ComponentProps } from "react";

import type { Badge } from "@/components/ui/badge";
import type { ReservationStatus } from "@/lib/a2ui/catalog";

type BadgeVariant = ComponentProps<typeof Badge>["variant"];

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

const usdWhole = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const usdCents = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** `8500` → `"$85"`, `8550` → `"$85.50"` (whole dollars drop the decimals). */
export function formatUsdCents(cents: number): string {
  const dollars = cents / 100;
  return cents % 100 === 0 ? usdWhole.format(dollars) : usdCents.format(dollars);
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;

/** Parse a catalog `isoDate` ("2026-08-14") as UTC midnight. */
function utcDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00Z`);
}

const monthDay = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const monthDayYear = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const dayOnly = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  timeZone: "UTC",
});

const monthYear = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const timeOfDay = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

/** `"2026-08-14" … "2026-08-18"` → `"Aug 14 – 18, 2026"` (cross-month/year aware). */
export function formatDateRange(checkIn: string, checkOut: string): string {
  const start = utcDate(checkIn);
  const end = utcDate(checkOut);
  if (start.getUTCFullYear() !== end.getUTCFullYear()) {
    return `${monthDayYear.format(start)} – ${monthDayYear.format(end)}`;
  }
  const endLabel =
    start.getUTCMonth() === end.getUTCMonth()
      ? dayOnly.format(end)
      : monthDay.format(end);
  return `${monthDay.format(start)} – ${endLabel}, ${end.getUTCFullYear()}`;
}

/** Nights between two catalog `isoDate`s (checkout day is not a night). */
export function countNights(checkIn: string, checkOut: string): number {
  return Math.round(
    (utcDate(checkOut).getTime() - utcDate(checkIn).getTime()) / MS_PER_DAY,
  );
}

/** `"2026-08"` → `"August 2026"`. */
export function formatMonthLabel(year: number, month: number): string {
  return monthYear.format(new Date(Date.UTC(year, month - 1, 1)));
}

/** `"2026-07-22T14:32:05Z"` → `"Jul 22 · 2:32 PM UTC"` (receipt timestamps). */
export function formatTimestamp(isoDateTime: string): string {
  const at = new Date(isoDateTime);
  return `${monthDay.format(at)} · ${timeOfDay.format(at)}`;
}

// ---------------------------------------------------------------------------
// Status vocabulary (guest spec §3 status pill)
// ---------------------------------------------------------------------------

/** Pill label + §8 status-pill variant per guest reservation status. */
export const RESERVATION_STATUS_PRESENTATION = {
  upcoming: { label: "Upcoming", variant: "routine" },
  checked_in: { label: "Checked in", variant: "success" },
  past: { label: "Past", variant: "outline" },
} as const satisfies Record<
  ReservationStatus,
  { label: string; variant: BadgeVariant }
>;

/**
 * Guest-surface display formatting — Track F / D3.
 *
 * Pure, timezone-free helpers shared by the guest cards. Catalog dates are
 * date-only ISO strings (`2026-07-20`); parsing them with `new Date()` would
 * anchor them at UTC midnight and render the previous day west of Greenwich —
 * and would differ between the server render and the client hydration. Every
 * helper here therefore works on the string parts, never on a local-time
 * `Date`.
 *
 * Scope note: these live under `components/a2ui/guest/` because D3 owns them;
 * if the contractor/owner waves need the same shapes, promote to `lib/`.
 */
import type { WorkOrderType } from "@/lib/a2ui/catalog";

const MONTH_ABBREVIATIONS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})/;

type IsoDateParts = { year: number; month: number; day: number };

/**
 * Leading `YYYY-MM-DD` of an ISO date or date-time, as numbers. Returns
 * `null` for anything that does not start with a calendar date, so callers can
 * fall back to the raw string rather than render "Invalid Date".
 */
function parseIsoDateParts(value: string): IsoDateParts | null {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

/** `2026-07-20` → `Jul 20`. Falls back to the input when unparseable. */
export function formatShortDate(isoDate: string): string {
  const parts = parseIsoDateParts(isoDate);
  if (!parts) return isoDate;
  return `${MONTH_ABBREVIATIONS[parts.month - 1]} ${parts.day}`;
}

/** `2026-07-20`, `2026-07-25` → `Jul 20 – Jul 25`. */
export function formatDateRange(checkIn: string, checkOut: string): string {
  return `${formatShortDate(checkIn)} – ${formatShortDate(checkOut)}`;
}

const MILLISECONDS_PER_DAY = 86_400_000;

/** Nights between two date-only ISO strings; `null` when either is unparseable. */
export function nightsBetween(
  checkIn: string,
  checkOut: string,
): number | null {
  const from = parseIsoDateParts(checkIn);
  const to = parseIsoDateParts(checkOut);
  if (!from || !to) return null;
  const nights =
    (Date.UTC(to.year, to.month - 1, to.day) -
      Date.UTC(from.year, from.month - 1, from.day)) /
    MILLISECONDS_PER_DAY;
  return nights > 0 ? nights : null;
}

/** `5` → `5 nights` (`1 night`); `null` nights → `null`. */
export function formatNights(checkIn: string, checkOut: string): string | null {
  const nights = nightsBetween(checkIn, checkOut);
  if (nights === null) return null;
  return `${nights} ${nights === 1 ? "night" : "nights"}`;
}

/** `2` → `2 guests` (`1 guest`). */
export function formatGuests(guests: number): string {
  return `${guests} ${guests === 1 ? "guest" : "guests"}`;
}

/**
 * Fixed `en-US`/USD money formatting: the locale is pinned so the server
 * render and the client hydration always agree (a runtime-default locale can
 * differ between the two).
 */
const CURRENCY_FORMATTER = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

/** `110000` → `$1,100.00`. */
export function formatCurrency(cents: number): string {
  return CURRENCY_FORMATTER.format(cents / 100);
}

/**
 * `wo-483` → `#483` (guest spec §5.2 renders "Work Order #483"). The `wo-`
 * prefix is the seeded id convention; ids without it render whole.
 */
export function formatWorkOrderRef(workOrderId: string): string {
  return `#${workOrderId.replace(/^wo[-_]?/i, "")}`;
}

/** Work-order type → guest-facing label (catalog `WORK_ORDER_TYPES`). */
export const WORK_ORDER_TYPE_LABELS: Record<WorkOrderType, string> = {
  cleaning: "Cleaning",
  maintenance: "Maintenance",
  other: "Request",
};

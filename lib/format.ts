/**
 * Cross-surface presentation formatters — Track F.
 *
 * Single source of truth for money / date / count / reference formatting used
 * by the guest, contractor, and owner A2UI components. Replaces the three
 * per-directory `components/a2ui/{guest,contractor,owner}/format.ts` copies,
 * which had drifted (most visibly: owner rendered whole-dollar amounts as
 * "$85" while guest rendered "$85.00" for the same cents value).
 *
 * ── Money rendering decision ────────────────────────────────────────────────
 * ONE money formatter, ALWAYS showing cents ("$1,100.00", "$85.00"). These are
 * financial figures shown to owners and guests; a nightly rate or a payment
 * amount that silently drops its decimals reads as a different (rounded) number
 * and is the exact drift this module exists to kill. The owner spec's prose
 * examples ("Approve & pay $85", "Marisol · $85") are illustrative shorthand,
 * not a "never show cents" requirement, so no bare-whole-dollar variant is kept
 * — everything routes through `formatMoney`. If a surface ever genuinely needs
 * bare dollars, add a NAMED variant here rather than re-diverging in a
 * component.
 *
 * ── Timezone ────────────────────────────────────────────────────────────────
 * Everything renders in UTC. The catalog carries date-only ISO strings
 * (`2026-08-14`) and no property timezone; pinning UTC keeps the server render
 * and the client hydration byte-identical (a runtime-default zone/locale can
 * differ between them). Viewer-/property-local rendering arrives with the
 * backend (M1).
 */
import type { WorkOrderType } from "@/lib/a2ui/catalog";
import type { UnitRate } from "@/lib/db/schema";

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------

const MS_PER_DAY = 86_400_000;

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})/;

/**
 * ICU emits a narrow no-break space (U+202F) before AM/PM and may emit a
 * no-break space (U+00A0) elsewhere; normalise both so markup and tests see a
 * plain ASCII space.
 */
const NON_BREAKING_SPACES = /[  ]/g;

function normalizeSpaces(value: string): string {
  return value.replace(NON_BREAKING_SPACES, " ");
}

/**
 * Leading `YYYY-MM-DD` of a date or date-time ISO string, parsed as UTC
 * midnight. Returns `null` for anything that does not start with a calendar
 * date, so callers can fall back to the raw string rather than "Invalid Date".
 */
function utcDate(isoDate: string): Date | null {
  const match = ISO_DATE_PATTERN.exec(isoDate);
  if (!match) return null;
  return new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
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

/** With timezone name — owner receipt timestamps ("2:32 PM UTC"). */
const timeWithZone = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  timeZoneName: "short",
});

/** Without timezone name — contractor due times ("3:00 PM"). */
const timeOfDay = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "UTC",
});

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

/** `110000` → `"$1,100.00"`, `8500` → `"$85.00"` (always shows cents). */
export function formatMoney(cents: number): string {
  return usd.format(cents / 100);
}

// ---------------------------------------------------------------------------
// Unit rates (typed rate collection — a unit may be per_night, per_month, both)
// ---------------------------------------------------------------------------

/** Rate type → the period suffix rendered after the money value. */
const RATE_TYPE_SUFFIX: Record<UnitRate["rateType"], string> = {
  per_night: "/night",
  per_month: "/month",
};

/** `{ amountCents: 8000, rateType: "per_night" }` → `"$80.00/night"`. */
export function formatRate({ amountCents, rateType }: UnitRate): string {
  return `${formatMoney(amountCents)}${RATE_TYPE_SUFFIX[rateType]}`;
}

/**
 * The rate to headline in a "from $X" summary: the per_night rate when the unit
 * offers one, otherwise the first listed rate. Returns `null` for an unrated
 * unit (0 rates is legal) so callers can omit the summary rather than crash.
 */
export function primaryRate(rates: readonly UnitRate[]): UnitRate | null {
  return (
    rates.find((rate) => rate.rateType === "per_night") ?? rates[0] ?? null
  );
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

/** `"2026-07-20"` → `"Jul 20"`. Falls back to the input when unparseable. */
export function formatShortDate(isoDate: string): string {
  const at = utcDate(isoDate);
  if (!at) return isoDate;
  return normalizeSpaces(monthDay.format(at));
}

/** `"2026-07-20", "2026-07-25"` → `"Jul 20 – Jul 25"` (no year). */
export function formatDateRange(checkIn: string, checkOut: string): string {
  return `${formatShortDate(checkIn)} – ${formatShortDate(checkOut)}`;
}

/**
 * `"2026-08-14", "2026-08-18"` → `"Aug 14 – 18, 2026"`; cross-month and
 * cross-year aware (owner "Your stays" index).
 */
export function formatDateRangeWithYear(
  checkIn: string,
  checkOut: string,
): string {
  const start = utcDate(checkIn);
  const end = utcDate(checkOut);
  if (!start || !end) return `${checkIn} – ${checkOut}`;
  if (start.getUTCFullYear() !== end.getUTCFullYear()) {
    return `${monthDayYear.format(start)} – ${monthDayYear.format(end)}`;
  }
  const endLabel =
    start.getUTCMonth() === end.getUTCMonth()
      ? dayOnly.format(end)
      : monthDay.format(end);
  return `${monthDay.format(start)} – ${endLabel}, ${end.getUTCFullYear()}`;
}

/** `2026, 8` → `"August 2026"`. */
export function formatMonthLabel(year: number, month: number): string {
  return monthYear.format(new Date(Date.UTC(year, month - 1, 1)));
}

/** `"2026-07-22T14:32:05Z"` → `"Jul 22 · 2:32 PM UTC"` (receipt timestamps). */
export function formatTimestamp(isoDateTime: string): string {
  const at = new Date(isoDateTime);
  return `${normalizeSpaces(monthDay.format(at))} · ${normalizeSpaces(
    timeWithZone.format(at),
  )}`;
}

/** `"2026-07-25T15:00:00Z"` → `"Jul 25 · 3:00 PM"` (contractor due time). */
export function formatDateTime(isoDateTime: string): string {
  const at = new Date(isoDateTime);
  return `${normalizeSpaces(monthDay.format(at))} · ${normalizeSpaces(
    timeOfDay.format(at),
  )}`;
}

/**
 * `"2026-08-02T15:00:00Z"` → `"3:00 PM"` — time only, no date. The owner TODAY
 * timeline (D3) is already scoped to one day, so each row leads with just its
 * clock time rather than repeating the date.
 */
export function formatTimeOfDay(isoDateTime: string): string {
  return normalizeSpaces(timeOfDay.format(new Date(isoDateTime)));
}

// ---------------------------------------------------------------------------
// Nights & counts
// ---------------------------------------------------------------------------

/** Nights between two catalog `isoDate`s (checkout day is not a night). */
export function countNights(checkIn: string, checkOut: string): number {
  const from = utcDate(checkIn);
  const to = utcDate(checkOut);
  if (!from || !to) return Number.NaN;
  return Math.round((to.getTime() - from.getTime()) / MS_PER_DAY);
}

/** Nights as a positive integer, or `null` when non-positive / unparseable. */
export function nightsBetween(
  checkIn: string,
  checkOut: string,
): number | null {
  const nights = countNights(checkIn, checkOut);
  return Number.isFinite(nights) && nights > 0 ? nights : null;
}

/** `"2026-07-20", "2026-07-25"` → `"5 nights"` (`"1 night"`); `null` if none. */
export function formatNights(checkIn: string, checkOut: string): string | null {
  const nights = nightsBetween(checkIn, checkOut);
  if (nights === null) return null;
  return `${nights} ${nights === 1 ? "night" : "nights"}`;
}

/** `2` → `"2 guests"` (`"1 guest"`). */
export function formatGuests(guests: number): string {
  return `${guests} ${guests === 1 ? "guest" : "guests"}`;
}

/** `3, 2` → `"3BR/2BA"` — bed/bath config fragment (guest card, property card). */
export function formatBedBath(bedrooms: number, bathrooms: number): string {
  return `${bedrooms}BR/${bathrooms}BA`;
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/**
 * `"Priya Raman"` → `"Priya R."` — full first name + last-name initial, the
 * calendar/timeline guest treatment (design-pass D4). Single-token names
 * ("Marisol") render whole; any middle tokens are ignored — the final token is
 * the surname whose initial is taken.
 */
export function abbreviateName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/);
  if (parts.length < 2) return parts[0] ?? "";
  const initial = parts[parts.length - 1].charAt(0).toUpperCase();
  return `${parts[0]} ${initial}.`;
}

// ---------------------------------------------------------------------------
// Work-order references
// ---------------------------------------------------------------------------

/**
 * `"wo-483"` → `"#483"` (guest spec §5.2 renders "Work Order #483", where the
 * surrounding label supplies "Work Order"). The `wo-` prefix is the seeded id
 * convention; ids without it render whole.
 */
export function formatWorkOrderRef(workOrderId: string): string {
  return `#${workOrderId.replace(/^wo[-_]?/i, "")}`;
}

/**
 * `"wo-482"` → `"WO #482"` (contractor spec §5.1 renders a self-contained WO
 * number). The catalog carries no separate display number, so the numeric tail
 * of the id is the reference; ids without one render verbatim.
 */
export function formatWorkOrderNumber(workOrderId: string): string {
  const numericTail = /(\d+)$/.exec(workOrderId);
  return numericTail ? `WO #${numericTail[1]}` : workOrderId;
}

/** Work-order type → guest-facing label (catalog `WORK_ORDER_TYPES`). */
export const WORK_ORDER_TYPE_LABELS: Record<WorkOrderType, string> = {
  cleaning: "Cleaning",
  maintenance: "Maintenance",
  other: "Request",
};

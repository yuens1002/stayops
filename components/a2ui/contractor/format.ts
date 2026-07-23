/**
 * Contractor-surface display formatting — Track F / D4.
 *
 * Every value is formatted in **UTC** on purpose: the catalog carries no
 * property timezone (contractor spec §10 only requires the due *time* to be
 * surfaced), and a fixed zone keeps server markup and client markup identical
 * so the checklist's `"use client"` island never hydrates against a different
 * string. Property-local rendering arrives with the backend (M1).
 *
 * Scope note: this lives beside the contractor components deliberately — the
 * guest (D3) and owner (D5) waves own their own display strings. If a second
 * surface needs the same helpers, lift this module to `lib/format.ts` rather
 * than copying it.
 */

const usdFormatter = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

const dayMonthFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

const timeOfDayFormatter = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "UTC",
});

/**
 * ICU emits a narrow no-break space (U+202F) before AM/PM and may emit a
 * no-break space (U+00A0) elsewhere; normalise both so markup and tests see a
 * plain ASCII space.
 */
const NON_BREAKING_SPACES = /[\u202f\u00a0]/g;

function normalizeSpaces(value: string): string {
  return value.replace(NON_BREAKING_SPACES, " ");
}

/** `8500` → `"$85.00"` (`work_orders.rate_cents`). */
export function formatCents(cents: number): string {
  return usdFormatter.format(cents / 100);
}

/** `"2026-07-24"` → `"Jul 24"`. */
export function formatDate(isoDate: string): string {
  return normalizeSpaces(dayMonthFormatter.format(new Date(isoDate)));
}

/** `"2026-07-25T15:00:00Z"` → `"Jul 25 · 3:00 PM"` (contractor spec §10). */
export function formatDateTime(isoDateTime: string): string {
  const at = new Date(isoDateTime);
  const day = normalizeSpaces(dayMonthFormatter.format(at));
  const time = normalizeSpaces(timeOfDayFormatter.format(at));
  return `${day} · ${time}`;
}

/**
 * `"wo-482"` → `"WO #482"` (contractor spec §5.1 renders a WO number). The
 * catalog carries no separate display number, so the numeric tail of the id is
 * the reference; ids without one render verbatim.
 */
export function formatWorkOrderRef(workOrderId: string): string {
  const numericTail = /(\d+)$/.exec(workOrderId);
  return numericTail ? `WO #${numericTail[1]}` : workOrderId;
}

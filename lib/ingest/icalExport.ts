/**
 * iCal EXPORT feed builder — Track B / D7 (AC-FN-7).
 *
 * Each unit publishes a tokenized iCal URL (`GET /api/ical/{token}.ics`,
 * capability URL rotatable via `units.ical_export_token`) that booking
 * platforms subscribe to for cross-blocking. The feed serves a VEVENT for
 * every date-consuming row on the unit — manual bookings/leases, owner
 * date-blocks (`kind=block`), and platform-synced bookings — so listing the
 * same unit on more than one platform never double-books it.
 *
 * Scope (docs/PLAN.md "Booking ingestion" → Export): only `status=confirmed`
 * rows are exported. Cancelled (and completed/past) rows never block a date,
 * so they are excluded — this is the "cancelled excluded" half of AC-FN-7.
 *
 * Output conforms to RFC 5545: CRLF line endings, `\` `;` `,` and newline
 * escaping in TEXT values, and 75-octet line folding. The feed round-trips
 * through node-ical (the D11 export test parses our output back).
 *
 * This module is pure text generation over rows plus one thin DB-backed
 * resolver ({@link getUnitExportFeed}); the route handler owns HTTP.
 */
import { and, asc, eq } from "drizzle-orm";

import { getUnitByIcalExportToken } from "@/lib/services/propertyService";
import { db } from "@/lib/db";
import { bookings } from "@/lib/db/schema";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** PRODID advertised to subscribing platforms. */
const ICAL_PRODID = "-//StayOps//Unit Export Feed//EN";
/** RFC 5545 line-fold limit, in octets (content lines wrap past this). */
const FOLD_OCTETS = 75;
/** Only confirmed rows consume dates on the export feed. */
const EXPORTED_STATUS = "confirmed" satisfies (typeof bookings.$inferSelect)["status"];

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type BookingRow = typeof bookings.$inferSelect;

/** The subset of a booking row the feed serializes. */
export type IcalExportBooking = Pick<
  BookingRow,
  "id" | "kind" | "checkIn" | "checkOut" | "guestName" | "status"
>;

/** The subset of a unit the feed header needs. */
export type IcalExportUnit = {
  id: string;
  label: string;
};

export type BuildIcalFeedOptions = {
  /** DTSTAMP stamp (injectable for deterministic tests); defaults to now. */
  now?: Date;
};

// ---------------------------------------------------------------------------
// RFC 5545 text helpers
// ---------------------------------------------------------------------------

/** Escapes a TEXT value per RFC 5545 §3.3.11 (order matters: `\` first). */
function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\n|\r/g, "\\n");
}

/**
 * Folds a single content line to <= {@link FOLD_OCTETS} octets, continuation
 * lines prefixed with a single space (RFC 5545 §3.1). Counts UTF-8 bytes so
 * multibyte guest names fold correctly.
 */
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(line);
  if (bytes.length <= FOLD_OCTETS) return line;

  const out: string[] = [];
  let current = "";
  let currentBytes = 0;
  let firstChunk = true;
  // A continuation line's leading space consumes one octet of its budget.
  for (const char of line) {
    const charBytes = encoder.encode(char).length;
    const budget = firstChunk ? FOLD_OCTETS : FOLD_OCTETS - 1;
    if (currentBytes + charBytes > budget) {
      out.push(current);
      current = char;
      currentBytes = charBytes;
      firstChunk = false;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }
  out.push(current);
  return out.map((chunk, i) => (i === 0 ? chunk : ` ${chunk}`)).join("\r\n");
}

/** UTC calendar date as a DATE value (`YYYYMMDD`). */
function toIcalDate(date: Date): string {
  const y = date.getUTCFullYear().toString().padStart(4, "0");
  const m = (date.getUTCMonth() + 1).toString().padStart(2, "0");
  const d = date.getUTCDate().toString().padStart(2, "0");
  return `${y}${m}${d}`;
}

/** UTC timestamp as a DATE-TIME value in Z form (`YYYYMMDDTHHMMSSZ`). */
function toIcalDateTimeUtc(date: Date): string {
  const hh = date.getUTCHours().toString().padStart(2, "0");
  const mm = date.getUTCMinutes().toString().padStart(2, "0");
  const ss = date.getUTCSeconds().toString().padStart(2, "0");
  return `${toIcalDate(date)}T${hh}${mm}${ss}Z`;
}

/** Human summary per row kind — a neutral "busy" label for subscribers. */
function summaryFor(booking: IcalExportBooking): string {
  switch (booking.kind) {
    case "lease":
      return "Lease — not available";
    case "block":
      return "Blocked — not available";
    case "booking":
    default:
      return booking.guestName
        ? `Reserved — ${booking.guestName}`
        : "Reserved — not available";
  }
}

// ---------------------------------------------------------------------------
// Feed builder (pure)
// ---------------------------------------------------------------------------

/**
 * Serializes a unit's confirmed date-consuming rows into a valid iCal feed.
 * All-day DATE values are emitted from the UTC calendar date of the stored
 * timestamps; DTEND is the exclusive checkout day (hospitality convention:
 * checkout day is not an occupied night). Non-confirmed rows passed in are
 * defensively skipped so the "cancelled excluded" invariant holds even if the
 * caller over-selects.
 */
export function buildUnitIcalFeed(
  unit: IcalExportUnit,
  rows: IcalExportBooking[],
  options: BuildIcalFeedOptions = {},
): string {
  const dtstamp = toIcalDateTimeUtc(options.now ?? new Date());
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${ICAL_PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeText(`StayOps — ${unit.label}`)}`,
  ];

  for (const row of rows) {
    if (row.status !== EXPORTED_STATUS) continue;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${row.id}@stayops`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART;VALUE=DATE:${toIcalDate(row.checkIn)}`,
      `DTEND;VALUE=DATE:${toIcalDate(row.checkOut)}`,
      `SUMMARY:${escapeText(summaryFor(row))}`,
      "STATUS:CONFIRMED",
      "TRANSP:OPAQUE",
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR");
  // Fold each line, then join with CRLF and terminate with a trailing CRLF.
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

// ---------------------------------------------------------------------------
// DB-backed resolver (route handler consumes)
// ---------------------------------------------------------------------------

/**
 * Resolves an export token to its unit's iCal feed. Returns null for an
 * unknown — including rotated-away — token (the route maps null to 404,
 * satisfying the "rotated token → 404" half of AC-FN-7). Only confirmed rows
 * are selected.
 */
export async function getUnitExportFeed(
  token: string,
  options: BuildIcalFeedOptions = {},
): Promise<string | null> {
  const unit = await getUnitByIcalExportToken(token);
  if (!unit) return null;

  const rows = await db
    .select({
      id: bookings.id,
      kind: bookings.kind,
      checkIn: bookings.checkIn,
      checkOut: bookings.checkOut,
      guestName: bookings.guestName,
      status: bookings.status,
    })
    .from(bookings)
    .where(
      and(eq(bookings.unitId, unit.id), eq(bookings.status, EXPORTED_STATUS)),
    )
    .orderBy(asc(bookings.checkIn));

  return buildUnitIcalFeed({ id: unit.id, label: unit.label }, rows, options);
}

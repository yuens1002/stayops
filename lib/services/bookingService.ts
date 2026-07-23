/**
 * Booking service — Track B / D2 (AC-FN-2).
 *
 * Manual create (kind booking|lease|block, always `source=manual`), annotate
 * (guest contact + payout), cancel-manual, and calendar range queries.
 *
 * AUTHORITY RULE (docs/PLAN.md "Booking ingestion" → "Mutation authority"):
 * platform-synced rows (`source != manual`) are read-only mirrors — their
 * dates/status are owned by the platform feed and any in-app mutation attempt
 * throws `BookingAuthorityError`. The ONE exception is annotation fields
 * (guest contact, payout `amount_cents`), which stay writable on synced rows
 * because iCal feeds carry no contact info (email enrichment or the owner
 * fills them in).
 *
 * Caller scoping: manual create / update / cancel are owner-surface
 * operations — the owner agent toolset (D8) is the only surface that exposes
 * them (guests and contractors never mutate the calendar). The calendar sync
 * engine (D6) writes synced rows through its own ingest path, not this
 * service.
 */
import { and, eq, gt, lt, ne } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { bookings } from "@/lib/db/schema";

export type BookingRow = typeof bookings.$inferSelect;

/** The manual-authority sentinel — the only `source` this service may mutate. */
const MANUAL_SOURCE = "manual" satisfies BookingRow["source"];

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Thrown when dates/status of a platform-synced row are mutated in-app. */
export class BookingAuthorityError extends Error {
  constructor(bookingId: string, source: string) {
    super(
      `booking ${bookingId} is a platform-synced mirror (source=${source}) — ` +
        "dates/status are owned by the platform feed and immutable in-app; " +
        "only annotation fields (guest contact, payout) are writable",
    );
    this.name = "BookingAuthorityError";
  }
}

export class BookingNotFoundError extends Error {
  constructor(bookingId: string) {
    super(`booking ${bookingId} not found`);
    this.name = "BookingNotFoundError";
  }
}

/** Thrown on service-level rule violations that need the persisted row. */
export class BookingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BookingValidationError";
  }
}

// ---------------------------------------------------------------------------
// Input schemas (Zod at the boundary; types derive from the schemas)
// ---------------------------------------------------------------------------

const bookingDatesShape = {
  unitId: z.uuid(),
  checkIn: z.coerce.date(),
  checkOut: z.coerce.date(),
};

// Guest contact — nullable on the row (iCal feeds carry none); FORBIDDEN on
// kind=block (owner date-blocks have no guest, per lib/db/schema/bookings.ts).
const guestContactShape = {
  guestName: z.string().trim().min(1).optional(),
  guestEmail: z.email().optional(),
  guestPhone: z.string().trim().min(1).optional(),
};

const guestPartyShape = {
  partySize: z.int().positive().optional(),
  pets: z.boolean().optional(),
};

/** Payout bookkeeping only — platforms collect the money (docs/PLAN.md). */
const amountCentsSchema = z.int().nonnegative();

function requireCheckOutAfterCheckIn(
  value: { checkIn: Date; checkOut: Date },
  ctx: z.RefinementCtx,
): void {
  if (value.checkOut.getTime() <= value.checkIn.getTime()) {
    ctx.addIssue({
      code: "custom",
      path: ["checkOut"],
      message: "checkOut must be after checkIn",
    });
  }
}

// Discriminated on `kind`; strict objects so a forbidden field (e.g. guest
// contact on a block, monthly_rent_cents on a short-term booking) is rejected
// rather than silently dropped.
export const manualBookingCreateSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("booking"),
      ...bookingDatesShape,
      ...guestContactShape,
      ...guestPartyShape,
      amountCents: amountCentsSchema.optional(),
    }),
    z.strictObject({
      kind: z.literal("lease"),
      ...bookingDatesShape,
      ...guestContactShape,
      ...guestPartyShape,
      // kind=lease REQUIRES monthly rent (the Furnished Finder / direct
      // mid-term arrangement — docs/PLAN.md "Manual booking/lease creation").
      monthlyRentCents: z.int().positive(),
      amountCents: amountCentsSchema.optional(),
    }),
    z.strictObject({
      kind: z.literal("block"),
      ...bookingDatesShape,
      // No guest fields, no money fields — a block is an owner date-hold
      // (personal use, maintenance window) exported via the unit's iCal feed.
    }),
  ])
  .superRefine(requireCheckOutAfterCheckIn);

export type ManualBookingCreateInput = z.input<
  typeof manualBookingCreateSchema
>;

export const manualBookingDatesSchema = z
  .strictObject({
    checkIn: z.coerce.date(),
    checkOut: z.coerce.date(),
  })
  .superRefine(requireCheckOutAfterCheckIn);

export type ManualBookingDatesInput = z.input<typeof manualBookingDatesSchema>;

// Annotation fields — the ONLY writable columns on synced rows.
export const bookingAnnotationSchema = z
  .strictObject({
    ...guestContactShape,
    amountCents: amountCentsSchema.optional(),
  })
  .refine(
    (value) => Object.values(value).some((field) => field !== undefined),
    { message: "annotation requires at least one field" },
  );

export type BookingAnnotationInput = z.input<typeof bookingAnnotationSchema>;

export const bookingRangeQuerySchema = z
  .strictObject({
    from: z.coerce.date(),
    to: z.coerce.date(),
    unitId: z.uuid().optional(),
    includeCancelled: z.boolean().default(false),
  })
  .refine((value) => value.to.getTime() > value.from.getTime(), {
    path: ["to"],
    message: "to must be after from",
  });

export type BookingRangeQueryInput = z.input<typeof bookingRangeQuerySchema>;

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

async function getBookingOrThrow(bookingId: string): Promise<BookingRow> {
  const [row] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .limit(1);
  if (!row) throw new BookingNotFoundError(bookingId);
  return row;
}

/** Loads the row and enforces the manual-source authority rule. */
async function requireManualBooking(bookingId: string): Promise<BookingRow> {
  const row = await getBookingOrThrow(bookingId);
  if (row.source !== MANUAL_SOURCE) {
    throw new BookingAuthorityError(bookingId, row.source);
  }
  return row;
}

/**
 * Runs a dates/status update guarded by `source=manual` in the WHERE clause —
 * defense in depth against a sync-engine write racing the pre-read.
 */
async function updateManualBookingRow(
  bookingId: string,
  patch: Partial<typeof bookings.$inferInsert>,
): Promise<BookingRow> {
  await requireManualBooking(bookingId);
  const [updated] = await db
    .update(bookings)
    .set(patch)
    .where(
      and(eq(bookings.id, bookingId), eq(bookings.source, MANUAL_SOURCE)),
    )
    .returning();
  if (!updated) throw new BookingAuthorityError(bookingId, "unknown");
  return updated;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Fetch a single booking by id, or `null` when none matches. */
export async function getBooking(bookingId: string): Promise<BookingRow | null> {
  const [row] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .limit(1);
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Manual create (owner-only surface; source is always `manual`)
// ---------------------------------------------------------------------------

export async function createManualBooking(
  input: ManualBookingCreateInput,
): Promise<BookingRow> {
  const parsed = manualBookingCreateSchema.parse(input);
  const [created] = await db
    .insert(bookings)
    .values({ ...parsed, source: MANUAL_SOURCE })
    .returning();
  return created;
}

// ---------------------------------------------------------------------------
// Manual mutations (dates/status) — throw on synced rows
// ---------------------------------------------------------------------------

/** Reschedules a manual row. Synced rows throw `BookingAuthorityError`. */
export async function updateManualBookingDates(
  bookingId: string,
  input: ManualBookingDatesInput,
): Promise<BookingRow> {
  const parsed = manualBookingDatesSchema.parse(input);
  return updateManualBookingRow(bookingId, parsed);
}

/**
 * Cancels a manual row (idempotent on an already-cancelled row). Synced rows
 * throw `BookingAuthorityError` — platform cancellations arrive via the sync
 * engine, never in-app.
 */
export async function cancelManualBooking(
  bookingId: string,
): Promise<BookingRow> {
  return updateManualBookingRow(bookingId, { status: "cancelled" });
}

// ---------------------------------------------------------------------------
// Annotation — writable on ANY source (the authority-rule exception)
// ---------------------------------------------------------------------------

/**
 * Attaches guest contact and/or records the payout. Works on synced rows too
 * (email enrichment or the owner fills in what iCal feeds omit) — but never
 * on `kind=block`, which has no guest.
 */
export async function annotateBooking(
  bookingId: string,
  input: BookingAnnotationInput,
): Promise<BookingRow> {
  const parsed = bookingAnnotationSchema.parse(input);
  const row = await getBookingOrThrow(bookingId);
  const { amountCents, ...guestContact } = parsed;
  if (
    row.kind === "block" &&
    Object.values(guestContact).some((field) => field !== undefined)
  ) {
    throw new BookingValidationError(
      `booking ${bookingId} is a kind=block date-hold — blocks have no guest, ` +
        "guest contact annotation is not allowed",
    );
  }
  if (row.kind === "block" && amountCents !== undefined) {
    throw new BookingValidationError(
      `booking ${bookingId} is a kind=block date-hold — blocks carry no ` +
        "payout, amountCents annotation is not allowed",
    );
  }
  const [updated] = await db
    .update(bookings)
    .set(parsed)
    .where(eq(bookings.id, bookingId))
    .returning();
  if (!updated) throw new BookingNotFoundError(bookingId);
  return updated;
}

// ---------------------------------------------------------------------------
// Calendar range queries
// ---------------------------------------------------------------------------

/**
 * Rows overlapping [from, to) — half-open interval matching the hospitality
 * convention that checkout day is not an occupied night. Cancelled rows are
 * excluded unless `includeCancelled`; optionally scoped to one unit. Ordered
 * by check-in for calendar rendering.
 */
export async function listBookingsInRange(
  input: BookingRangeQueryInput,
): Promise<BookingRow[]> {
  const parsed = bookingRangeQuerySchema.parse(input);
  return db
    .select()
    .from(bookings)
    .where(
      and(
        lt(bookings.checkIn, parsed.to),
        gt(bookings.checkOut, parsed.from),
        parsed.unitId ? eq(bookings.unitId, parsed.unitId) : undefined,
        parsed.includeCancelled
          ? undefined
          : ne(bookings.status, "cancelled"),
      ),
    )
    .orderBy(bookings.checkIn);
}

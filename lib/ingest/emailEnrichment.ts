/**
 * Airbnb email enrichment — Track B / D7 (AC-FN-8).
 *
 * iCal feeds carry dates but no guest identity or payout, so the ingestion
 * cron also parses Airbnb booking-confirmation / cancellation emails (Gmail
 * API, owner's account) and reconciles them with synced bookings. This module
 * is the PARSER + RECONCILER: it takes already-fetched email content as input.
 * Live Gmail wiring (OAuth, history cursor, label fencing) is M1's job — the
 * cron will hand each message to {@link enrichFromAirbnbEmail}.
 *
 * Behavior (docs/PLAN.md "Booking ingestion" → "Airbnb email enrichment"):
 *   - Confirmation matched via confirmation code / dates(+unit) → attach guest
 *     name/contact + payout as booking annotations (via bookingService, the
 *     one authority-rule exception that stays writable on synced rows).
 *   - Cancellation matched → FLAG the booking for owner review. Booking STATUS
 *     is NOT flipped here: the iCal feed owns the booking lifecycle (platform
 *     authority), and synced rows are immutable in-app. The email is an early
 *     owner-facing signal, recorded as a ledger flag.
 *   - Idempotent on the Gmail message id: the same message processed twice
 *     produces exactly one effect. The ledger is `messages.external_ref` (the
 *     frozen schema's Gmail-message-id unique index) — a pre-check short-
 *     circuits duplicates and the unique constraint backstops races.
 *   - Unmatched (or unparseable) emails land in an owner-inbox REVIEW BUCKET
 *     (a dedicated `kind=direct` conversation), never silently dropped.
 *
 * Best-effort by nature (Airbnb can change formats); the parser is tolerant
 * and conservative — it prefers leaving a field null over guessing wrong, and
 * an unrecognized email lands in the review bucket rather than corrupting a
 * booking.
 */
import { and, desc, eq, gte, lt, ne } from "drizzle-orm";
import { z } from "zod";

import {
  BookingValidationError,
  annotateBooking,
  type BookingAnnotationInput,
} from "@/lib/services/bookingService";
import { sendDirectMessage } from "@/lib/services/messageService";
import { db } from "@/lib/db";
import { bookings, conversations, messages, units } from "@/lib/db/schema";
import type { CommSyncSource } from "@/lib/db/schema";

// ---------------------------------------------------------------------------
// Constants — the review-bucket thread + ledger identity
// ---------------------------------------------------------------------------

/** comm_sync_state source key this parser belongs to (audit provenance). */
export const ENRICHMENT_SOURCE = "airbnb_email" satisfies CommSyncSource;

/**
 * The review bucket is a single dedicated `kind=direct` thread in the owner's
 * Messages inbox. subject_type=owner (the owner is who actions it); subject_ref
 * is a fixed sentinel rather than a Clerk user id — documented deviation, the
 * frozen schema has no dedicated enrichment-ledger table so the messages table
 * (whose external_ref is the Gmail-message-id idempotency key by design)
 * doubles as the ledger.
 */
const BUCKET_SUBJECT_TYPE = "owner" as const;
const BUCKET_SUBJECT_REF = "system:airbnb-email-enrichment";
const LEDGER_ROLE = "system";

/**
 * Identity of the enrichment ledger/review-bucket thread, exported so readers
 * (the D5 activity feed) locate it without re-hardcoding the sentinel strings.
 */
export const ENRICHMENT_BUCKET = {
  subjectType: BUCKET_SUBJECT_TYPE,
  subjectRef: BUCKET_SUBJECT_REF,
  role: LEDGER_ROLE,
} as const;

// ---------------------------------------------------------------------------
// Input + result types
// ---------------------------------------------------------------------------

/** An already-fetched Gmail message handed in by the cron (M1 wiring). */
export interface InboundEmail {
  /** Gmail message id — the idempotency key. */
  gmailMessageId: string;
  subject: string;
  /** Plain-text body (the cron flattens multipart before calling). */
  text: string;
  from?: string;
  receivedAt?: Date;
}

export type AirbnbEmailType = "confirmation" | "cancellation";

/** Fields the parser extracts from an Airbnb email (all best-effort). */
export interface ParsedAirbnbEmail {
  type: AirbnbEmailType;
  confirmationCode?: string;
  guestName?: string;
  guestEmail?: string;
  checkIn?: Date;
  checkOut?: Date;
  payoutCents?: number;
  unitHint?: string;
}

export type EnrichmentOutcome =
  | { status: "matched"; type: "confirmation"; bookingId: string; annotated: boolean }
  | { status: "cancellation_flagged"; bookingId: string }
  | { status: "unmatched"; type: AirbnbEmailType; reason: "no_match" | "ambiguous_match" | "matched_block" }
  | { status: "unparsed" }
  | { status: "duplicate" };

export interface ReviewBucketEntry {
  messageId: string;
  gmailMessageId: string;
  subject: string;
  outcome: "unmatched" | "unparsed";
  reason?: string;
  createdAt: Date;
}

// ---------------------------------------------------------------------------
// Parser (pure, best-effort regex extraction)
// ---------------------------------------------------------------------------

const CONFIRMATION_CODE_PATTERNS = [
  /confirmation code[:\s]*\s*([A-Z0-9]{6,12})/i,
  /reservation\/details\/([A-Z0-9]{6,12})/i,
  /\b(HM[A-Z0-9]{6,10})\b/,
];

/** Parses a loose date string ("Aug 1, 2026", "2026-08-01") to UTC midnight. */
function parseLooseDate(raw: string): Date | undefined {
  const cleaned = raw.replace(/(\d+)(st|nd|rd|th)/gi, "$1").trim();
  const ms = Date.parse(cleaned);
  if (Number.isNaN(ms)) return undefined;
  const d = new Date(ms);
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

const DATE_TOKEN =
  "([A-Z][a-z]{2,8}\\.?\\s+\\d{1,2},?\\s+\\d{4}|\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\/\\d{1,2}\\/\\d{4})";

function extractDate(text: string, label: "in" | "out"): Date | undefined {
  const re = new RegExp(`check[\\s-]*${label}[^\\n]*?${DATE_TOKEN}`, "i");
  const m = text.match(re);
  return m ? parseLooseDate(m[1]) : undefined;
}

function extractPayoutCents(text: string): number | undefined {
  const m = text.match(
    /(?:you earn|your payout|total payout|you'll be paid|payout)[^$\d]*\$?\s*([\d,]+(?:\.\d{2})?)/i,
  );
  if (!m) return undefined;
  const amount = Number.parseFloat(m[1].replace(/,/g, ""));
  if (Number.isNaN(amount)) return undefined;
  return Math.round(amount * 100);
}

function extractGuestName(subject: string, text: string): string | undefined {
  const patterns = [
    /reservation confirmed[\s\-—:]+([A-Za-z][A-Za-z.'\- ]+?)\s+arrives/i,
    /booking confirmed[\s\-—:]+([A-Za-z][A-Za-z.'\- ]+?)(?:\s+arrives|$)/i,
    /\bguest\b[:\s]+([A-Z][A-Za-z.'\-]+(?:\s+[A-Z][A-Za-z.'\-]+){0,2})/,
  ];
  for (const re of patterns) {
    const m = subject.match(re) ?? text.match(re);
    if (m?.[1]) {
      const name = m[1].trim();
      if (name.length >= 2 && name.length <= 80) return name;
    }
  }
  return undefined;
}

/** Airbnb relays guest email as `<token>@guest.airbnb.com`. */
function extractGuestEmail(text: string): string | undefined {
  const all = text.match(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g);
  return all?.find((addr) => /@guest\.airbnb\.com$/i.test(addr));
}

function extractUnitHint(subject: string, text: string): string | undefined {
  const m =
    text.match(/reservation (?:at|for)\s+(.+?)(?:\r?\n|\.|$)/i) ??
    subject.match(/\bat\s+([^,\n]{2,60})$/i);
  const hint = m?.[1]?.trim();
  return hint && hint.length >= 2 && hint.length <= 60 ? hint : undefined;
}

function isCancellation(subject: string, text: string): boolean {
  return (
    /\bcancel(?:l?ed|lation)?\b/i.test(subject) ||
    /(?:reservation|booking)[^.\n]{0,40}\bcancel/i.test(text) ||
    /\bhas been cancell?ed\b/i.test(text)
  );
}

function looksLikeConfirmation(
  text: string,
  hasCode: boolean,
  hasDates: boolean,
): boolean {
  if (hasCode) return true;
  if (
    /reservation confirmed|booking confirmed|reservation is confirmed|you've got a reservation|new booking|reservation for/i.test(
      text,
    )
  ) {
    return true;
  }
  return hasDates;
}

/**
 * Classifies + extracts an Airbnb email. Returns null when the content is not
 * recognizably an Airbnb confirmation/cancellation (the caller routes null to
 * the review bucket rather than dropping it).
 */
export function parseAirbnbEmail(email: InboundEmail): ParsedAirbnbEmail | null {
  const { subject, text } = email;

  let confirmationCode: string | undefined;
  for (const re of CONFIRMATION_CODE_PATTERNS) {
    const m = text.match(re) ?? subject.match(re);
    if (m?.[1]) {
      confirmationCode = m[1].toUpperCase();
      break;
    }
  }

  const checkIn = extractDate(text, "in");
  const checkOut = extractDate(text, "out");
  const hasDates = Boolean(checkIn && checkOut);

  if (isCancellation(subject, text)) {
    return {
      type: "cancellation",
      confirmationCode,
      checkIn,
      checkOut,
      unitHint: extractUnitHint(subject, text),
    };
  }

  if (!looksLikeConfirmation(text, Boolean(confirmationCode), hasDates)) {
    return null;
  }

  return {
    type: "confirmation",
    confirmationCode,
    guestName: extractGuestName(subject, text),
    guestEmail: extractGuestEmail(text),
    checkIn,
    checkOut,
    payoutCents: extractPayoutCents(text),
    unitHint: extractUnitHint(subject, text),
  };
}

// ---------------------------------------------------------------------------
// Booking matching
// ---------------------------------------------------------------------------

/** One UTC day forward, for a half-open [dayStart, nextDay) date-equality band. */
function nextUtcDay(date: Date): Date {
  return new Date(date.getTime() + 24 * 60 * 60 * 1000);
}

async function resolveUnitIdFromHint(hint?: string): Promise<string | undefined> {
  if (!hint) return undefined;
  const rows = await db
    .select({ id: units.id })
    .from(units)
    .where(eq(units.label, hint));
  // Only narrow when the hint resolves unambiguously; otherwise match on dates.
  return rows.length === 1 ? rows[0].id : undefined;
}

type MatchResult =
  | { kind: "one"; bookingId: string }
  | { kind: "none" }
  | { kind: "ambiguous" };

/**
 * Matches an email to a booking by confirmation code first (when a booking
 * already carries one), then by exact check-in AND check-out UTC day, narrowed
 * by unit when the listing-name hint resolves to a single unit. Zero matches →
 * none; more than one → ambiguous (never guess — send to review).
 */
async function matchBooking(parsed: ParsedAirbnbEmail): Promise<MatchResult> {
  if (parsed.confirmationCode) {
    const byCode = await db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.confirmationCode, parsed.confirmationCode),
          ne(bookings.status, "cancelled"),
        ),
      );
    if (byCode.length === 1) return { kind: "one", bookingId: byCode[0].id };
    if (byCode.length > 1) return { kind: "ambiguous" };
  }

  if (!parsed.checkIn || !parsed.checkOut) return { kind: "none" };

  const unitId = await resolveUnitIdFromHint(parsed.unitHint);
  const byDates = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(
        gte(bookings.checkIn, parsed.checkIn),
        lt(bookings.checkIn, nextUtcDay(parsed.checkIn)),
        gte(bookings.checkOut, parsed.checkOut),
        lt(bookings.checkOut, nextUtcDay(parsed.checkOut)),
        ne(bookings.status, "cancelled"),
        unitId ? eq(bookings.unitId, unitId) : undefined,
      ),
    );
  if (byDates.length === 1) return { kind: "one", bookingId: byDates[0].id };
  if (byDates.length > 1) return { kind: "ambiguous" };
  return { kind: "none" };
}

// ---------------------------------------------------------------------------
// Ledger (idempotency + review bucket) via the messages table
// ---------------------------------------------------------------------------

type LedgerFields = {
  outcome: "matched" | "cancellation_flagged" | "unmatched" | "unparsed";
  emailType?: AirbnbEmailType;
  bookingId?: string;
  annotated?: boolean;
  reason?: string;
  confirmationCode?: string;
  guestName?: string;
  checkIn?: Date;
  checkOut?: Date;
  payoutCents?: number;
};

/** Drops undefined keys and serializes Dates so the record is valid JSON. */
function toLedgerContent(
  email: InboundEmail,
  fields: LedgerFields,
): Record<string, string | number | boolean> {
  const record: Record<string, string | number | boolean> = {
    source: ENRICHMENT_SOURCE,
    gmailMessageId: email.gmailMessageId,
    subject: email.subject,
  };
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    record[key] = value instanceof Date ? value.toISOString() : value;
  }
  return record;
}

/**
 * Writes exactly one ledger row per Gmail message id (external_ref unique,
 * onConflictDoNothing inside sendDirectMessage), landing the entry in the
 * owner-inbox review-bucket thread.
 */
async function recordLedger(
  email: InboundEmail,
  fields: LedgerFields,
): Promise<void> {
  await sendDirectMessage({
    subjectType: BUCKET_SUBJECT_TYPE,
    subjectRef: BUCKET_SUBJECT_REF,
    role: LEDGER_ROLE,
    channel: "app",
    externalRef: email.gmailMessageId,
    content: toLedgerContent(email, fields),
  });
}

async function alreadyProcessed(gmailMessageId: string): Promise<boolean> {
  const existing = await db.query.messages.findFirst({
    where: eq(messages.externalRef, gmailMessageId),
  });
  return existing !== undefined;
}

function buildAnnotation(
  parsed: ParsedAirbnbEmail,
): BookingAnnotationInput | null {
  const annotation: BookingAnnotationInput = {};
  if (parsed.guestName) annotation.guestName = parsed.guestName;
  if (parsed.guestEmail) annotation.guestEmail = parsed.guestEmail;
  if (parsed.payoutCents !== undefined) annotation.amountCents = parsed.payoutCents;
  return Object.keys(annotation).length > 0 ? annotation : null;
}

// ---------------------------------------------------------------------------
// Orchestrator
// ---------------------------------------------------------------------------

/**
 * Processes one Airbnb email end-to-end: dedupe → parse → match → effect →
 * ledger. The effect (booking annotation) is applied BEFORE the ledger write
 * and is itself idempotent, so a crash between the two is safe to retry; the
 * pre-check + unique external_ref guarantee exactly one observable effect.
 */
export async function enrichFromAirbnbEmail(
  email: InboundEmail,
): Promise<EnrichmentOutcome> {
  const gmailMessageId = z.string().min(1).parse(email.gmailMessageId);

  if (await alreadyProcessed(gmailMessageId)) {
    return { status: "duplicate" };
  }

  const parsed = parseAirbnbEmail(email);
  if (!parsed) {
    await recordLedger(email, { outcome: "unparsed" });
    return { status: "unparsed" };
  }

  const match = await matchBooking(parsed);
  if (match.kind !== "one") {
    const reason = match.kind === "ambiguous" ? "ambiguous_match" : "no_match";
    await recordLedger(email, {
      outcome: "unmatched",
      emailType: parsed.type,
      reason,
      confirmationCode: parsed.confirmationCode,
      checkIn: parsed.checkIn,
      checkOut: parsed.checkOut,
    });
    return { status: "unmatched", type: parsed.type, reason };
  }

  const { bookingId } = match;

  if (parsed.type === "cancellation") {
    await recordLedger(email, {
      outcome: "cancellation_flagged",
      emailType: "cancellation",
      bookingId,
      confirmationCode: parsed.confirmationCode,
    });
    return { status: "cancellation_flagged", bookingId };
  }

  // Confirmation → attach guest contact + payout (idempotent annotation).
  const annotation = buildAnnotation(parsed);
  let annotated = false;
  if (annotation) {
    try {
      await annotateBooking(bookingId, annotation);
      annotated = true;
    } catch (error) {
      if (error instanceof BookingValidationError) {
        // Matched a kind=block (no guest) — don't corrupt it; send to review.
        await recordLedger(email, {
          outcome: "unmatched",
          emailType: "confirmation",
          reason: "matched_block",
          bookingId,
        });
        return { status: "unmatched", type: "confirmation", reason: "matched_block" };
      }
      throw error;
    }
  }

  await recordLedger(email, {
    outcome: "matched",
    emailType: "confirmation",
    bookingId,
    annotated,
    confirmationCode: parsed.confirmationCode,
    guestName: parsed.guestName,
    checkIn: parsed.checkIn,
    checkOut: parsed.checkOut,
    payoutCents: parsed.payoutCents,
  });
  return { status: "matched", type: "confirmation", bookingId, annotated };
}

// ---------------------------------------------------------------------------
// Review bucket query (owner surface)
// ---------------------------------------------------------------------------

/**
 * The owner-inbox review bucket: emails that could not be matched (or parsed).
 * Newest first. Empty when nothing has landed there yet.
 */
export async function listEnrichmentReviewBucket(): Promise<ReviewBucketEntry[]> {
  const bucket = await db.query.conversations.findFirst({
    where: and(
      eq(conversations.kind, "direct"),
      eq(conversations.subjectType, BUCKET_SUBJECT_TYPE),
      eq(conversations.subjectRef, BUCKET_SUBJECT_REF),
    ),
  });
  if (!bucket) return [];

  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, bucket.id))
    .orderBy(desc(messages.createdAt));

  const entries: ReviewBucketEntry[] = [];
  for (const row of rows) {
    const content = row.content as Record<string, unknown> | null;
    const outcome = content?.outcome;
    if (outcome !== "unmatched" && outcome !== "unparsed") continue;
    entries.push({
      messageId: row.id,
      gmailMessageId: row.externalRef ?? "",
      subject: typeof content?.subject === "string" ? content.subject : "",
      outcome,
      reason: typeof content?.reason === "string" ? content.reason : undefined,
      createdAt: row.createdAt,
    });
  }
  return entries;
}

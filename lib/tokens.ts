import { createHash, randomBytes } from "node:crypto";

import { and, desc, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  bookings,
  contactTokens,
  contacts,
  guestSessions,
  routineSeries,
  workOrders,
} from "@/lib/db/schema";

// Track B / D5 (docs/features/track-b/plan.md, AC-FN-5; docs/PLAN.md B2) —
// signed-token helpers for the two token-gated `(public)` surfaces:
//
// - `guest_sessions` — owner-issued concierge-chat link, verifies to its
//   booking, valid for the whole stay (docs/PLAN.md "Guest concierge chat").
// - `contact_tokens` — contact-scoped contractor link, owner-revocable,
//   unlocks the contact's whole book of work (docs/PLAN.md "Roles").
//
// Token design: the plaintext token is an opaque high-entropy secret minted
// server-side and shown once at issuance; only its SHA-256 hash is stored
// (`token_hash`, unique-indexed), so a DB leak never leaks live capability
// URLs. Verification is a hash lookup + expiry/revocation checks — ANY
// problem (malformed token, unknown hash, expired, revoked, missing subject)
// resolves to `null`, never a partial result: fail closed.

// ---------------------------------------------------------------------------
// Token format
// ---------------------------------------------------------------------------

/** Prefixes keep tokens grep-able in logs and reject cross-type replay early. */
const GUEST_TOKEN_PREFIX = "gs_";
const CONTACT_TOKEN_PREFIX = "ct_";

/** 32 random bytes ≈ 256 bits of entropy — far beyond brute-force reach. */
const TOKEN_SECRET_BYTES = 32;

/** base64url length of TOKEN_SECRET_BYTES bytes (no padding). */
const TOKEN_SECRET_LENGTH = Math.ceil((TOKEN_SECRET_BYTES * 4) / 3);

const TOKEN_SECRET_PATTERN = new RegExp(
  `^[A-Za-z0-9_-]{${TOKEN_SECRET_LENGTH}}$`,
);

/** Thrown when issuance preconditions fail (unknown/ineligible subject). */
export class TokenIssueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TokenIssueError";
  }
}

function mintToken(prefix: string): string {
  return prefix + randomBytes(TOKEN_SECRET_BYTES).toString("base64url");
}

/**
 * SHA-256 hex of the full plaintext token (prefix included) — the value
 * stored in `token_hash`. Exported so tests and future issuance paths hash
 * identically.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Cheap format gate before any DB round trip; wrong shape → fail closed. */
function isWellFormed(token: string, prefix: string): boolean {
  return (
    token.startsWith(prefix) &&
    TOKEN_SECRET_PATTERN.test(token.slice(prefix.length))
  );
}

// ---------------------------------------------------------------------------
// guest_sessions — issue / verify (owner-issued; verifies to its booking)
// ---------------------------------------------------------------------------

export type GuestSession = typeof guestSessions.$inferSelect;
export type Booking = typeof bookings.$inferSelect;

export type GuestTokenResolution = {
  session: GuestSession;
  booking: Booking;
};

/**
 * Mint a guest concierge-chat token for a booking (owner agent action —
 * docs/PLAN.md "Guest concierge chat"). Defaults `expiresAt` to the booking's
 * check-out: the link is valid for the whole stay, not single-use.
 *
 * Rejects `kind=block` rows (blocks have no guest) and cancelled bookings.
 * The "guest contact info exists" issuance precondition is a UX-flow rule
 * enforced by the owner toolset (D8), not a token-integrity rule.
 *
 * The plaintext token is returned ONCE and never persisted.
 */
export async function issueGuestToken(
  bookingId: string,
  opts?: { expiresAt?: Date },
): Promise<{ token: string; session: GuestSession }> {
  const [booking] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.id, bookingId))
    .limit(1);

  if (!booking) {
    throw new TokenIssueError(`issueGuestToken: unknown booking ${bookingId}`);
  }
  if (booking.kind === "block") {
    throw new TokenIssueError(
      `issueGuestToken: booking ${bookingId} is a kind=block date-block — blocks have no guest`,
    );
  }
  if (booking.status === "cancelled") {
    throw new TokenIssueError(
      `issueGuestToken: booking ${bookingId} is cancelled`,
    );
  }

  const token = mintToken(GUEST_TOKEN_PREFIX);
  const [session] = await db
    .insert(guestSessions)
    .values({
      bookingId: booking.id,
      tokenHash: hashToken(token),
      expiresAt: opts?.expiresAt ?? booking.checkOut,
    })
    .returning();

  return { token, session };
}

/**
 * Verify a guest token and resolve it to its booking — the server-side
 * resolution helper the `(public)` guest shell calls. Returns `null`
 * (fail closed) when the token is malformed, unknown, expired, or its
 * booking has been cancelled (the platform owns the booking lifecycle;
 * a cancelled stay has no concierge surface).
 */
export async function verifyGuestToken(
  token: string,
  now: Date = new Date(),
): Promise<GuestTokenResolution | null> {
  if (!isWellFormed(token, GUEST_TOKEN_PREFIX)) return null;

  const [row] = await db
    .select({ session: guestSessions, booking: bookings })
    .from(guestSessions)
    .innerJoin(bookings, eq(guestSessions.bookingId, bookings.id))
    .where(eq(guestSessions.tokenHash, hashToken(token)))
    .limit(1);

  if (!row) return null;
  if (row.session.expiresAt.getTime() <= now.getTime()) return null;
  if (row.booking.status === "cancelled") return null;

  return row;
}

// ---------------------------------------------------------------------------
// contact_tokens — issue / verify / revoke (contact-scoped, owner-revocable)
// ---------------------------------------------------------------------------

export type ContactToken = typeof contactTokens.$inferSelect;
export type Contact = typeof contacts.$inferSelect;
export type WorkOrder = typeof workOrders.$inferSelect;
export type RoutineSeries = typeof routineSeries.$inferSelect;

export type ContactTokenVerification = {
  contactToken: ContactToken;
  contact: Contact;
};

export type ContactTokenResolution = ContactTokenVerification & {
  /** The contact's OWN book of work — never anyone else's rows. */
  workOrders: WorkOrder[];
  routineSeries: RoutineSeries[];
};

/**
 * Mint a contact-scoped contractor token (one link per contractor unlocks
 * their whole book of work — lib/db/schema/contacts.ts). `expiresAt` is an
 * optional clock backstop (nullable in the schema); owner revocation via
 * {@link revokeContactToken} is the primary kill switch.
 *
 * The plaintext token is returned ONCE and never persisted.
 */
export async function issueContactToken(
  contactId: string,
  opts?: { expiresAt?: Date | null },
): Promise<{ token: string; contactToken: ContactToken }> {
  const [contact] = await db
    .select({ id: contacts.id })
    .from(contacts)
    .where(eq(contacts.id, contactId))
    .limit(1);

  if (!contact) {
    throw new TokenIssueError(
      `issueContactToken: unknown contact ${contactId}`,
    );
  }

  const token = mintToken(CONTACT_TOKEN_PREFIX);
  const [contactToken] = await db
    .insert(contactTokens)
    .values({
      contactId,
      tokenHash: hashToken(token),
      expiresAt: opts?.expiresAt ?? null,
    })
    .returning();

  return { token, contactToken };
}

/**
 * Verify a contact token to its contact identity. Returns `null` (fail
 * closed) when the token is malformed, unknown, REVOKED, or past its
 * expiry backstop. Revocation wins regardless of expiry.
 */
export async function verifyContactToken(
  token: string,
  now: Date = new Date(),
): Promise<ContactTokenVerification | null> {
  if (!isWellFormed(token, CONTACT_TOKEN_PREFIX)) return null;

  const [row] = await db
    .select({ contactToken: contactTokens, contact: contacts })
    .from(contactTokens)
    .innerJoin(contacts, eq(contactTokens.contactId, contacts.id))
    .where(eq(contactTokens.tokenHash, hashToken(token)))
    .limit(1);

  if (!row) return null;
  if (row.contactToken.revokedAt !== null) return null;
  if (
    row.contactToken.expiresAt !== null &&
    row.contactToken.expiresAt.getTime() <= now.getTime()
  ) {
    return null;
  }

  return row;
}

/**
 * Revoke a contact token (owner action). Idempotent: an already-revoked
 * token keeps its original `revoked_at`. Returns `true` when this call
 * performed the revocation, `false` when the token was unknown or already
 * revoked — verification fails closed either way.
 */
export async function revokeContactToken(
  contactTokenId: string,
): Promise<boolean> {
  const revoked = await db
    .update(contactTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(contactTokens.id, contactTokenId),
        isNull(contactTokens.revokedAt),
      ),
    )
    .returning({ id: contactTokens.id });

  return revoked.length > 0;
}

// ---------------------------------------------------------------------------
// Server-side resolution helpers for the (public) shell
// ---------------------------------------------------------------------------

/**
 * Verify a contact token AND load the contact's own book of work — the
 * server-side resolution helper the `(public)` contractor shell calls.
 * Every entity query is scoped by `contact_id`, so the result can only ever
 * contain the token holder's OWN rows (AC-FN-5). Returns `null` on any
 * verification failure.
 */
export async function resolveContactToken(
  token: string,
  now: Date = new Date(),
): Promise<ContactTokenResolution | null> {
  const verified = await verifyContactToken(token, now);
  if (!verified) return null;

  const contactId = verified.contact.id;
  const [ownWorkOrders, ownRoutineSeries] = await Promise.all([
    db
      .select()
      .from(workOrders)
      .where(eq(workOrders.contactId, contactId))
      .orderBy(desc(workOrders.createdAt)),
    db
      .select()
      .from(routineSeries)
      .where(eq(routineSeries.contactId, contactId))
      .orderBy(desc(routineSeries.createdAt)),
  ]);

  return {
    ...verified,
    workOrders: ownWorkOrders,
    routineSeries: ownRoutineSeries,
  };
}

/**
 * Per-job deep-link authorization: fetch a work order ONLY if it belongs to
 * the given contact ("server-side authz still checks per-entity ownership" —
 * lib/db/schema/contacts.ts). Unknown id or someone else's job → `null`.
 */
export async function getContactWorkOrder(
  contactId: string,
  workOrderId: string,
): Promise<WorkOrder | null> {
  const [workOrder] = await db
    .select()
    .from(workOrders)
    .where(
      and(eq(workOrders.id, workOrderId), eq(workOrders.contactId, contactId)),
    )
    .limit(1);

  return workOrder ?? null;
}

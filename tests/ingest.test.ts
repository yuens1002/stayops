/**
 * Track B / D11 — ingestion invariants (AC-TST-2; covers AC-FN-6/7/8).
 *
 * Three engines under one DB-backed suite, all driven from committed fixtures
 * (never the network — the feed fetcher is bypassed via the `icsText` option and
 * emails are handed in as `InboundEmail`s):
 *
 *   - calendarSync (AC-FN-6): create → booking + checkout-day turnover; cancel →
 *     booking cancelled + unstarted turnover cancelled, in-progress turnover
 *     FLAGGED not cancelled; date change reschedules the unstarted turnover;
 *     unchanged `last_hash` short-circuits; re-run is idempotent.
 *   - icalExport (AC-FN-7): export feed ROUND-TRIPS — our output parses back
 *     through node-ical, contains the unit's confirmed booking + lease + block,
 *     excludes cancelled; unknown / rotated token → null (route 404).
 *   - emailEnrichment (AC-FN-8): confirmation attaches guest + payout;
 *     cancellation flags without flipping status; same Gmail id twice → one
 *     effect; unmatched lands in the review bucket, not dropped.
 *
 * DB hygiene (same contract as tests/seed.test.ts): loads `.env.local` via
 * `@next/env`, self-skips cleanly when DATABASE_URL is missing, and deletes
 * every row it creates (keyed by the isolated property/unit it owns and the
 * exact ids/external-refs it wrote) so the seeded world is intact at the end.
 * The modules under test construct `@/lib/db` at import time (neon throws with
 * no URL), so they are dynamic-imported inside the guarded block.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { and, eq } from "drizzle-orm";
import {
  sync as icalSync,
  type CalendarComponent,
  type VCalendar,
  type VEvent,
} from "node-ical";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import type { CalendarFeedRow } from "@/lib/ingest/calendarSync";
import type { InboundEmail } from "@/lib/ingest/emailEnrichment";
import { DATABASE_URL, DB_TEST_TIMEOUT_MS } from "./helpers/db";

if (!DATABASE_URL) {
  console.warn(
    "[tests/ingest.test.ts] DATABASE_URL is not set (expected in .env.local) — " +
      "skipping ingestion-invariant tests (AC-TST-2, AC-FN-6/7/8). Point " +
      "DATABASE_URL at the seeded dev Neon branch and re-run `npm test`.",
  );
}

const describeDb = DATABASE_URL ? describe : describe.skip;

// --- fixtures (committed under tests/fixtures) ------------------------------

const FIXTURES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
);

function readFixture(name: string): string {
  return readFileSync(path.join(FIXTURES_DIR, name), "utf8");
}

/** Stamp a run-unique UID into a fixture feed (external_ref is globally unique). */
function feedWithUid(name: string, uid: string): string {
  return readFixture(name).replaceAll("__UID__", uid);
}

function isVEvent(
  component: CalendarComponent | VCalendar | undefined,
): component is VEvent {
  return (component as { type?: string } | undefined)?.type === "VEVENT";
}

// The review-bucket thread identity (mirrors emailEnrichment's private consts).
const BUCKET_SUBJECT_TYPE = "owner" as const;
const BUCKET_SUBJECT_REF = "system:airbnb-email-enrichment";

describeDb("ingestion engines (D11)", () => {
  // Lazily-loaded modules — env is loaded by ./helpers/db before these run, so
  // `@/lib/db` constructs against the dev Neon branch instead of throwing.
  let calendarSync: typeof import("@/lib/ingest/calendarSync");
  let icalExport: typeof import("@/lib/ingest/icalExport");
  let enrich: typeof import("@/lib/ingest/emailEnrichment");
  let bookingService: typeof import("@/lib/services/bookingService");
  let workOrderService: typeof import("@/lib/services/workOrderService");
  let propertyService: typeof import("@/lib/services/propertyService");
  let schema: typeof import("@/lib/db/schema");
  let db: (typeof import("@/lib/db"))["db"];

  // Isolated world this suite owns end-to-end.
  let propertyId: string;
  let unitId: string;
  let unitExportToken: string;
  let contactId: string;

  beforeAll(async () => {
    db = (await import("@/lib/db")).db;
    schema = await import("@/lib/db/schema");
    calendarSync = await import("@/lib/ingest/calendarSync");
    icalExport = await import("@/lib/ingest/icalExport");
    enrich = await import("@/lib/ingest/emailEnrichment");
    bookingService = await import("@/lib/services/bookingService");
    workOrderService = await import("@/lib/services/workOrderService");
    propertyService = await import("@/lib/services/propertyService");

    const [property] = await db
      .insert(schema.properties)
      .values({
        name: `D11 Test Property ${randomUUID()}`,
        address: "1 Ingestion Way",
      })
      .returning();
    propertyId = property.id;

    const [unit] = await db
      .insert(schema.units)
      .values({
        propertyId,
        label: `D11 Test Unit ${randomUUID()}`,
        unitType: "whole_property",
        rates: [{ rateType: "per_night", amountCents: 15_000 }],
        maxGuests: 4,
      })
      .returning();
    unitId = unit.id;
    unitExportToken = unit.icalExportToken;

    const [contact] = await db
      .insert(schema.contacts)
      .values({ name: `D11 Cleaner ${randomUUID()}`, type: "cleaner" })
      .returning();
    contactId = contact.id;
  }, DB_TEST_TIMEOUT_MS);

  afterAll(async () => {
    // Tear down in FK-safe order; each nested suite already cleared its rows.
    await db.delete(schema.expenses).where(eq(schema.expenses.unitId, unitId));
    await db.delete(schema.workOrders).where(eq(schema.workOrders.unitId, unitId));
    await db.delete(schema.bookings).where(eq(schema.bookings.unitId, unitId));
    await db
      .delete(schema.calendarFeeds)
      .where(eq(schema.calendarFeeds.unitId, unitId));
    await db.delete(schema.contacts).where(eq(schema.contacts.id, contactId));
    await db.delete(schema.units).where(eq(schema.units.id, unitId));
    await db
      .delete(schema.properties)
      .where(eq(schema.properties.id, propertyId));
  }, DB_TEST_TIMEOUT_MS);

  /** FK-safe wipe of everything the sync/export tests attach to the unit. */
  async function cleanUnitData(): Promise<void> {
    await db.delete(schema.expenses).where(eq(schema.expenses.unitId, unitId));
    await db.delete(schema.workOrders).where(eq(schema.workOrders.unitId, unitId));
    await db.delete(schema.bookings).where(eq(schema.bookings.unitId, unitId));
    await db
      .delete(schema.calendarFeeds)
      .where(eq(schema.calendarFeeds.unitId, unitId));
  }

  async function getBookingByUid(uid: string) {
    const [row] = await db
      .select()
      .from(schema.bookings)
      .where(eq(schema.bookings.externalRef, uid));
    return row;
  }

  /** The booking's system-created cleaning turnovers (0..1 in these tests). */
  async function getSystemTurnovers(bookingId: string) {
    return db
      .select()
      .from(schema.workOrders)
      .where(
        and(
          eq(schema.workOrders.bookingId, bookingId),
          eq(schema.workOrders.requestedBy, "system"),
        ),
      );
  }

  // =========================================================================
  // Calendar sync (AC-FN-6)
  // =========================================================================
  describe("calendarSync (AC-FN-6)", () => {
    let feed: CalendarFeedRow;

    beforeEach(async () => {
      const [row] = await db
        .insert(schema.calendarFeeds)
        .values({
          unitId,
          platform: "airbnb",
          url: "https://example.invalid/ical/feed.ics",
        })
        .returning();
      feed = row;
    });

    afterEach(async () => {
      await cleanUnitData();
    });

    it(
      "new event → source=airbnb booking + system cleaning turnover on the checkout day",
      async () => {
        const uid = `d11-create-${randomUUID()}`;
        const result = await calendarSync.syncCalendarFeed(feed, {
          icsText: feedWithUid("airbnb-reservation.ics", uid),
        });

        expect(
          result.created,
          "a never-seen UID must create exactly one booking",
        ).toBe(1);
        expect(
          result.turnoversCreated,
          "a new booking must auto-create its checkout turnover",
        ).toBe(1);

        const booking = await getBookingByUid(uid);
        expect(booking, "the synced booking must exist").toBeDefined();
        expect(booking.source, "sync writes source=airbnb").toBe("airbnb");
        expect(booking.status, "a fresh synced booking is confirmed").toBe(
          "confirmed",
        );
        expect(booking.kind, "platform reservations are kind=booking").toBe(
          "booking",
        );

        const turnovers = await getSystemTurnovers(booking.id);
        expect(turnovers, "exactly one system turnover").toHaveLength(1);
        expect(turnovers[0].type, "turnover is a cleaning work order").toBe(
          "cleaning",
        );
        expect(
          turnovers[0].requestedBy,
          "turnover is requested_by=system",
        ).toBe("system");
        expect(
          turnovers[0].scheduledAt?.getTime(),
          "turnover is scheduled on the booking's checkout day",
        ).toBe(booking.checkOut.getTime());
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "STATUS:CANCELLED → booking cancelled and its UNSTARTED turnover is cancelled (deleted)",
      async () => {
        const uid = `d11-cancel-${randomUUID()}`;
        await calendarSync.syncCalendarFeed(feed, {
          icsText: feedWithUid("airbnb-reservation.ics", uid),
        });
        const booking = await getBookingByUid(uid);
        expect(
          (await getSystemTurnovers(booking.id))[0]?.status,
          "precondition: the turnover starts UNSTARTED (requested)",
        ).toBe("requested");

        const result = await calendarSync.syncCalendarFeed(feed, {
          icsText: feedWithUid("airbnb-reservation-cancelled.ics", uid),
        });

        expect(result.cancelled, "the booking is cancelled").toBe(1);
        expect(
          result.turnoversCancelled,
          "the unstarted turnover is cancelled",
        ).toBe(1);
        expect(
          result.turnoversFlagged,
          "an unstarted turnover is never flagged",
        ).toBe(0);

        expect((await getBookingByUid(uid)).status).toBe("cancelled");
        expect(
          await getSystemTurnovers(booking.id),
          "the unstarted turnover row is deleted",
        ).toHaveLength(0);
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "event removed from the feed → booking cancelled and unstarted turnover cancelled",
      async () => {
        const uid = `d11-remove-${randomUUID()}`;
        await calendarSync.syncCalendarFeed(feed, {
          icsText: feedWithUid("airbnb-reservation.ics", uid),
        });
        const booking = await getBookingByUid(uid);

        const result = await calendarSync.syncCalendarFeed(feed, {
          icsText: readFixture("airbnb-empty.ics"),
        });

        expect(
          result.cancelled,
          "a UID that vanished from the feed cancels its booking",
        ).toBe(1);
        expect(result.turnoversCancelled).toBe(1);
        expect((await getBookingByUid(uid)).status).toBe("cancelled");
        expect(await getSystemTurnovers(booking.id)).toHaveLength(0);
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "cancel while the turnover is IN-PROGRESS → turnover FLAGGED, never cancelled",
      async () => {
        const uid = `d11-flag-${randomUUID()}`;
        await calendarSync.syncCalendarFeed(feed, {
          icsText: feedWithUid("airbnb-reservation.ics", uid),
        });
        const booking = await getBookingByUid(uid);
        const [turnover] = await getSystemTurnovers(booking.id);

        // Drive the turnover past "unstarted": assign → accept → start.
        await workOrderService.assignWorkOrder(turnover.id, contactId);
        await workOrderService.acceptWorkOrder(turnover.id);
        await workOrderService.startWorkOrder(turnover.id);

        const result = await calendarSync.syncCalendarFeed(feed, {
          icsText: feedWithUid("airbnb-reservation-cancelled.ics", uid),
        });

        expect(result.cancelled, "the booking still cancels").toBe(1);
        expect(
          result.turnoversFlagged,
          "an in-progress turnover is flagged for review",
        ).toBe(1);
        expect(
          result.turnoversCancelled,
          "an in-progress turnover is NOT cancelled",
        ).toBe(0);

        const [after] = await getSystemTurnovers(booking.id);
        expect(after, "the in-progress turnover survives").toBeDefined();
        expect(after.status, "its status is untouched").toBe("in_progress");
        expect(
          after.notes ?? "",
          "the flag sentinel is appended to its notes for owner review",
        ).toContain(calendarSync.TURNOVER_FLAG_SENTINEL);
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "date change reschedules the unstarted turnover to the new checkout",
      async () => {
        const uid = `d11-reschedule-${randomUUID()}`;
        await calendarSync.syncCalendarFeed(feed, {
          icsText: feedWithUid("airbnb-reservation.ics", uid),
        });
        const before = await getBookingByUid(uid);
        const [turnoverBefore] = await getSystemTurnovers(before.id);

        const result = await calendarSync.syncCalendarFeed(feed, {
          icsText: feedWithUid("airbnb-reservation-datechange.ics", uid),
        });

        expect(result.updated, "the booking's dates are updated").toBe(1);
        expect(
          result.turnoversRescheduled,
          "the unstarted turnover is rescheduled",
        ).toBe(1);

        const after = await getBookingByUid(uid);
        const [turnoverAfter] = await getSystemTurnovers(after.id);
        expect(
          after.checkOut.getTime(),
          "the booking now carries the new checkout",
        ).not.toBe(before.checkOut.getTime());
        expect(
          turnoverAfter.scheduledAt?.getTime(),
          "the turnover follows the booking to the new checkout day",
        ).toBe(after.checkOut.getTime());
        expect(
          turnoverAfter.scheduledAt?.getTime(),
          "and is no longer on the original checkout day",
        ).not.toBe(turnoverBefore.scheduledAt?.getTime());
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "unchanged feed hash short-circuits (skipped=unchanged, no writes)",
      async () => {
        const uid = `d11-hash-${randomUUID()}`;
        const ics = feedWithUid("airbnb-reservation.ics", uid);
        await calendarSync.syncCalendarFeed(feed, { icsText: ics });

        // Re-read the feed row so it carries the stored last_hash.
        const [stored] = await db
          .select()
          .from(schema.calendarFeeds)
          .where(eq(schema.calendarFeeds.id, feed.id));
        expect(stored.lastHash, "the first sync persisted a last_hash").toBeTruthy();

        const result = await calendarSync.syncCalendarFeed(stored, {
          icsText: ics,
        });
        expect(result.skipped, "an unchanged feed is skipped").toBe(true);
        expect(result.reason).toBe("unchanged");
        expect(result.created, "nothing is created on a short-circuit").toBe(0);
        expect(result.updated).toBe(0);
        expect(result.cancelled).toBe(0);
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "re-running the same feed is idempotent (second run makes no new rows)",
      async () => {
        const uid = `d11-idem-${randomUUID()}`;
        const ics = feedWithUid("airbnb-reservation.ics", uid);

        const first = await calendarSync.syncCalendarFeed(feed, { icsText: ics });
        expect(first.created).toBe(1);
        expect(first.turnoversCreated).toBe(1);
        const booking = await getBookingByUid(uid);

        // Re-use the STALE feed handle (last_hash still null locally) so the
        // hash gate does NOT short-circuit — this proves UID-keyed idempotency
        // independent of the hash optimisation.
        const second = await calendarSync.syncCalendarFeed(feed, { icsText: ics });
        expect(second.skipped ?? false, "the stale handle still processes").toBe(
          false,
        );
        expect(second.created, "no duplicate booking on re-run").toBe(0);
        expect(second.turnoversCreated, "no duplicate turnover on re-run").toBe(0);
        expect(second.updated).toBe(0);

        const bookingsForUid = await db
          .select()
          .from(schema.bookings)
          .where(eq(schema.bookings.externalRef, uid));
        expect(bookingsForUid, "still exactly one booking for the UID").toHaveLength(
          1,
        );
        expect(
          await getSystemTurnovers(booking.id),
          "still exactly one turnover",
        ).toHaveLength(1);
      },
      DB_TEST_TIMEOUT_MS,
    );
  });

  // =========================================================================
  // Export feed round-trip (AC-FN-7)
  // =========================================================================
  describe("icalExport (AC-FN-7)", () => {
    afterEach(async () => {
      await cleanUnitData();
    });

    it(
      "export feed round-trips: our output parses back and carries booking + lease + block, cancelled excluded",
      async () => {
        const booking = await bookingService.createManualBooking({
          kind: "booking",
          unitId,
          checkIn: new Date(Date.UTC(2031, 0, 10)),
          checkOut: new Date(Date.UTC(2031, 0, 15)),
          guestName: "Pat Doe",
        });
        const lease = await bookingService.createManualBooking({
          kind: "lease",
          unitId,
          checkIn: new Date(Date.UTC(2031, 1, 1)),
          checkOut: new Date(Date.UTC(2031, 3, 1)),
          monthlyRentCents: 250_000,
        });
        const block = await bookingService.createManualBooking({
          kind: "block",
          unitId,
          checkIn: new Date(Date.UTC(2031, 5, 1)),
          checkOut: new Date(Date.UTC(2031, 5, 5)),
        });
        const cancelled = await bookingService.createManualBooking({
          kind: "booking",
          unitId,
          checkIn: new Date(Date.UTC(2031, 6, 1)),
          checkOut: new Date(Date.UTC(2031, 6, 4)),
        });
        await bookingService.cancelManualBooking(cancelled.id);

        const feedText = await icalExport.getUnitExportFeed(unitExportToken, {
          now: new Date(Date.UTC(2030, 0, 1)),
        });
        expect(feedText, "a valid token resolves to a feed").not.toBeNull();
        expect(
          feedText!.startsWith("BEGIN:VCALENDAR"),
          "the feed is a VCALENDAR document",
        ).toBe(true);

        // ROUND-TRIP: parse our own output back through node-ical.
        const parsed = icalSync.parseICS(feedText!);
        const events = Object.values(parsed).filter(isVEvent);
        const uids = events.map((e) => e.uid);

        expect(
          events,
          "exactly the three confirmed rows are exported",
        ).toHaveLength(3);
        expect(uids, "the confirmed booking is present").toContain(
          `${booking.id}@stayops`,
        );
        expect(uids, "the lease is present").toContain(`${lease.id}@stayops`);
        expect(uids, "the block is present").toContain(`${block.id}@stayops`);
        expect(uids, "the cancelled booking is excluded").not.toContain(
          `${cancelled.id}@stayops`,
        );
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "unknown token → null (route maps to 404)",
      async () => {
        expect(await icalExport.getUnitExportFeed(randomUUID())).toBeNull();
        expect(
          await icalExport.getUnitExportFeed("not-a-uuid"),
          "a malformed token is rejected without a DB cast error",
        ).toBeNull();
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "rotated token → old token 404s, new token still resolves",
      async () => {
        const oldToken = unitExportToken;
        const newToken = await propertyService.rotateIcalExportToken(unitId);
        // Keep the suite's in-memory token consistent with the DB.
        unitExportToken = newToken;

        expect(newToken, "rotation mints a fresh token").not.toBe(oldToken);
        expect(
          await icalExport.getUnitExportFeed(oldToken),
          "the rotated-away token no longer resolves",
        ).toBeNull();
        expect(
          await icalExport.getUnitExportFeed(newToken),
          "the current token still resolves",
        ).not.toBeNull();
      },
      DB_TEST_TIMEOUT_MS,
    );
  });

  // =========================================================================
  // Email enrichment (AC-FN-8)
  // =========================================================================
  describe("emailEnrichment (AC-FN-8)", () => {
    let bucketPreexisted = false;
    const createdBookingIds: string[] = [];
    const usedGmailIds: string[] = [];

    beforeAll(async () => {
      const bucket = await db.query.conversations.findFirst({
        where: and(
          eq(schema.conversations.kind, "direct"),
          eq(schema.conversations.subjectType, BUCKET_SUBJECT_TYPE),
          eq(schema.conversations.subjectRef, BUCKET_SUBJECT_REF),
        ),
      });
      bucketPreexisted = bucket !== undefined;
    }, DB_TEST_TIMEOUT_MS);

    afterEach(async () => {
      for (const gmailId of usedGmailIds) {
        await db
          .delete(schema.messages)
          .where(eq(schema.messages.externalRef, gmailId));
      }
      for (const id of createdBookingIds) {
        await db.delete(schema.bookings).where(eq(schema.bookings.id, id));
      }
      usedGmailIds.length = 0;
      createdBookingIds.length = 0;
    });

    afterAll(async () => {
      // Only remove the review-bucket thread if THIS suite conjured it.
      if (bucketPreexisted) return;
      const bucket = await db.query.conversations.findFirst({
        where: and(
          eq(schema.conversations.kind, "direct"),
          eq(schema.conversations.subjectType, BUCKET_SUBJECT_TYPE),
          eq(schema.conversations.subjectRef, BUCKET_SUBJECT_REF),
        ),
      });
      if (bucket) {
        await db
          .delete(schema.conversations)
          .where(eq(schema.conversations.id, bucket.id));
      }
    }, DB_TEST_TIMEOUT_MS);

    /** Insert a synced airbnb booking carrying a confirmation code to match on. */
    async function seedSyncedBooking(input: {
      confirmationCode: string;
      checkIn: Date;
      checkOut: Date;
    }): Promise<string> {
      const [row] = await db
        .insert(schema.bookings)
        .values({
          unitId,
          kind: "booking",
          source: "airbnb",
          externalRef: `d11-enrich-${randomUUID()}`,
          confirmationCode: input.confirmationCode,
          checkIn: input.checkIn,
          checkOut: input.checkOut,
          status: "confirmed",
        })
        .returning();
      createdBookingIds.push(row.id);
      return row.id;
    }

    function inbound(subject: string, text: string): InboundEmail {
      const gmailMessageId = `d11-gmail-${randomUUID()}`;
      usedGmailIds.push(gmailMessageId);
      return {
        gmailMessageId,
        subject,
        text,
        from: "automated@airbnb.com",
        receivedAt: new Date(),
      };
    }

    it(
      "confirmation match attaches guest name/email + payout",
      async () => {
        const bookingId = await seedSyncedBooking({
          confirmationCode: "HMD11TEST",
          checkIn: new Date(Date.UTC(2030, 1, 10)),
          checkOut: new Date(Date.UTC(2030, 1, 14)),
        });

        const email = inbound(
          "Reservation confirmed",
          readFixture("airbnb-confirmation.txt"),
        );
        const outcome = await enrich.enrichFromAirbnbEmail(email);

        expect(outcome).toMatchObject({
          status: "matched",
          type: "confirmation",
          bookingId,
          annotated: true,
        });

        const [after] = await db
          .select()
          .from(schema.bookings)
          .where(eq(schema.bookings.id, bookingId));
        expect(after.guestName, "guest name is attached from the email").toBe(
          "Jordan Rivera",
        );
        expect(
          after.guestEmail,
          "the guest.airbnb.com relay address is attached",
        ).toBe("jordan-r4x9@guest.airbnb.com");
        expect(after.amountCents, "the payout is recorded in cents").toBe(184200);
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "cancellation flags the booking without flipping its status (iCal owns lifecycle)",
      async () => {
        const bookingId = await seedSyncedBooking({
          confirmationCode: "HMD11CANC",
          checkIn: new Date(Date.UTC(2030, 2, 3)),
          checkOut: new Date(Date.UTC(2030, 2, 7)),
        });

        const email = inbound(
          "Reservation cancelled",
          readFixture("airbnb-cancellation.txt"),
        );
        const outcome = await enrich.enrichFromAirbnbEmail(email);

        expect(outcome).toMatchObject({
          status: "cancellation_flagged",
          bookingId,
        });

        const [after] = await db
          .select()
          .from(schema.bookings)
          .where(eq(schema.bookings.id, bookingId));
        expect(
          after.status,
          "enrichment must NOT cancel the booking — the iCal feed owns that",
        ).toBe("confirmed");

        const [ledger] = await db
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.externalRef, email.gmailMessageId));
        expect(
          (ledger.content as { outcome?: string }).outcome,
          "the flag is recorded in the ledger",
        ).toBe("cancellation_flagged");
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "same Gmail message id twice → exactly one effect",
      async () => {
        const bookingId = await seedSyncedBooking({
          confirmationCode: "HMD11TEST",
          checkIn: new Date(Date.UTC(2030, 1, 10)),
          checkOut: new Date(Date.UTC(2030, 1, 14)),
        });
        const email = inbound(
          "Reservation confirmed",
          readFixture("airbnb-confirmation.txt"),
        );

        const first = await enrich.enrichFromAirbnbEmail(email);
        expect(first.status, "first pass processes the email").toBe("matched");
        const second = await enrich.enrichFromAirbnbEmail(email);
        expect(second.status, "the replay is a no-op").toBe("duplicate");

        const ledgerRows = await db
          .select()
          .from(schema.messages)
          .where(eq(schema.messages.externalRef, email.gmailMessageId));
        expect(
          ledgerRows,
          "exactly one ledger row exists for the Gmail message id",
        ).toHaveLength(1);
        // Sanity: the effect landed on the intended booking.
        expect((first as { bookingId?: string }).bookingId).toBe(bookingId);
      },
      DB_TEST_TIMEOUT_MS,
    );

    it(
      "unmatched confirmation lands in the review bucket, not silently dropped",
      async () => {
        // A confirmation-shaped email whose code + dates match no booking.
        const text = readFixture("airbnb-confirmation.txt")
          .replaceAll("HMD11TEST", "HMNOMATCH1")
          .replaceAll("2030", "2099");
        const email = inbound("Reservation confirmed", text);

        const outcome = await enrich.enrichFromAirbnbEmail(email);
        expect(outcome).toMatchObject({
          status: "unmatched",
          type: "confirmation",
          reason: "no_match",
        });

        const bucket = await enrich.listEnrichmentReviewBucket();
        expect(
          bucket.some(
            (entry) =>
              entry.gmailMessageId === email.gmailMessageId &&
              entry.outcome === "unmatched",
          ),
          "the unmatched email is surfaced in the owner review bucket",
        ).toBe(true);
      },
      DB_TEST_TIMEOUT_MS,
    );
  });
});

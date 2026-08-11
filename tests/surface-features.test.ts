/**
 * Iteration 2B — Surface Features / D11 (AC-TST-1) — DB-backed service invariants.
 *
 * The portfolio-wide dashboard resolvers and the D10 edit window, asserted
 * against the seeded dev Neon branch:
 *
 *   1. Triage queue composition (AC-FN-2) — the NEEDS YOU queue returns EXACTLY
 *      its four sources (submitted_for_review work orders, sync-flagged
 *      turnovers, pending confirm cards, unmatched enrichment mail); approved
 *      work orders, resolved confirms, and matched mail are absent; a
 *      submitted+flagged order counts ONCE (as the turnover). Each item carries
 *      its entity ref and the agent request it stages.
 *   2. Today timeline + month money (AC-FN-3, AC-FN-4) — check-ins / checkouts /
 *      turnovers for a day in time order (cancelled + blocks excluded, empty day
 *      returns []); recorded payouts IN vs recorded expenses OUT for a month with
 *      cancelled bookings excluded.
 *   3. Activity attribution (AC-FN-5) — the merged feed resolves the three actor
 *      classes (owner-initiated / agent-executed / system), merges tool
 *      invocations with sync + enrichment system events reverse-chronologically,
 *      and paginates stably without overlap.
 *   4. The D10 edit window (AC-FN-6) — a submitted order before its due time can
 *      be reopened; the same order past due, or once approved, is refused
 *      SERVER-SIDE; a reopened order still clears the full submit gate.
 *
 * The launcher invariant (AC-FN-1) and the calendar popover (AC-UI-5) live in the
 * sibling jsdom suite `tests/surface-features.test.tsx`.
 *
 * DB hygiene (same contract as tests/services.test.ts): load `.env.local` via
 * @next/env the way the app / seed script do (development mode), self-skip
 * cleanly when DATABASE_URL is missing, and delete EVERY row created here in an
 * afterAll — the seeded world is intact when the suite ends. Rows in the SHARED
 * enrichment-bucket conversation are removed by their own id (never the shared
 * conversation). All db-touching modules are dynamic-imported AFTER the env
 * block, since `@/lib/db` reads DATABASE_URL at import time.
 */
import { randomUUID } from "node:crypto";

import { loadEnvConfig } from "@next/env";
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// vitest sets NODE_ENV=test and @next/env skips `.env.local` in test mode; load
// env in development mode as the app/seed do, then restore NODE_ENV.
{
  const env = process.env as Record<string, string | undefined>;
  const previousNodeEnv = env.NODE_ENV;
  env.NODE_ENV = "development";
  loadEnvConfig(process.cwd());
  if (previousNodeEnv === undefined) {
    delete env.NODE_ENV;
  } else {
    env.NODE_ENV = previousNodeEnv;
  }
}

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.warn(
    "[tests/surface-features.test.ts] DATABASE_URL is not set (expected in " +
      ".env.local) — skipping surface-feature service tests (AC-TST-1, " +
      "AC-FN-2..6). Point DATABASE_URL at the seeded dev Neon branch and re-run " +
      "`npm test` to execute them.",
  );
}

const describeDb = databaseUrl ? describe : describe.skip;

const DB_TEST_TIMEOUT_MS = 30_000;

/** A UTC instant, built explicitly so the day/month buckets are deterministic. */
function utcAt(
  year: number,
  monthIndex0: number,
  day: number,
  hour = 12,
): Date {
  return new Date(Date.UTC(year, monthIndex0, day, hour));
}

// Far-future, seed-free windows so portfolio-wide day/month reads see ONLY the
// rows a test inserts (the seed lives near 2026-08; nothing lands in 2031).
const TODAY_YEAR = 2031;
const TODAY_MONTH0 = 8; // September (0-based) — disjoint from the money month
const MONEY_MONTH0 = 6; // July (0-based)
const ACTIVITY_YEAR = 2031;

// ---------------------------------------------------------------------------
// Module loading + cleanup registry
// ---------------------------------------------------------------------------

async function loadModules() {
  const [
    dbMod,
    schema,
    property,
    contact,
    workOrder,
    triage,
    dashboard,
    activity,
    enrichment,
    calendarSync,
    editWindow,
  ] = await Promise.all([
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("@/lib/services/propertyService"),
    import("@/lib/services/contactService"),
    import("@/lib/services/workOrderService"),
    import("@/lib/services/triageService"),
    import("@/lib/services/dashboardService"),
    import("@/lib/services/activityService"),
    import("@/lib/ingest/emailEnrichment"),
    import("@/lib/ingest/calendarSync"),
    import("@/lib/a2ui/edit-window"),
  ]);
  return {
    db: dbMod.db,
    schema,
    property,
    contact,
    workOrder,
    triage,
    dashboard,
    activity,
    enrichment,
    calendarSync,
    editWindow,
  };
}

type Modules = Awaited<ReturnType<typeof loadModules>>;

/** Ids created by tests, deleted child→parent in afterAll. */
type Registry = {
  expenses: string[];
  toolInvocations: string[];
  /** Messages in the SHARED enrichment bucket — deleted by id, never the thread. */
  messages: string[];
  a2uiSurfaces: string[];
  workOrders: string[];
  workflowTemplates: string[];
  bookings: string[];
  /** Only conversations THIS suite created (never the shared enrichment bucket). */
  conversations: string[];
  contacts: string[];
  units: string[];
  properties: string[];
};

function newRegistry(): Registry {
  return {
    expenses: [],
    toolInvocations: [],
    messages: [],
    a2uiSurfaces: [],
    workOrders: [],
    workflowTemplates: [],
    bookings: [],
    conversations: [],
    contacts: [],
    units: [],
    properties: [],
  };
}

async function cleanupRegistry(M: Modules, reg: Registry): Promise<void> {
  const s = M.schema;
  const steps: [string[], { id: unknown }][] = [
    [reg.expenses, s.expenses],
    [reg.toolInvocations, s.toolInvocations],
    [reg.messages, s.messages],
    [reg.a2uiSurfaces, s.a2uiSurfaces],
    [reg.workOrders, s.workOrders],
    [reg.workflowTemplates, s.workflowTemplates],
    [reg.bookings, s.bookings],
    [reg.conversations, s.conversations],
    [reg.contacts, s.contacts],
    [reg.units, s.units],
    [reg.properties, s.properties],
  ];
  for (const [ids, table] of steps) {
    if (ids.length === 0) continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await M.db.delete(table as any).where(inArray((table as any).id, ids));
  }
}

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------

type World = {
  property: Awaited<ReturnType<Modules["property"]["createProperty"]>>;
  unit: Awaited<ReturnType<Modules["property"]["createUnit"]>>;
  contact: Awaited<ReturnType<Modules["contact"]["createContact"]>>;
};

async function buildWorld(M: Modules, reg: Registry): Promise<World> {
  const tag = randomUUID().slice(0, 8);
  const property = await M.property.createProperty({
    name: `SF2B Property ${tag}`,
    address: `${tag} Surface St`,
  });
  reg.properties.push(property.id);
  const unit = await M.property.createUnit({
    propertyId: property.id,
    label: `SF2B Unit ${tag}`,
    unitType: "whole_property",
    rates: [{ rateType: "per_night", amountCents: 15_000 }],
    maxGuests: 4,
  });
  reg.units.push(unit.id);
  const contact = await M.contact.createContact({
    name: `SF2B Cleaner ${tag}`,
    type: "cleaner",
  });
  reg.contacts.push(contact.id);
  return { property, unit, contact };
}

/** A cleaning template with one photo step + one note step (the submit gate). */
async function buildTemplate(M: Modules, reg: Registry) {
  const [tmpl] = await M.db
    .insert(M.schema.workflowTemplates)
    .values({ name: `SF2B Turnover ${randomUUID().slice(0, 8)}`, type: "cleaning" })
    .returning();
  reg.workflowTemplates.push(tmpl.id);
  const steps = await M.db
    .insert(M.schema.workflowTemplateSteps)
    .values([
      { templateId: tmpl.id, order: 1, label: "Photo the kitchen", requiresPhoto: true },
      { templateId: tmpl.id, order: 2, label: "Note condition", requiresNote: true },
    ])
    .returning();
  return { templateId: tmpl.id, steps };
}

/**
 * Drive a fresh work order all the way to `submitted_for_review`, satisfying
 * every step's requirement so it passes the gate. `scheduledAt` sets the D10 due
 * time.
 */
async function submittedWorkOrder(
  M: Modules,
  reg: Registry,
  args: {
    unitId: string;
    contactId: string;
    templateId: string;
    steps: { id: string; requiresPhoto: boolean; requiresNote: boolean }[];
    scheduledAt?: Date;
  },
) {
  const wo = await M.workOrder.createWorkOrder({
    unitId: args.unitId,
    type: "cleaning",
    scope: "Standard turnover clean",
    workflowTemplateId: args.templateId,
    scheduledAt: args.scheduledAt,
  });
  reg.workOrders.push(wo.id);
  await M.workOrder.assignWorkOrder(wo.id, args.contactId, args.scheduledAt);
  await M.workOrder.acceptWorkOrder(wo.id);
  await M.workOrder.startWorkOrder(wo.id);
  for (const step of args.steps) {
    await M.workOrder.recordStepCompletion({
      workOrderId: wo.id,
      stepId: step.id,
      photoUrls: step.requiresPhoto
        ? ["https://blob.vercel-storage.com/sf2b.jpg"]
        : undefined,
      note: step.requiresNote ? "All spotless." : undefined,
    });
  }
  return M.workOrder.submitForReview(wo.id);
}

/** Persist an agent surface carrying one ConfirmCard in `state`. */
async function confirmSurface(
  M: Modules,
  reg: Registry,
  state: "pending" | "confirmed",
): Promise<string> {
  const [conversation] = await M.db
    .insert(M.schema.conversations)
    .values({
      subjectType: "owner",
      subjectRef: `sf2b-${randomUUID().slice(0, 8)}`,
      kind: "agent_chat",
    })
    .returning();
  reg.conversations.push(conversation.id);
  const [surface] = await M.db
    .insert(M.schema.a2uiSurfaces)
    .values({
      conversationId: conversation.id,
      components: [
        {
          id: "cmp-confirm",
          type: "ConfirmCard",
          props: {
            toolName: "process_payment",
            summary: "Pay the ADU turnover",
            confirmLabel: "Approve & pay",
            amountCents: 12_000,
            state,
          },
        },
      ],
      dataModel: {},
    })
    .returning();
  reg.a2uiSurfaces.push(surface.id);
  return surface.id;
}

/**
 * Get (or create, tracking for cleanup) the shared enrichment review-bucket
 * conversation, then insert one system ledger message with `outcome`. Returns
 * the message id (tracked for cleanup). Deleting the message never touches a
 * pre-existing shared bucket.
 */
async function enrichmentLedgerEntry(
  M: Modules,
  reg: Registry,
  fields: { outcome: string; subject?: string; createdAt?: Date },
): Promise<string> {
  const { ENRICHMENT_BUCKET } = M.enrichment;
  let bucket = await M.db.query.conversations.findFirst({
    where: and(
      eq(M.schema.conversations.kind, "direct"),
      eq(M.schema.conversations.subjectType, ENRICHMENT_BUCKET.subjectType),
      eq(M.schema.conversations.subjectRef, ENRICHMENT_BUCKET.subjectRef),
    ),
  });
  if (!bucket) {
    const [created] = await M.db
      .insert(M.schema.conversations)
      .values({
        subjectType: ENRICHMENT_BUCKET.subjectType,
        subjectRef: ENRICHMENT_BUCKET.subjectRef,
        kind: "direct",
      })
      .returning();
    bucket = created;
    reg.conversations.push(created.id); // only tracked because WE created it
  }
  const [message] = await M.db
    .insert(M.schema.messages)
    .values({
      conversationId: bucket.id,
      role: ENRICHMENT_BUCKET.role,
      channel: "app",
      externalRef: `sf2b-mail-${randomUUID()}`,
      content: {
        source: "airbnb_email",
        gmailMessageId: `sf2b-${randomUUID()}`,
        outcome: fields.outcome,
        subject: fields.subject ?? "Airbnb email",
      },
      ...(fields.createdAt ? { createdAt: fields.createdAt } : {}),
    })
    .returning();
  reg.messages.push(message.id);
  return message.id;
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describeDb("Surface-feature service invariants (seeded dev DB)", () => {
  let M: Modules;
  const reg = newRegistry();

  beforeAll(async () => {
    M = await loadModules();
  }, DB_TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (M) await cleanupRegistry(M, reg);
  }, DB_TEST_TIMEOUT_MS);

  // -------------------------------------------------------------------------
  // AC-FN-2 — triage queue composition
  // -------------------------------------------------------------------------
  describe("triage queue composition (AC-FN-2)", () => {
    it(
      "includes exactly the four sources, excludes resolved/approved/matched, and never double-counts a flagged submission",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const tmpl = await buildTemplate(M, reg);
        const { TURNOVER_FLAG_SENTINEL } = M.calendarSync;

        // (1) INCLUDED — a plain submitted_for_review work order.
        const submitted = await submittedWorkOrder(M, reg, {
          unitId: world.unit.id,
          contactId: world.contact.id,
          templateId: tmpl.templateId,
          steps: tmpl.steps,
          scheduledAt: utcAt(TODAY_YEAR, 11, 1),
        });

        // EXCLUDED — an approved work order is no longer blocked on the owner.
        const toApprove = await submittedWorkOrder(M, reg, {
          unitId: world.unit.id,
          contactId: world.contact.id,
          templateId: tmpl.templateId,
          steps: tmpl.steps,
          scheduledAt: utcAt(TODAY_YEAR, 11, 1),
        });
        const { expense } = await M.workOrder.approveWorkOrder({
          workOrderId: toApprove.id,
          costCents: 12_000,
        });
        reg.expenses.push(expense.id);

        // (2) INCLUDED — a sync-flagged turnover (sentinel in notes).
        const [flagged] = await M.db
          .insert(M.schema.workOrders)
          .values({
            unitId: world.unit.id,
            contactId: world.contact.id,
            type: "cleaning",
            status: "in_progress",
            scope: "Auto-created turnover",
            notes: `${TURNOVER_FLAG_SENTINEL} booking cancelled mid-clean`,
            requestedBy: "system",
          })
          .returning();
        reg.workOrders.push(flagged.id);

        // A submitted_for_review order that ALSO carries the flag: it must count
        // ONCE, as the flagged turnover (the more specific source), NOT as a
        // plain review item.
        const [submittedAndFlagged] = await M.db
          .insert(M.schema.workOrders)
          .values({
            unitId: world.unit.id,
            contactId: world.contact.id,
            type: "cleaning",
            status: "submitted_for_review",
            scope: "Turnover flagged after submission",
            notes: `${TURNOVER_FLAG_SENTINEL} cancelled after submit`,
            requestedBy: "system",
            submittedAt: utcAt(TODAY_YEAR, 10, 1),
          })
          .returning();
        reg.workOrders.push(submittedAndFlagged.id);

        // (3) INCLUDED pending confirm; EXCLUDED resolved (confirmed) confirm.
        const pendingSurfaceId = await confirmSurface(M, reg, "pending");
        const confirmedSurfaceId = await confirmSurface(M, reg, "confirmed");

        // (4) INCLUDED unmatched mail; EXCLUDED matched mail.
        const unmatchedMsgId = await enrichmentLedgerEntry(M, reg, {
          outcome: "unmatched",
          subject: "Unmatched Airbnb email",
        });
        const matchedMsgId = await enrichmentLedgerEntry(M, reg, {
          outcome: "matched",
          subject: "Matched Airbnb email",
        });

        const queue = await M.triage.getTriageQueue();
        const bySource = (source: string) =>
          queue.filter((item) => item.source === source);
        const ids = new Set(queue.map((item) => item.id));
        const find = (predicate: (item: (typeof queue)[number]) => boolean) =>
          queue.filter(predicate);

        // Every source present, keyed to the rows we created.
        const reviewItem = find(
          (i) =>
            i.source === "work_order_review" &&
            i.entityRef.type === "workOrder" &&
            i.entityRef.id === submitted.id,
        );
        expect(
          reviewItem,
          "a submitted_for_review work order must appear as a work_order_review triage item",
        ).toHaveLength(1);

        expect(
          find(
            (i) =>
              i.source === "flagged_turnover" &&
              i.entityRef.type === "workOrder" &&
              i.entityRef.id === flagged.id,
          ),
          "a sync-flagged turnover must appear as a flagged_turnover triage item",
        ).toHaveLength(1);

        expect(
          find(
            (i) =>
              i.source === "pending_confirm" &&
              i.entityRef.type === "surface" &&
              i.entityRef.id === pendingSurfaceId,
          ),
          "a pending ConfirmCard surface must appear as a pending_confirm triage item",
        ).toHaveLength(1);

        expect(
          find(
            (i) =>
              i.source === "unmatched_email" &&
              i.entityRef.type === "message" &&
              i.entityRef.id === unmatchedMsgId,
          ),
          "an unmatched enrichment email must appear as an unmatched_email triage item",
        ).toHaveLength(1);

        // Exclusions — approved WO, resolved confirm, matched mail are absent.
        expect(
          queue.some(
            (i) => i.entityRef.type === "workOrder" && i.entityRef.id === toApprove.id,
          ),
          "an APPROVED work order must not appear in the triage queue",
        ).toBe(false);
        expect(
          queue.some(
            (i) => i.entityRef.type === "surface" && i.entityRef.id === confirmedSurfaceId,
          ),
          "a resolved (confirmed) confirm card must not appear in the triage queue",
        ).toBe(false);
        expect(
          queue.some(
            (i) => i.entityRef.type === "message" && i.entityRef.id === matchedMsgId,
          ),
          "a MATCHED enrichment email must not appear in the triage queue",
        ).toBe(false);

        // No double-count: the submitted+flagged order is present exactly once,
        // and as the turnover — never as a plain review item.
        const flaggedSubmissionItems = find(
          (i) => i.entityRef.type === "workOrder" && i.entityRef.id === submittedAndFlagged.id,
        );
        expect(
          flaggedSubmissionItems,
          "a submitted order carrying the sync flag must appear exactly once",
        ).toHaveLength(1);
        expect(
          flaggedSubmissionItems[0].source,
          "the submitted+flagged order must be attributed to flagged_turnover, not work_order_review",
        ).toBe("flagged_turnover");

        // Every item carries its staged agent request (AC-FN-1 / AC-FN-2).
        for (const item of [reviewItem[0], ...bySource("flagged_turnover")]) {
          if (!ids.has(item.id)) continue;
          expect(
            item.request,
            `triage item ${item.id} must carry a staged agent request`,
          ).toBeTruthy();
          expect(typeof item.request.kind).toBe("string");
        }
        expect(
          reviewItem[0].request,
          "the review item stages the approve_work_order request for its own work order",
        ).toMatchObject({ kind: "approve_work_order", workOrderId: submitted.id });
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-3 / AC-FN-4 — today timeline + month money
  // -------------------------------------------------------------------------
  describe("today timeline + month money (AC-FN-3, AC-FN-4)", () => {
    it(
      "orders the day's check-ins, checkouts and turnovers; excludes cancelled + blocks; empty day is []",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const day = TODAY_MONTH0;

        const insertBooking = async (
          values: Partial<typeof M.schema.bookings.$inferInsert> & {
            checkIn: Date;
            checkOut: Date;
            kind: "booking" | "lease" | "block";
            status: "confirmed" | "cancelled" | "completed";
          },
        ) => {
          const [row] = await M.db
            .insert(M.schema.bookings)
            .values({
              unitId: world.unit.id,
              source: "manual",
              externalRef: `sf2b-bk-${randomUUID()}`,
              ...values,
            })
            .returning();
          reg.bookings.push(row.id);
          return row;
        };

        // Arrives on the test day (check-in at 15:00).
        const arriving = await insertBooking({
          kind: "booking",
          status: "confirmed",
          guestName: "Ada Arrival",
          checkIn: utcAt(TODAY_YEAR, day, 15, 15),
          checkOut: utcAt(TODAY_YEAR, day, 20, 11),
        });
        // Departs on the test day (checkout at 11:00), arrived earlier.
        const departing = await insertBooking({
          kind: "booking",
          status: "confirmed",
          guestName: "Dan Departure",
          checkIn: utcAt(TODAY_YEAR, day, 10, 15),
          checkOut: utcAt(TODAY_YEAR, day, 15, 11),
        });
        // Cancelled arrival on the test day — excluded.
        const cancelled = await insertBooking({
          kind: "booking",
          status: "cancelled",
          guestName: "Cancy",
          checkIn: utcAt(TODAY_YEAR, day, 15, 16),
          checkOut: utcAt(TODAY_YEAR, day, 18, 11),
        });
        // Owner block starting on the test day — excluded (carries no guest).
        const block = await insertBooking({
          kind: "block",
          status: "confirmed",
          checkIn: utcAt(TODAY_YEAR, day, 15, 0),
          checkOut: utcAt(TODAY_YEAR, day, 17, 0),
        });

        // A turnover clean scheduled that day (13:00, between the two stays).
        const [turnover] = await M.db
          .insert(M.schema.workOrders)
          .values({
            unitId: world.unit.id,
            type: "cleaning",
            status: "assigned",
            scope: "Turnover between guests",
            scheduledAt: utcAt(TODAY_YEAR, day, 15, 13),
            requestedBy: "system",
          })
          .returning();
        reg.workOrders.push(turnover.id);

        const timeline = await M.dashboard.getTodayTimeline(
          utcAt(TODAY_YEAR, day, 15, 12),
        );
        const mine = timeline.filter((item) => item.unit.id === world.unit.id);

        const kindOf = (predicate: (i: (typeof mine)[number]) => boolean) =>
          mine.find(predicate);

        expect(
          kindOf(
            (i) => i.kind === "check_in" && "booking" in i && i.booking.id === arriving.id,
          ),
          "the arriving booking must appear as a check_in on its day",
        ).toBeTruthy();
        expect(
          kindOf(
            (i) => i.kind === "check_out" && "booking" in i && i.booking.id === departing.id,
          ),
          "the departing booking must appear as a check_out on its day",
        ).toBeTruthy();
        expect(
          kindOf((i) => i.kind === "turnover" && "turnover" in i && i.turnover.id === turnover.id),
          "the scheduled turnover must appear on its day",
        ).toBeTruthy();

        // Cancelled + block excluded.
        const referencedBookingIds = new Set(
          mine.flatMap((i) => ("booking" in i && i.booking ? [i.booking.id] : [])),
        );
        expect(
          referencedBookingIds.has(cancelled.id),
          "a cancelled booking must not appear on the timeline",
        ).toBe(false);
        expect(
          referencedBookingIds.has(block.id),
          "an owner block must not appear on the timeline",
        ).toBe(false);

        // Time order: checkout(11:00) → turnover(13:00) → check-in(15:00).
        const myTimes = mine.map((i) => i.at.getTime());
        const sorted = [...myTimes].sort((a, b) => a - b);
        expect(myTimes, "timeline items are returned in ascending time order").toEqual(
          sorted,
        );

        // A day with nothing scheduled returns an empty array, not an error.
        const emptyDay = await M.dashboard.getTodayTimeline(utcAt(TODAY_YEAR, day, 26, 12));
        expect(Array.isArray(emptyDay), "an empty day returns an array").toBe(true);
        expect(
          emptyDay.some((i) => i.unit.id === world.unit.id),
          "a day with no activity for the unit is empty of its rows",
        ).toBe(false);
      },
    );

    it(
      "sums recorded payouts IN vs recorded expenses OUT for the month, excluding cancelled bookings and other months",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const m = MONEY_MONTH0; // isolated month — only this test writes into it

        const insertBooking = async (
          checkInDay: number,
          status: "confirmed" | "cancelled",
          amountCents: number | null,
          monthIndex0 = m,
        ) => {
          const [row] = await M.db
            .insert(M.schema.bookings)
            .values({
              unitId: world.unit.id,
              source: "airbnb",
              externalRef: `sf2b-pay-${randomUUID()}`,
              kind: "booking",
              status,
              checkIn: utcAt(TODAY_YEAR, monthIndex0, checkInDay, 15),
              checkOut: utcAt(TODAY_YEAR, monthIndex0, checkInDay + 3, 11),
              amountCents,
            })
            .returning();
          reg.bookings.push(row.id);
          return row;
        };

        await insertBooking(5, "confirmed", 50_000); // IN
        await insertBooking(9, "cancelled", 99_999); // excluded (cancelled)
        await insertBooking(12, "confirmed", null); // no payout → contributes 0
        await insertBooking(2, "confirmed", 77_777, MONEY_MONTH0 + 1); // next month → excluded

        const [expenseIn] = await M.db
          .insert(M.schema.expenses)
          .values({
            propertyId: world.property.id,
            unitId: world.unit.id,
            category: "cleaning",
            amountCents: 8_400,
            incurredAt: utcAt(TODAY_YEAR, m, 3, 12),
          })
          .returning();
        reg.expenses.push(expenseIn.id);
        const [expenseOut] = await M.db
          .insert(M.schema.expenses)
          .values({
            propertyId: world.property.id,
            unitId: world.unit.id,
            category: "cleaning",
            amountCents: 5_000,
            incurredAt: utcAt(TODAY_YEAR, MONEY_MONTH0 + 1, 3, 12), // next month → excluded
          })
          .returning();
        reg.expenses.push(expenseOut.id);

        const money = await M.dashboard.getMonthMoney(utcAt(TODAY_YEAR, m, 10, 12));

        expect(money.year, "the summary reports the queried year").toBe(TODAY_YEAR);
        expect(money.month, "the summary reports the 1-based month").toBe(m + 1);
        expect(
          money.inCents,
          "IN is the sum of non-cancelled payouts checking in this month (cancelled + next-month excluded)",
        ).toBe(50_000);
        expect(
          money.outCents,
          "OUT is the sum of expenses incurred this month (next-month excluded)",
        ).toBe(8_400);
        expect(money.netCents, "net is in minus out").toBe(50_000 - 8_400);
        expect(
          money.basis,
          "the figure states its recorded-not-reconciled basis",
        ).toBe(M.dashboard.MONTH_MONEY_BASIS);
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-5 — activity attribution + merge + pagination
  // -------------------------------------------------------------------------
  describe("activity attribution (AC-FN-5)", () => {
    it(
      "resolves the three actor classes, merges tool/sync/enrichment events reverse-chronologically, and paginates without overlap",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);

        // Pure mapping — the attribution rule itself.
        expect(M.activity.actorClassFor("owner_via_agent")).toBe("owner_initiated");
        expect(M.activity.actorClassFor("contractor")).toBe("agent_executed");
        expect(M.activity.actorClassFor("guest")).toBe("agent_executed");
        expect(M.activity.actorClassFor("system")).toBe("system");

        // Newest-in-the-world timestamps so these rows sit at the top of the
        // global reverse-chron feed and land on page 1 deterministically.
        const at = (day: number, hour: number) =>
          utcAt(ACTIVITY_YEAR, 11, day, hour); // December 2031

        const inv = async (
          actor: "owner_via_agent" | "contractor" | "guest" | "system",
          toolName: string,
          createdAt: Date,
        ) => {
          const [row] = await M.db
            .insert(M.schema.toolInvocations)
            .values({
              actor,
              toolName,
              args: {},
              result: { ok: true, outcome: `${toolName} ran` },
              entityRefs: { unitId: world.unit.id },
              createdAt,
            })
            .returning();
          reg.toolInvocations.push(row.id);
          return row;
        };

        const t1 = await inv("owner_via_agent", "approve_work_order", at(31, 10));
        const t2 = await inv("contractor", "submit_for_review", at(31, 9));
        const t3 = await inv("guest", "report_a_problem", at(31, 8));
        const t4 = await inv("system", "sync_calendar", at(31, 7));

        // A sync system event (requested_by=system work order) merged in.
        const [syncWo] = await M.db
          .insert(M.schema.workOrders)
          .values({
            unitId: world.unit.id,
            type: "cleaning",
            status: "requested",
            scope: "Sync-created turnover",
            requestedBy: "system",
            createdAt: at(30, 12),
          })
          .returning();
        reg.workOrders.push(syncWo.id);

        // An enrichment system event merged in.
        const enrichMsgId = await enrichmentLedgerEntry(M, reg, {
          outcome: "unmatched",
          subject: "Activity-feed enrichment event",
          createdAt: at(29, 12),
        });

        const page = await M.activity.getActivityFeed({ limit: 25 });
        const byId = new Map(page.entries.map((e) => [e.id, e]));

        // Attribution — each entry resolves to the right actor class.
        expect(byId.get(t1.id)?.actorClass, "owner_via_agent → owner_initiated").toBe(
          "owner_initiated",
        );
        expect(byId.get(t2.id)?.actorClass, "contractor → agent_executed").toBe(
          "agent_executed",
        );
        expect(byId.get(t3.id)?.actorClass, "guest → agent_executed").toBe(
          "agent_executed",
        );
        expect(byId.get(t4.id)?.actorClass, "system tool call → system").toBe("system");

        // Merge — the sync + enrichment system events appear with their source.
        expect(byId.get(syncWo.id)?.source, "the sync work order merges as a sync event").toBe(
          "sync",
        );
        expect(byId.get(syncWo.id)?.actorClass).toBe("system");
        expect(
          byId.get(enrichMsgId)?.source,
          "the enrichment ledger entry merges as an enrichment event",
        ).toBe("enrichment");
        expect(byId.get(enrichMsgId)?.actorClass).toBe("system");

        // Reverse-chronological — our six events, newest first, in insert order.
        const mineInOrder = page.entries
          .filter((e) => [t1.id, t2.id, t3.id, t4.id, syncWo.id, enrichMsgId].includes(e.id))
          .map((e) => e.id);
        expect(
          mineInOrder,
          "the merged feed is reverse-chronological across all three sources",
        ).toEqual([t1.id, t2.id, t3.id, t4.id, syncWo.id, enrichMsgId]);

        // Pagination — stable and non-overlapping. Our four tool invocations are
        // the four newest events in the world, so page-1 (limit 2) is [t1,t2] and
        // page-2 is [t3,t4], with no id shared across pages.
        const p1 = await M.activity.getActivityFeed({ limit: 2 });
        expect(p1.entries.map((e) => e.id), "page 1 is the two newest events").toEqual([
          t1.id,
          t2.id,
        ]);
        expect(p1.nextCursor, "a non-final page carries a next cursor").toBeTruthy();
        const p2 = await M.activity.getActivityFeed({ limit: 2, cursor: p1.nextCursor });
        expect(p2.entries.map((e) => e.id), "page 2 continues strictly after page 1").toEqual([
          t3.id,
          t4.id,
        ]);
        const overlap = p1.entries
          .map((e) => e.id)
          .filter((id) => p2.entries.some((e) => e.id === id));
        expect(overlap, "no id appears on two pages").toHaveLength(0);
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-6 — the D10 edit window (both boundaries) + submit-gate on resubmit
  // -------------------------------------------------------------------------
  describe("work-order edit window (AC-FN-6 / D10)", () => {
    it(
      "reopens a submitted order BEFORE its due time; refuses past-due and approved server-side; a reopened order still clears the submit gate",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const tmpl = await buildTemplate(M, reg);

        // The "now" the window is evaluated against — fixed for determinism.
        const now = utcAt(TODAY_YEAR, MONEY_MONTH0, 15, 12);
        const future = utcAt(TODAY_YEAR, MONEY_MONTH0, 16, 12); // due tomorrow
        const past = utcAt(TODAY_YEAR, MONEY_MONTH0, 14, 12); // due yesterday

        // INSIDE the window — due in the future.
        const inWindow = await submittedWorkOrder(M, reg, {
          unitId: world.unit.id,
          contactId: world.contact.id,
          templateId: tmpl.templateId,
          steps: tmpl.steps,
          scheduledAt: future,
        });
        expect(
          M.workOrder.isWorkOrderEditable(inWindow, now),
          "a submitted order due in the future is editable",
        ).toBe(true);
        const reopened = await M.workOrder.reopenSubmittedWorkOrder(inWindow.id, now);
        expect(
          reopened.status,
          "reopening within the window returns the order to needs_revision (checklist reopened)",
        ).toBe("needs_revision");

        // The reopened order still passes back through THE SUBMIT GATE. Drop a
        // required step's evidence → resubmission is refused exactly as first time.
        const photoStep = tmpl.steps.find((s) => s.requiresPhoto)!;
        await M.db
          .delete(M.schema.workOrderStepCompletions)
          .where(
            and(
              eq(M.schema.workOrderStepCompletions.workOrderId, inWindow.id),
              eq(M.schema.workOrderStepCompletions.stepId, photoStep.id),
            ),
          );
        await expect(
          M.workOrder.submitForReview(inWindow.id),
          "a revision missing a required step is rejected by the same submit gate",
        ).rejects.toMatchObject({
          name: "WorkOrderServiceError",
          code: "SUBMIT_GATE_UNMET",
        });
        // Re-record the evidence → the gate opens and it resubmits.
        await M.workOrder.recordStepCompletion({
          workOrderId: inWindow.id,
          stepId: photoStep.id,
          photoUrls: ["https://blob.vercel-storage.com/sf2b-redo.jpg"],
        });
        const resubmitted = await M.workOrder.submitForReview(inWindow.id);
        expect(
          resubmitted.status,
          "a complete revision resubmits through the same gate",
        ).toBe("submitted_for_review");

        // OUTSIDE the window — past due. Refused SERVER-SIDE.
        const pastDue = await submittedWorkOrder(M, reg, {
          unitId: world.unit.id,
          contactId: world.contact.id,
          templateId: tmpl.templateId,
          steps: tmpl.steps,
          scheduledAt: past,
        });
        expect(
          M.workOrder.isWorkOrderEditable(pastDue, now),
          "a past-due submitted order is not editable",
        ).toBe(false);
        await expect(
          M.workOrder.reopenSubmittedWorkOrder(pastDue.id, now),
          "reopening a past-due order is refused server-side",
        ).rejects.toMatchObject({
          name: "WorkOrderServiceError",
          code: "EDIT_WINDOW_CLOSED",
        });

        // OUTSIDE the window — already approved. Refused server-side.
        const toApprove = await submittedWorkOrder(M, reg, {
          unitId: world.unit.id,
          contactId: world.contact.id,
          templateId: tmpl.templateId,
          steps: tmpl.steps,
          scheduledAt: future,
        });
        const { workOrder: approved, expense } = await M.workOrder.approveWorkOrder({
          workOrderId: toApprove.id,
          costCents: 12_000,
        });
        reg.expenses.push(expense.id);
        expect(
          M.workOrder.isWorkOrderEditable(approved, now),
          "an approved order is past the reviewable point and not editable",
        ).toBe(false);
        await expect(
          M.workOrder.reopenSubmittedWorkOrder(toApprove.id, now),
          "reopening an approved order is refused server-side",
        ).rejects.toMatchObject({
          name: "WorkOrderServiceError",
          code: "INVALID_TRANSITION",
        });

        // AC-UI-7 — the contractor affordance's derived state is DRIVEN BY the
        // same predicate as the server refusal above, so the UI can only ever be
        // enabled when the reopen would actually succeed (never present-but-failing).
        const { reviseAffordance } = M.editWindow;
        expect(
          reviseAffordance({ status: "submitted_for_review", scheduledAt: future }, now),
          "inside the window → affordance present + enabled, no reason",
        ).toEqual({ visible: true, editable: true, closedReason: null });
        expect(
          reviseAffordance({ status: "submitted_for_review", scheduledAt: past }, now),
          "past due → present but disabled with the past-due reason",
        ).toEqual({
          visible: true,
          editable: false,
          closedReason: "Editing closed — past the due time",
        });
        expect(
          reviseAffordance({ status: "approved", scheduledAt: future }, now),
          "approved → present but disabled with the approved reason",
        ).toEqual({
          visible: true,
          editable: false,
          closedReason: "Approved — no longer editable",
        });
        expect(
          reviseAffordance({ status: "in_progress", scheduledAt: future }, now).visible,
          "a job still being worked shows no revise affordance (its live checklist is the edit path)",
        ).toBe(false);
      },
    );
  });
});

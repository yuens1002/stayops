/**
 * Track B / D10 — service invariants against the seeded dev DB.
 *
 * Covers AC-TST-1 (dedicated FAILING-PATH assertions for the submit gate,
 * needs_revision note requirement, expense mirror, and synced-immutability)
 * plus AC-FN-1..AC-FN-5:
 *
 *   AC-FN-1  property/unit CRUD round-trips + rotateIcalExportToken revokes
 *            the old token value.
 *   AC-FN-2  manual booking authority (three kinds, lease rent gate, block
 *            forbids guest fields) + synced-row immutability with the
 *            annotation-field exception.
 *   AC-FN-3  work-order status machine: THE submit gate, needs_revision note
 *            requirement + checklist reopen, approve → mirrored expenses row.
 *   AC-FN-4  supporting services: routine visit never spawns a work order,
 *            maintenance due-window computation, direct-message create +
 *            externalRef idempotency.
 *   AC-FN-5  token issue/verify/expiry/revoke — all fail closed, contact
 *            scope resolves only the holder's own entities.
 *
 * DB hygiene (same contract as tests/seed.test.ts): load `.env.local` via
 * @next/env the way the app / seed script do (development mode), self-skip
 * cleanly when DATABASE_URL is missing, and delete EVERY row created here in
 * an afterAll keyed by the ids the tests made — the seeded world is intact
 * when the suite ends. Only rows this file inserts are touched.
 *
 * lib/db constructs the Neon driver from process.env.DATABASE_URL at import
 * time, so — like seed.test.ts — this file statically imports nothing that
 * touches the DB; every service/db module is loaded via dynamic import inside
 * the guarded describe, AFTER the env block below has run.
 */
import { randomUUID } from "node:crypto";

import { loadEnvConfig } from "@next/env";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// vitest sets NODE_ENV=test, and @next/env deliberately skips `.env.local` in
// test mode — but this suite must hit the same dev Neon branch the app and
// seed script use, so load env the way they do (development mode), then
// restore NODE_ENV for the rest of the run. (Pattern copied from seed.test.ts.)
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
    "[tests/services.test.ts] DATABASE_URL is not set (expected in .env.local) — " +
      "skipping service-invariant tests (AC-TST-1, AC-FN-1..5). Point DATABASE_URL " +
      "at the seeded dev Neon branch and re-run `npm test` to execute them.",
  );
}

const describeDb = databaseUrl ? describe : describe.skip;

// Neon HTTP round-trips per query and these tests chain many; give headroom.
const DB_TEST_TIMEOUT_MS = 30_000;

const DAY_MS = 86_400_000;
const daysFromNow = (n: number): Date => new Date(Date.now() + n * DAY_MS);
function monthsAgo(n: number): Date {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - n);
  return d;
}

// ---------------------------------------------------------------------------
// Module loading + cleanup registry
// ---------------------------------------------------------------------------

async function loadModules() {
  const [
    dbMod,
    schema,
    property,
    booking,
    workOrder,
    contact,
    routine,
    maintenance,
    message,
    tokens,
  ] = await Promise.all([
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("@/lib/services/propertyService"),
    import("@/lib/services/bookingService"),
    import("@/lib/services/workOrderService"),
    import("@/lib/services/contactService"),
    import("@/lib/services/routineService"),
    import("@/lib/services/maintenanceService"),
    import("@/lib/services/messageService"),
    import("@/lib/tokens"),
  ]);
  return {
    db: dbMod.db,
    schema,
    property,
    booking,
    workOrder,
    contact,
    routine,
    maintenance,
    message,
    tokens,
  };
}

type Modules = Awaited<ReturnType<typeof loadModules>>;

/** Ids created by the tests, deleted in afterAll in FK-safe (child→parent) order. */
type Registry = {
  expenses: string[];
  workOrders: string[];
  workflowTemplates: string[];
  routineSeries: string[];
  maintenanceSchedules: string[];
  conversations: string[];
  bookings: string[];
  contacts: string[];
  units: string[];
  properties: string[];
};

function newRegistry(): Registry {
  return {
    expenses: [],
    workOrders: [],
    workflowTemplates: [],
    routineSeries: [],
    maintenanceSchedules: [],
    conversations: [],
    bookings: [],
    contacts: [],
    units: [],
    properties: [],
  };
}

/**
 * Delete every tracked row. Order matters: children before parents. Cascades
 * cover the rows this file never tracks (step completions ← work orders,
 * template steps ← templates, routine visits ← series, messages ←
 * conversations, guest sessions ← bookings, contact tokens ← contacts).
 */
async function cleanupRegistry(M: Modules, reg: Registry): Promise<void> {
  const s = M.schema;
  const steps: [string[], { id: unknown }][] = [
    [reg.expenses, s.expenses],
    [reg.workOrders, s.workOrders],
    [reg.workflowTemplates, s.workflowTemplates],
    [reg.routineSeries, s.routineSeries],
    [reg.maintenanceSchedules, s.maintenanceSchedules],
    [reg.conversations, s.conversations],
    [reg.bookings, s.bookings],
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
// Fixture builders (DRY — every test composes from these)
// ---------------------------------------------------------------------------

type World = {
  property: Awaited<ReturnType<Modules["property"]["createProperty"]>>;
  unit: Awaited<ReturnType<Modules["property"]["createUnit"]>>;
  contact: Awaited<ReturnType<Modules["contact"]["createContact"]>>;
};

async function buildWorld(M: Modules, reg: Registry): Promise<World> {
  const tag = randomUUID().slice(0, 8);
  const property = await M.property.createProperty({
    name: `TB10 Property ${tag}`,
    address: `${tag} Test Street`,
  });
  reg.properties.push(property.id);
  const unit = await M.property.createUnit({
    propertyId: property.id,
    label: `TB10 Unit ${tag}`,
    unitType: "whole_property",
    rates: [{ rateType: "per_night", amountCents: 12_000 }],
    maxGuests: 4,
  });
  reg.units.push(unit.id);
  const contact = await M.contact.createContact({
    name: `TB10 Cleaner ${tag}`,
    type: "cleaner",
  });
  reg.contacts.push(contact.id);
  return { property, unit, contact };
}

type Template = {
  templateId: string;
  steps: Awaited<ReturnType<Modules["workOrder"]["getWorkOrderChecklist"]>>["steps"];
};

/** A cleaning template with one photo step, one note step, one stock step. */
async function buildTemplate(M: Modules, reg: Registry): Promise<Template> {
  const [tmpl] = await M.db
    .insert(M.schema.workflowTemplates)
    .values({ name: `TB10 Turnover ${randomUUID().slice(0, 8)}`, type: "cleaning" })
    .returning();
  reg.workflowTemplates.push(tmpl.id);
  const steps = await M.db
    .insert(M.schema.workflowTemplateSteps)
    .values([
      { templateId: tmpl.id, order: 1, label: "Photo the kitchen", requiresPhoto: true },
      { templateId: tmpl.id, order: 2, label: "Note overall condition", requiresNote: true },
      {
        templateId: tmpl.id,
        order: 3,
        label: "Check supply levels",
        stockItems: ["paper_towels", "dish_soap"],
      },
    ])
    .returning();
  return { templateId: tmpl.id, steps };
}

/** Drive a fresh work order to `in_progress`: create → assign → accept → start. */
async function inProgressWorkOrder(
  M: Modules,
  reg: Registry,
  args: { unitId: string; contactId: string; templateId: string },
) {
  const wo = await M.workOrder.createWorkOrder({
    unitId: args.unitId,
    type: "cleaning",
    scope: "Standard turnover clean",
    workflowTemplateId: args.templateId,
  });
  reg.workOrders.push(wo.id);
  await M.workOrder.assignWorkOrder(wo.id, args.contactId);
  await M.workOrder.acceptWorkOrder(wo.id);
  return M.workOrder.startWorkOrder(wo.id);
}

/** Record a completion satisfying whatever the given template step requires. */
async function completeStep(
  M: Modules,
  workOrderId: string,
  step: Template["steps"][number],
) {
  const input: Parameters<Modules["workOrder"]["recordStepCompletion"]>[0] = {
    workOrderId,
    stepId: step.id,
  };
  if (step.requiresPhoto)
    input.photoUrls = ["https://blob.vercel-storage.com/tb10-evidence.jpg"];
  if (step.requiresNote) input.note = "Everything spotless.";
  if (step.stockItems?.length) {
    input.stockLevels = Object.fromEntries(
      step.stockItems.map((item) => [item, "stocked" as const]),
    );
  }
  return M.workOrder.recordStepCompletion(input);
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describeDb("Track B service invariants (seeded dev DB)", () => {
  let M: Modules;
  const reg = newRegistry();

  beforeAll(async () => {
    M = await loadModules();
  }, DB_TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (M) await cleanupRegistry(M, reg);
  }, DB_TEST_TIMEOUT_MS);

  // -------------------------------------------------------------------------
  // AC-FN-3 / AC-TST-1 — work-order status machine + submit gate
  // -------------------------------------------------------------------------
  describe("work-order status machine + submit gate (AC-FN-3, AC-TST-1)", () => {
    it(
      "per-step gate rejects a required step recorded without its evidence",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const tmpl = await buildTemplate(M, reg);
        const wo = await inProgressWorkOrder(M, reg, {
          unitId: world.unit.id,
          contactId: world.contact.id,
          templateId: tmpl.templateId,
        });
        const photoStep = tmpl.steps.find((s) => s.requiresPhoto)!;
        // FAILING PATH: a requires_photo step recorded with no photo is refused.
        await expect(
          M.workOrder.recordStepCompletion({
            workOrderId: wo.id,
            stepId: photoStep.id,
          }),
          "recording a requires_photo step without a photo must throw STEP_REQUIREMENTS_UNMET",
        ).rejects.toMatchObject({
          name: "WorkOrderServiceError",
          code: "STEP_REQUIREMENTS_UNMET",
        });
      },
    );

    it(
      "REJECTS submitForReview while any required step lacks its completion, then admits it once all are complete",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const tmpl = await buildTemplate(M, reg);
        const wo = await inProgressWorkOrder(M, reg, {
          unitId: world.unit.id,
          contactId: world.contact.id,
          templateId: tmpl.templateId,
        });

        // FAILING PATH 1: no completions at all — the gate is closed.
        await expect(
          M.workOrder.submitForReview(wo.id),
          "submit must be REJECTED server-side while every required step is incomplete",
        ).rejects.toMatchObject({
          name: "WorkOrderServiceError",
          code: "SUBMIT_GATE_UNMET",
        });

        // Complete two of three required steps — gate is still closed.
        await completeStep(M, wo.id, tmpl.steps[0]);
        await completeStep(M, wo.id, tmpl.steps[1]);
        // FAILING PATH 2: one required (stock) step still outstanding.
        await expect(
          M.workOrder.submitForReview(wo.id),
          "submit must still be REJECTED while the stock step lacks its completion",
        ).rejects.toMatchObject({ code: "SUBMIT_GATE_UNMET" });

        // Complete the final required step — the gate opens.
        await completeStep(M, wo.id, tmpl.steps[2]);
        const submitted = await M.workOrder.submitForReview(wo.id);
        expect(
          submitted.status,
          "once every required step is complete the work order reaches submitted_for_review",
        ).toBe("submitted_for_review");
        expect(
          submitted.submittedAt,
          "reaching submitted_for_review stamps submitted_at",
        ).not.toBeNull();
      },
    );

    it(
      "needs_revision requires a non-empty note and reopens the checklist for rework",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const tmpl = await buildTemplate(M, reg);
        const wo = await inProgressWorkOrder(M, reg, {
          unitId: world.unit.id,
          contactId: world.contact.id,
          templateId: tmpl.templateId,
        });
        for (const step of tmpl.steps) await completeStep(M, wo.id, step);
        await M.workOrder.submitForReview(wo.id);

        // While submitted_for_review the checklist is CLOSED to edits.
        await expect(
          completeStep(M, wo.id, tmpl.steps[0]),
          "step recording must be closed while the work order is under review",
        ).rejects.toMatchObject({ code: "STEP_RECORDING_CLOSED" });

        // FAILING PATH: needs_revision demands a non-empty review note.
        await expect(
          M.workOrder.requestChanges(wo.id, ""),
          "requestChanges with an empty note must throw REVIEW_NOTE_REQUIRED",
        ).rejects.toMatchObject({
          name: "WorkOrderServiceError",
          code: "REVIEW_NOTE_REQUIRED",
        });
        await expect(
          M.workOrder.requestChanges(wo.id, "   "),
          "requestChanges with a whitespace-only note must throw REVIEW_NOTE_REQUIRED",
        ).rejects.toMatchObject({ code: "REVIEW_NOTE_REQUIRED" });

        // A real note transitions to needs_revision and pins the note.
        const note = "Please retake the kitchen photo — it is blurry.";
        const revised = await M.workOrder.requestChanges(wo.id, note);
        expect(revised.status, "a non-empty note transitions to needs_revision").toBe(
          "needs_revision",
        );
        expect(revised.reviewNote, "the owner's request-changes note is persisted").toBe(
          note,
        );

        // REOPENED: recording is permitted again in needs_revision (the exact
        // state that was closed a moment ago), and resubmission passes the gate.
        const reworked = await completeStep(M, wo.id, tmpl.steps[0]);
        expect(
          reworked.workOrderId,
          "needs_revision reopens the checklist so completions can be re-recorded",
        ).toBe(wo.id);
        const resubmitted = await M.workOrder.submitForReview(wo.id);
        expect(
          resubmitted.status,
          "a reworked-and-complete job resubmits through the same gate",
        ).toBe("submitted_for_review");
      },
    );

    it(
      "approve mirrors the approved cost into an expenses row with the right amount + refs",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const tmpl = await buildTemplate(M, reg);
        const wo = await inProgressWorkOrder(M, reg, {
          unitId: world.unit.id,
          contactId: world.contact.id,
          templateId: tmpl.templateId,
        });
        for (const step of tmpl.steps) await completeStep(M, wo.id, step);
        await M.workOrder.submitForReview(wo.id);

        const costCents = 18_750;
        const { workOrder, expense } = await M.workOrder.approveWorkOrder({
          workOrderId: wo.id,
          costCents,
          expenseNotes: "Turnover clean",
        });
        reg.expenses.push(expense.id);

        expect(workOrder.status, "approval moves the work order to approved").toBe(
          "approved",
        );
        expect(workOrder.costCents, "approval records the approved cost").toBe(costCents);
        expect(workOrder.approvedAt, "approval stamps approved_at").not.toBeNull();

        // The mirrored row must actually exist in `expenses` (reporting SoT).
        const rows = await M.db
          .select()
          .from(M.schema.expenses)
          .where(eq(M.schema.expenses.workOrderId, wo.id));
        expect(
          rows.length,
          "approval must write exactly one mirrored expenses row for the work order",
        ).toBe(1);
        expect(rows[0].amountCents, "mirrored expense amount equals the approved cost").toBe(
          costCents,
        );
        expect(rows[0].unitId, "mirrored expense is scoped to the work order's unit").toBe(
          world.unit.id,
        );
        expect(
          rows[0].propertyId,
          "mirrored expense carries the unit's property for reporting rollups",
        ).toBe(world.property.id);
        expect(rows[0].category, "mirrored expense category is the work-order type").toBe(
          "cleaning",
        );
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-2 — booking authority + manual create
  // -------------------------------------------------------------------------
  describe("booking authority + manual create (AC-FN-2)", () => {
    it(
      "manual create works for all three kinds; lease requires monthly rent; block forbids guest fields",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const dates = { checkIn: daysFromNow(10), checkOut: daysFromNow(13) };

        const shortStay = await M.booking.createManualBooking({
          kind: "booking",
          unitId: world.unit.id,
          guestName: "Alex Guest",
          ...dates,
        });
        reg.bookings.push(shortStay.id);
        expect(shortStay.source, "manual create always stamps source=manual").toBe("manual");
        expect(shortStay.kind).toBe("booking");

        const lease = await M.booking.createManualBooking({
          kind: "lease",
          unitId: world.unit.id,
          monthlyRentCents: 250_000,
          ...dates,
        });
        reg.bookings.push(lease.id);
        expect(lease.monthlyRentCents, "a lease records its monthly rent").toBe(250_000);

        // FAILING PATH: kind=lease without monthly rent is rejected at the boundary.
        await expect(
          M.booking.createManualBooking({
            kind: "lease",
            unitId: world.unit.id,
            ...dates,
          } as Parameters<Modules["booking"]["createManualBooking"]>[0]),
          "a lease without monthlyRentCents must be rejected",
        ).rejects.toThrow();

        const block = await M.booking.createManualBooking({
          kind: "block",
          unitId: world.unit.id,
          ...dates,
        });
        reg.bookings.push(block.id);
        expect(block.kind, "an owner date-block is a kind=block row").toBe("block");

        // FAILING PATH: a block carrying guest fields is rejected (strict schema).
        await expect(
          M.booking.createManualBooking({
            kind: "block",
            unitId: world.unit.id,
            guestName: "Not Allowed",
            ...dates,
          } as Parameters<Modules["booking"]["createManualBooking"]>[0]),
          "a kind=block with guest contact fields must be rejected",
        ).rejects.toThrow();
      },
    );

    it(
      "synced (source!=manual) rows: dates/status immutable in-app, annotation fields writable",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const [synced] = await M.db
          .insert(M.schema.bookings)
          .values({
            unitId: world.unit.id,
            source: "airbnb",
            kind: "booking",
            externalRef: `airbnb-${randomUUID()}`,
            checkIn: daysFromNow(20),
            checkOut: daysFromNow(24),
            status: "confirmed",
          })
          .returning();
        reg.bookings.push(synced.id);

        // FAILING PATH: mutating a synced row's dates throws.
        await expect(
          M.booking.updateManualBookingDates(synced.id, {
            checkIn: daysFromNow(21),
            checkOut: daysFromNow(25),
          }),
          "rescheduling a platform-synced booking must throw BookingAuthorityError",
        ).rejects.toMatchObject({ name: "BookingAuthorityError" });

        // FAILING PATH: cancelling (status mutation) a synced row throws.
        await expect(
          M.booking.cancelManualBooking(synced.id),
          "cancelling a platform-synced booking in-app must throw BookingAuthorityError",
        ).rejects.toMatchObject({ name: "BookingAuthorityError" });

        // SUCCESS on the SAME row: annotation fields are the authority exception.
        const annotated = await M.booking.annotateBooking(synced.id, {
          guestName: "Jamie Traveler",
          guestEmail: "jamie@example.com",
          amountCents: 42_000,
        });
        expect(annotated.guestName, "guest contact annotates onto a synced row").toBe(
          "Jamie Traveler",
        );
        expect(annotated.amountCents, "payout annotates onto a synced row").toBe(42_000);
        expect(
          annotated.checkIn.getTime(),
          "annotation must not disturb the platform-owned dates",
        ).toBe(synced.checkIn.getTime());
        expect(annotated.status, "annotation must not disturb the platform-owned status").toBe(
          "confirmed",
        );
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-5 — tokens: issue / verify / expiry / revoke fail closed
  // -------------------------------------------------------------------------
  describe("tokens fail closed (AC-FN-5)", () => {
    it(
      "guest token verifies to its booking; malformed, expired, and cancelled-booking tokens fail closed",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const booking = await M.booking.createManualBooking({
          kind: "booking",
          unitId: world.unit.id,
          guestName: "Sam Stayer",
          checkIn: daysFromNow(5),
          checkOut: daysFromNow(9),
        });
        reg.bookings.push(booking.id);

        const { token } = await M.tokens.issueGuestToken(booking.id);
        const resolved = await M.tokens.verifyGuestToken(token);
        expect(
          resolved?.booking.id,
          "a live guest token verifies back to its own booking",
        ).toBe(booking.id);

        expect(
          await M.tokens.verifyGuestToken("not-a-real-token"),
          "a malformed guest token verifies to null (fail closed)",
        ).toBeNull();

        const { token: expiredToken } = await M.tokens.issueGuestToken(booking.id, {
          expiresAt: new Date(Date.now() - 1_000),
        });
        expect(
          await M.tokens.verifyGuestToken(expiredToken),
          "an expired guest token verifies to null (fail closed)",
        ).toBeNull();

        // Cancelling the booking kills its live concierge token.
        await M.booking.cancelManualBooking(booking.id);
        expect(
          await M.tokens.verifyGuestToken(token),
          "a token for a cancelled booking verifies to null (fail closed)",
        ).toBeNull();
      },
    );

    it(
      "contact token verifies + resolves only its own entities; revoke, re-revoke, expiry, malformed all fail closed",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const { token, contactToken } = await M.tokens.issueContactToken(
          world.contact.id,
        );

        const verified = await M.tokens.verifyContactToken(token);
        expect(
          verified?.contact.id,
          "a live contact token verifies to its contact identity",
        ).toBe(world.contact.id);

        // Scope: a work order assigned to this contact resolves; a foreign
        // contact cannot deep-link to it.
        const wo = await M.workOrder.createWorkOrder({
          unitId: world.unit.id,
          type: "cleaning",
          scope: "Scoped job",
        });
        reg.workOrders.push(wo.id);
        await M.workOrder.assignWorkOrder(wo.id, world.contact.id);

        const resolution = await M.tokens.resolveContactToken(token);
        expect(
          resolution?.workOrders.map((w) => w.id),
          "contact resolution surfaces the holder's OWN work order",
        ).toContain(wo.id);

        const otherContact = await M.contact.createContact({
          name: `TB10 Other ${randomUUID().slice(0, 8)}`,
          type: "maintenance",
        });
        reg.contacts.push(otherContact.id);
        expect(
          await M.tokens.getContactWorkOrder(otherContact.id, wo.id),
          "a foreign contact must not resolve someone else's work order (fail closed)",
        ).toBeNull();

        // Revocation wins.
        expect(
          await M.tokens.revokeContactToken(contactToken.id),
          "the first revoke reports it performed the revocation",
        ).toBe(true);
        expect(
          await M.tokens.verifyContactToken(token),
          "a revoked contact token verifies to null (fail closed)",
        ).toBeNull();
        expect(
          await M.tokens.revokeContactToken(contactToken.id),
          "re-revoking an already-revoked token is idempotent (returns false)",
        ).toBe(false);

        // Expiry backstop + malformed.
        const { token: expiredToken } = await M.tokens.issueContactToken(
          world.contact.id,
          { expiresAt: new Date(Date.now() - 1_000) },
        );
        expect(
          await M.tokens.verifyContactToken(expiredToken),
          "a contact token past its expiry backstop fails closed",
        ).toBeNull();
        expect(
          await M.tokens.verifyContactToken("ct_short"),
          "a malformed contact token fails closed",
        ).toBeNull();
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-1 — property/unit CRUD + iCal export-token rotation
  // -------------------------------------------------------------------------
  describe("property/unit CRUD + ical token rotation (AC-FN-1)", () => {
    it(
      "CRUD round-trips, and rotateIcalExportToken changes the token so the old value no longer resolves",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const tag = randomUUID().slice(0, 8);
        const property = await M.property.createProperty({
          name: `TB10 CRUD Prop ${tag}`,
          address: `${tag} CRUD Ave`,
        });
        reg.properties.push(property.id);

        const fetchedProperty = await M.property.getProperty(property.id);
        expect(fetchedProperty?.name, "createProperty round-trips through getProperty").toBe(
          property.name,
        );

        const renamed = await M.property.updateProperty(property.id, {
          name: `${property.name} (renamed)`,
        });
        expect(renamed.name, "updateProperty persists the new name").toBe(
          `${property.name} (renamed)`,
        );

        const unit = await M.property.createUnit({
          propertyId: property.id,
          label: `TB10 CRUD Unit ${tag}`,
          unitType: "adu",
          rates: [{ rateType: "per_night", amountCents: 9_500 }],
          maxGuests: 2,
        });
        reg.units.push(unit.id);

        const fetchedUnit = await M.property.getUnit(unit.id);
        expect(fetchedUnit?.label, "createUnit round-trips through getUnit").toBe(unit.label);

        const relabeled = await M.property.updateUnit(unit.id, { label: "Relabeled Unit" });
        expect(relabeled.label, "updateUnit persists the new label").toBe("Relabeled Unit");
        // An update that omits `rates` must NOT wipe the typed rate collection
        // (guards the partial()-over-default() footgun on the rates field).
        expect(
          relabeled.rates,
          "updateUnit must leave rates untouched when the patch omits them",
        ).toEqual([{ rateType: "per_night", amountCents: 9_500 }]);

        // Token rotation IS revocation of the old export-feed URL.
        const oldToken = unit.icalExportToken;
        const byOld = await M.property.getUnitByIcalExportToken(oldToken);
        expect(byOld?.id, "the original export token resolves to its unit").toBe(unit.id);

        const newToken = await M.property.rotateIcalExportToken(unit.id);
        expect(newToken, "rotation mints a different token value").not.toBe(oldToken);
        expect(
          await M.property.getUnitByIcalExportToken(oldToken),
          "the OLD token value no longer resolves after rotation (feed URL is dead)",
        ).toBeNull();
        expect(
          (await M.property.getUnitByIcalExportToken(newToken))?.id,
          "the NEW token value resolves to the same unit",
        ).toBe(unit.id);
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-4 — supporting services
  // -------------------------------------------------------------------------
  describe("supporting services (AC-FN-4)", () => {
    it(
      "routine visit logging never creates a work order",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const series = await M.routine.createRoutineSeries({
          propertyId: world.property.id,
          contactId: world.contact.id,
          title: "Pool service",
          cadence: "Monthly retainer",
          visitsPerMonth: 2,
          monthlyCostCents: 40_000,
        });
        reg.routineSeries.push(series.id);

        const before = await M.db
          .select()
          .from(M.schema.workOrders)
          .where(eq(M.schema.workOrders.contactId, world.contact.id));

        const visit = await M.routine.logRoutineVisit({
          seriesId: series.id,
          visitedAt: new Date(),
          note: "Skimmed and balanced.",
        });
        expect(visit.seriesId, "logRoutineVisit writes a routine_visits row").toBe(series.id);

        const after = await M.db
          .select()
          .from(M.schema.workOrders)
          .where(eq(M.schema.workOrders.contactId, world.contact.id));
        expect(
          after.length,
          "logging a routine visit must NOT create any work order",
        ).toBe(before.length);
      },
    );

    it(
      "maintenance due-computation returns items due within the turnover window (and only those)",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const overdue = await M.maintenance.createMaintenanceSchedule({
          unitId: world.unit.id,
          label: "HVAC filter",
          cadence: "quarterly",
          lastDoneAt: monthsAgo(6), // next due ~3 months ago → due now
        });
        reg.maintenanceSchedules.push(overdue.id);
        const notDue = await M.maintenance.createMaintenanceSchedule({
          unitId: world.unit.id,
          label: "Roof inspection",
          cadence: "annual",
          lastDoneAt: new Date(), // next due ~1 year out → not due now
        });
        reg.maintenanceSchedules.push(notDue.id);
        const neverDone = await M.maintenance.createMaintenanceSchedule({
          unitId: world.unit.id,
          label: "Smoke detector test",
          cadence: "monthly", // no lastDoneAt → always folds in
        });
        reg.maintenanceSchedules.push(neverDone.id);

        const due = await M.maintenance.listDueMaintenanceItems({
          unitId: world.unit.id,
          dueBy: new Date(),
        });
        const dueIds = due.map((d) => d.schedule.id);
        expect(dueIds, "an overdue schedule is folded into the window").toContain(overdue.id);
        expect(dueIds, "a never-done schedule is always folded in").toContain(neverDone.id);
        expect(dueIds, "a not-yet-due schedule is excluded from the window").not.toContain(
          notDue.id,
        );
      },
    );

    it(
      "direct-message send creates a kind=direct conversation and is idempotent on externalRef",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const world = await buildWorld(M, reg);
        const externalRef = `gmail-${randomUUID()}`;

        const first = await M.message.sendDirectMessage({
          subjectType: "contractor",
          subjectRef: world.contact.id,
          role: "user",
          content: { text: "Are you free Tuesday?" },
          externalRef,
        });
        reg.conversations.push(first.conversation.id);
        expect(first.created, "the first send creates a message").toBe(true);
        expect(first.conversation.kind, "the thread is a kind=direct conversation").toBe(
          "direct",
        );

        const duplicate = await M.message.sendDirectMessage({
          subjectType: "contractor",
          subjectRef: world.contact.id,
          role: "user",
          content: { text: "Are you free Tuesday? (resend)" },
          externalRef,
        });
        expect(
          duplicate.created,
          "a resend with the same externalRef is suppressed (idempotent)",
        ).toBe(false);
        expect(
          duplicate.message.id,
          "the idempotent resend returns the ORIGINAL message row",
        ).toBe(first.message.id);
      },
    );
  });
});

#!/usr/bin/env tsx
/**
 * T1 / D6 — idempotent realistic demo state (docs/features/t1-contracts/plan.md).
 *
 * Every row carries a stable seed UUID and is written with an upsert
 * (onConflictDoUpdate on the primary key), so running the script twice leaves
 * row counts unchanged (AC-FN-7) while re-running resets drifted demo data
 * back to the canonical state (docs/PLAN.md "Seed data").
 *
 * Usage: npx tsx scripts/seed.ts
 */
import { loadEnvConfig } from "@next/env";

// Runs outside Next, so load .env.local the way Next does (same pattern as
// drizzle.config.ts / scripts/list-tables.ts). Static imports hoist above this
// call, but none of the imported modules read env at module scope — the db
// client below is created after env is loaded.
loadEnvConfig(process.cwd());

import { neon } from "@neondatabase/serverless";
import { getTableColumns, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/neon-http";
import type { PgTable } from "drizzle-orm/pg-core";

import * as schema from "../lib/db/schema";
import {
  a2uiSurfaces,
  bookings,
  calendarFeeds,
  commSyncState,
  contacts,
  conversations,
  expenses,
  maintenanceSchedules,
  messageReadState,
  messages,
  properties,
  routineSeries,
  routineVisits,
  threadSummaries,
  toolInvocations,
  units,
  workflowTemplates,
  workflowTemplateSteps,
  workOrders,
} from "../lib/db/schema";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is not set (expected in .env.local)");
  process.exit(1);
}

const db = drizzle(neon(databaseUrl), { schema });

// ---------------------------------------------------------------------------
// Stable seed identity
// ---------------------------------------------------------------------------

/** Deterministic, valid-format UUID from a small integer: `5eed…` prefix makes
 * seed rows recognizable in the DB and safe to upsert on the primary key. */
function seedUuid(n: number): string {
  return `5eed0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

// One flat registry so ids stay unique and greppable.
const ID = {
  propertyCedarRidge: seedUuid(1),
  propertyHarborview: seedUuid(2),
  unitMainCabin: seedUuid(11),
  unitCreeksideAdu: seedUuid(12),
  unitBungalow: seedUuid(13),
  contactCleaner: seedUuid(21),
  contactMaintenance: seedUuid(22),
  templateTurnover: seedUuid(31),
  stepKitchenClean: seedUuid(41),
  stepKitchenStock: seedUuid(42),
  stepBathroom: seedUuid(43),
  stepBedroom: seedUuid(44),
  stepExterior: seedUuid(45),
  bookingMidStay: seedUuid(51),
  bookingUpcoming: seedUuid(52),
  bookingLease: seedUuid(53),
  bookingBlock: seedUuid(54),
  feedMainCabinAirbnb: seedUuid(55),
  // Today's turnover story (D3 timeline): a guest departs the Bungalow, its
  // auto-turnover is scheduled, and a new guest arrives — all on the same day.
  bookingCheckoutToday: seedUuid(56),
  bookingCheckinToday: seedUuid(57),
  woRequested: seedUuid(61),
  woAssigned: seedUuid(62),
  woInProgress: seedUuid(63),
  woSubmitted: seedUuid(64),
  woNeedsRevision: seedUuid(65),
  woApproved: seedUuid(66),
  woPaid: seedUuid(67),
  woTurnoverToday: seedUuid(68),
  routineSeriesGrounds: seedUuid(71),
  routineVisit1: seedUuid(72),
  routineVisit2: seedUuid(73),
  maintenanceHvacFilter: seedUuid(81),
  expenseHvacRepair: seedUuid(101),
  expenseTurnoverClean: seedUuid(102),
  expenseInsurance: seedUuid(103),
  // Iteration 2B / D2 — one row per NEEDS YOU triage source that the base seed
  // did not already cover: a sync-flagged turnover (+ its cancelled booking),
  // a pending confirm surface (+ its owner agent conversation). The enrichment
  // review-bucket entry is created through the reconciler, not by fixed id.
  bookingCancelledSynced: seedUuid(221),
  woFlaggedTurnover: seedUuid(222),
  conversationOwnerAgent: seedUuid(223),
  surfaceConfirmPending: seedUuid(224),
  // Iteration 2B / D5 — activity feed: audit rows exercising the owner-initiated
  // + agent-executed actor classes. The system class is already covered by the
  // woTurnoverToday sync turnover and the enrichment ledger entry the D2 seed
  // creates through the real reconciler (enrichFromAirbnbEmail below).
  tiApproveWo: seedUuid(111),
  tiRequestChanges: seedUuid(112),
  tiContractorSubmit: seedUuid(113),
  tiGuestReport: seedUuid(114),
  // Iteration 2B / D4 — THIS MONTH money summary anchors. The base seed's
  // bookings/expenses are anchored to "now ± N days", so near a month boundary
  // they can all fall in the PRIOR month and leave the current month empty.
  // These two rows are pinned to the 1st of the current UTC month so the owner
  // dashboard's THIS MONTH section always has a non-zero payout IN and a
  // non-zero expense OUT to render (getMonthMoney, dashboardService.ts).
  bookingThisMonthPayout: seedUuid(231),
  expenseThisMonth: seedUuid(104),
  // Iteration 3 / D3 — a demo owner<->guest kind=direct thread so the Messages
  // surface + summary card render against real data: 5 messages alternating
  // author (guest + owner), one edited, one tombstoned, plus the owner's read
  // watermark (leaving the guest's final message unread).
  conversationGuestThread: seedUuid(241),
  msgGuestOpen: seedUuid(242),
  msgOwnerReply: seedUuid(243),
  msgGuestEdited: seedUuid(244),
  msgOwnerTombstoned: seedUuid(245),
  msgGuestUnread: seedUuid(246),
  readStateOwnerGuestThread: seedUuid(247),
  // Iteration 3 / D5 — a cached thread summary covering the newest message, so
  // the owner thread view's summary card renders as a cache HIT (zero model
  // calls) against deterministic demo data. `coversThrough` = msgGuestUnread.
  summaryGuestThread: seedUuid(248),
} as const;

/** The owner participant ref the demo thread + read watermark are keyed by
 * (same ref the seeded owner agent conversation uses). */
const SEED_OWNER_REF = "seed-owner";

// ---------------------------------------------------------------------------
// Date helpers — bookings/work orders are anchored to "now" so the demo state
// is always mid-stay-realistic no matter when the seed runs.
// ---------------------------------------------------------------------------

const CHECK_IN_HOUR = 16; // 4pm check-in
const CHECK_OUT_HOUR = 11; // 11am checkout

function daysFromNow(days: number, hour = 12): Date {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d;
}

function nights(checkIn: Date, checkOut: Date): number {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  return Math.round((checkOut.getTime() - checkIn.getTime()) / MS_PER_DAY);
}

/**
 * `days` from today at a fixed UTC hour. Unlike `daysFromNow` (which anchors to
 * LOCAL midnight), this pins to the UTC calendar day — so the "today" timeline
 * rows (D3) land on the same UTC day getTodayTimeline(new Date()) buckets by,
 * no matter what timezone the seed runs in.
 */
function utcHoursFromNow(days: number, utcHour: number): Date {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + days,
      utcHour,
    ),
  );
}

/**
 * `day`-of-the-current-UTC-month at `utcHour` — used to pin the THIS MONTH
 * money anchors (D4) into whatever calendar month the seed runs in, so the
 * dashboard's month summary is never accidentally empty at a month boundary.
 */
function utcDayOfThisMonth(day: number, utcHour: number): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day, utcHour),
  );
}

// ---------------------------------------------------------------------------
// Upsert helper — update every column except the identity/immutable ones with
// the attempted-insert (`excluded`) values, keyed on the stable seed id.
// ---------------------------------------------------------------------------

function conflictUpdateAllExcept<
  T extends PgTable,
  E extends (keyof T["_"]["columns"])[],
>(table: T, except: E) {
  const columns = getTableColumns(table);
  return Object.fromEntries(
    Object.entries(columns)
      .filter(([name]) => !except.includes(name as E[number]))
      .map(([name, column]) => [name, sql.raw(`excluded."${column.name}"`)]),
  ) as Omit<Record<keyof T["_"]["columns"], SQL>, E[number]>;
}

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------

async function main() {
  // --- properties (2) ------------------------------------------------------
  await db
    .insert(properties)
    .values([
      {
        id: ID.propertyCedarRidge,
        name: "Cedar Ridge Cabin",
        address: "4180 Timberline Rd, Leavenworth, WA 98826",
        description:
          "A wooded mountain retreat above Leavenworth with two stays — the main cabin and a creekside ADU — sharing a hot tub, fire pit, and private forest trails.",
      },
      {
        id: ID.propertyHarborview,
        name: "Harborview Bungalow",
        address: "212 Bayview Ave, Port Townsend, WA 98368",
        description:
          "A restored waterfront home in Port Townsend's historic district, a block from the ferry and steps from the farmers market and downtown shops.",
      },
    ])
    .onConflictDoUpdate({
      target: properties.id,
      set: conflictUpdateAllExcept(properties, ["id", "createdAt"]),
    });

  // --- units (3, access-info fields set) -----------------------------------
  await db
    .insert(units)
    .values([
      {
        id: ID.unitMainCabin,
        propertyId: ID.propertyCedarRidge,
        label: "Main Cabin",
        unitType: "whole_property",
        // Offered BOTH nightly and monthly (exercises the mixed-rate path).
        rates: [
          { rateType: "per_night", amountCents: 28900 },
          { rateType: "per_month", amountCents: 780000 },
        ],
        maxGuests: 6,
        description:
          "A cedar-timber cabin backing onto national forest — a vaulted great room with a wood-burning fireplace, a wraparound deck, and a private hot tub under the pines.",
        features: [
          "Whole property",
          "Hot tub",
          "Wood-burning fireplace",
          "Mountain views",
        ],
        amenities: ["Fast wifi", "Free parking", "Full kitchen", "Washer & dryer"],
        bedrooms: 3,
        bathrooms: 2,
        houseRules:
          "No smoking. Quiet hours 10pm-8am. Pets allowed with prior approval. No parties or events.",
        status: "active",
        wifiNetwork: "CedarRidge-Guest",
        wifiPassword: "tall-pines-2026",
        doorCode: "4821#",
        houseManual:
          "Thermostat is in the hallway (please keep between 62-74F). " +
          "Hot tub cover clips must be re-latched after use. " +
          "Firewood is for the outdoor pit only. Trash pickup is Tuesday - bins to the road Monday night.",
        cancellationPolicy:
          "Full refund up to 7 days before check-in; 50% refund up to 48 hours before check-in; no refund after that.",
      },
      {
        id: ID.unitCreeksideAdu,
        propertyId: ID.propertyCedarRidge,
        label: "Creekside ADU",
        unitType: "adu",
        // Monthly-only (exercises the per_month-only path).
        rates: [{ rateType: "per_month", amountCents: 420000 }],
        maxGuests: 3,
        description:
          "A tucked-away creekside studio with its own entrance — a full kitchenette, a queen bed, and a small deck right over the water.",
        features: ["Private ADU", "Creekside deck", "Own entrance"],
        amenities: ["Fast wifi", "Kitchenette", "Free parking"],
        bedrooms: 1,
        bathrooms: 1,
        houseRules: "No smoking. Quiet hours 10pm-8am. No pets in the ADU.",
        status: "active",
        wifiNetwork: "CedarRidge-Guest",
        wifiPassword: "tall-pines-2026",
        doorCode: "7355#",
        houseManual:
          "Mini-split remote is on the kitchen wall. Creek path is slippery when wet - use the gravel trail after rain.",
        cancellationPolicy:
          "Full refund up to 5 days before check-in; no refund after that.",
      },
      {
        id: ID.unitBungalow,
        propertyId: ID.propertyHarborview,
        label: "Bungalow",
        unitType: "whole_property",
        // Nightly-only (exercises the per_night-only path).
        rates: [{ rateType: "per_night", amountCents: 21900 }],
        maxGuests: 4,
        description:
          "A restored waterfront bungalow a block from the ferry — a bright sunroom, a garden patio, and kayaks in the shed for paddling the bay.",
        features: ["Whole property", "Waterfront", "Garden patio"],
        amenities: ["Fast wifi", "Kayaks included", "Free parking", "Full kitchen"],
        bedrooms: 2,
        bathrooms: 1,
        houseRules: "No smoking. Quiet hours 10pm-8am. Small dogs welcome.",
        status: "active",
        wifiNetwork: "Harborview",
        wifiPassword: "salt-air-4life",
        doorCode: "1962#",
        houseManual:
          "Street parking only - permit hangs by the door. Ferry horn is loud at 7am; earplugs in the nightstand. " +
          "Kayaks in the shed are guest-usable, life vests required.",
        cancellationPolicy:
          "Full refund up to 7 days before check-in; 50% refund up to 48 hours before check-in; no refund after that.",
      },
    ])
    .onConflictDoUpdate({
      target: units.id,
      set: conflictUpdateAllExcept(units, ["id", "createdAt"]),
    });

  // --- contacts (cleaner + maintenance) ------------------------------------
  await db
    .insert(contacts)
    .values([
      {
        id: ID.contactCleaner,
        name: "Marisol Vega",
        phone: "+13605550142",
        email: "marisol.vega.cleaning@example.com",
        type: "cleaner",
        defaultRateCents: 12000,
      },
      {
        id: ID.contactMaintenance,
        name: "Dale Hutchins",
        phone: "+13605550177",
        email: "dale@hutchinshandyman.example.com",
        type: "maintenance",
        defaultRateCents: 9500,
      },
    ])
    .onConflictDoUpdate({
      target: contacts.id,
      set: conflictUpdateAllExcept(contacts, ["id", "createdAt"]),
    });

  // --- "Standard Turnover Clean" template + 5 steps ------------------------
  await db
    .insert(workflowTemplates)
    .values([
      {
        id: ID.templateTurnover,
        name: "Standard Turnover Clean",
        type: "cleaning",
        description:
          "Full between-guest turnover: kitchen, bath, bedrooms, exterior reset, and consumables stock check.",
      },
    ])
    .onConflictDoUpdate({
      target: workflowTemplates.id,
      set: conflictUpdateAllExcept(workflowTemplates, ["id", "createdAt"]),
    });

  // 5 steps across areas: 2 photo-required, 1 stock-check (plan D6).
  await db
    .insert(workflowTemplateSteps)
    .values([
      {
        id: ID.stepKitchenClean,
        templateId: ID.templateTurnover,
        order: 1,
        area: "Kitchen",
        label: "Wipe counters, stovetop, and appliance exteriors",
        requiresPhoto: true,
      },
      {
        id: ID.stepKitchenStock,
        templateId: ID.templateTurnover,
        order: 2,
        area: "Kitchen",
        label: "Check and restock guest consumables",
        stockItems: ["Coffee pods", "Paper towels", "Dish soap", "Trash bags"],
      },
      {
        id: ID.stepBathroom,
        templateId: ID.templateTurnover,
        order: 3,
        area: "Bathroom",
        label: "Scrub shower, sink, and toilet; replace towels",
        requiresPhoto: true,
      },
      {
        id: ID.stepBedroom,
        templateId: ID.templateTurnover,
        order: 4,
        area: "Bedroom",
        label: "Strip and remake beds with fresh linens",
      },
      {
        id: ID.stepExterior,
        templateId: ID.templateTurnover,
        order: 5,
        area: "Exterior",
        label: "Sweep porch and re-latch hot tub cover",
        requiresNote: true,
      },
    ])
    .onConflictDoUpdate({
      target: workflowTemplateSteps.id,
      set: conflictUpdateAllExcept(workflowTemplateSteps, ["id"]),
    });

  // --- bookings: mid-stay + upcoming (party_size/pets) ---------------------
  const midStayCheckIn = daysFromNow(-2, CHECK_IN_HOUR);
  const midStayCheckOut = daysFromNow(3, CHECK_OUT_HOUR);
  const upcomingCheckIn = daysFromNow(5, CHECK_IN_HOUR);
  const upcomingCheckOut = daysFromNow(9, CHECK_OUT_HOUR);

  const MAIN_CABIN_RATE_CENTS = 28900;
  const BUNGALOW_RATE_CENTS = 21900;

  await db
    .insert(bookings)
    .values([
      {
        id: ID.bookingMidStay,
        unitId: ID.unitMainCabin,
        kind: "booking" as const,
        source: "airbnb" as const,
        externalRef: "airbnb-HMABC1234X@airbnb.com",
        confirmationCode: "HMABC1234X",
        checkIn: midStayCheckIn,
        checkOut: midStayCheckOut,
        guestName: "Priya Raman",
        guestEmail: "priya.raman@example.com",
        guestPhone: "+14255550163",
        partySize: 4,
        pets: true,
        status: "confirmed",
        amountCents:
          nights(midStayCheckIn, midStayCheckOut) * MAIN_CABIN_RATE_CENTS,
      },
      {
        id: ID.bookingUpcoming,
        unitId: ID.unitBungalow,
        kind: "booking" as const,
        source: "airbnb" as const,
        externalRef: "airbnb-HMDEF5678Y@airbnb.com",
        confirmationCode: "HMDEF5678Y",
        checkIn: upcomingCheckIn,
        checkOut: upcomingCheckOut,
        guestName: "Tom Ellery",
        guestEmail: "tom.ellery@example.com",
        guestPhone: null,
        partySize: 2,
        pets: false,
        status: "confirmed",
        amountCents:
          nights(upcomingCheckIn, upcomingCheckOut) * BUNGALOW_RATE_CENTS,
      },
      {
        // Mid-term lease (Furnished Finder / direct) — monthly rent, manual.
        id: ID.bookingLease,
        unitId: ID.unitCreeksideAdu,
        kind: "lease" as const,
        source: "manual" as const,
        checkIn: daysFromNow(-20, CHECK_IN_HOUR),
        checkOut: daysFromNow(70, CHECK_OUT_HOUR),
        guestName: "Dana Whitfield",
        guestEmail: "dana.whitfield@example.com",
        partySize: 1,
        pets: false,
        status: "confirmed" as const,
        monthlyRentCents: 245000,
      },
      {
        // Owner date-block (personal use) — no guest, no auto-turnover.
        id: ID.bookingBlock,
        unitId: ID.unitMainCabin,
        kind: "block" as const,
        source: "manual" as const,
        checkIn: daysFromNow(14, CHECK_IN_HOUR),
        checkOut: daysFromNow(17, CHECK_OUT_HOUR),
        status: "confirmed" as const,
      },
      {
        // Departs the Bungalow TODAY — the checkout end of the same-day
        // turnover story on the D3 timeline.
        id: ID.bookingCheckoutToday,
        unitId: ID.unitBungalow,
        kind: "booking" as const,
        source: "airbnb" as const,
        externalRef: "airbnb-HMGHI9012Z@airbnb.com",
        confirmationCode: "HMGHI9012Z",
        checkIn: utcHoursFromNow(-3, 22),
        checkOut: utcHoursFromNow(0, 15),
        guestName: "Nadia Okonkwo",
        guestEmail: "nadia.okonkwo@example.com",
        guestPhone: "+13605550188",
        partySize: 2,
        pets: false,
        status: "confirmed" as const,
        amountCents:
          nights(utcHoursFromNow(-3, 22), utcHoursFromNow(0, 15)) *
          BUNGALOW_RATE_CENTS,
      },
      {
        // Arrives at the Bungalow TODAY — the check-in end of the same-day
        // turnover story (arrival follows the turnover clean).
        id: ID.bookingCheckinToday,
        unitId: ID.unitBungalow,
        kind: "booking" as const,
        source: "airbnb" as const,
        externalRef: "airbnb-HMJKL3456A@airbnb.com",
        confirmationCode: "HMJKL3456A",
        checkIn: utcHoursFromNow(0, 20),
        checkOut: utcHoursFromNow(2, 15),
        guestName: "Owen Brant",
        guestEmail: "owen.brant@example.com",
        guestPhone: "+12065550194",
        partySize: 3,
        pets: false,
        status: "confirmed" as const,
        amountCents:
          nights(utcHoursFromNow(0, 20), utcHoursFromNow(2, 15)) *
          BUNGALOW_RATE_CENTS,
      },
    ])
    .onConflictDoUpdate({
      target: bookings.id,
      set: conflictUpdateAllExcept(bookings, ["id", "createdAt"]),
    });

  // --- work orders: every status incl. needs_revision + review_note --------
  await db
    .insert(workOrders)
    .values([
      {
        id: ID.woRequested,
        unitId: ID.unitMainCabin,
        bookingId: ID.bookingMidStay,
        type: "maintenance",
        status: "requested",
        scope:
          "Kitchen faucet dripping steadily - reported by current guest via concierge chat.",
        requestedBy: "guest_concierge",
      },
      {
        id: ID.woAssigned,
        unitId: ID.unitBungalow,
        contactId: ID.contactCleaner,
        workflowTemplateId: ID.templateTurnover,
        type: "cleaning",
        status: "assigned",
        scope: "Turnover clean after the Ellery stay checks out.",
        scheduledAt: daysFromNow(9, CHECK_OUT_HOUR),
        costCents: 12000,
        requestedBy: "owner",
      },
      {
        id: ID.woInProgress,
        unitId: ID.unitCreeksideAdu,
        contactId: ID.contactCleaner,
        workflowTemplateId: ID.templateTurnover,
        type: "cleaning",
        status: "in_progress",
        scope: "Same-day turnover clean of the Creekside ADU.",
        scheduledAt: daysFromNow(0, CHECK_OUT_HOUR),
        acceptedAt: daysFromNow(-1),
        costCents: 12000,
        requestedBy: "owner",
      },
      {
        id: ID.woSubmitted,
        unitId: ID.unitMainCabin,
        contactId: ID.contactCleaner,
        workflowTemplateId: ID.templateTurnover,
        type: "cleaning",
        status: "submitted_for_review",
        scope: "Pre-arrival deep clean before the Raman party checked in.",
        scheduledAt: daysFromNow(-3, CHECK_OUT_HOUR),
        acceptedAt: daysFromNow(-4),
        submittedAt: daysFromNow(-3, 15),
        costCents: 12000,
        requestedBy: "owner",
      },
      {
        id: ID.woNeedsRevision,
        unitId: ID.unitBungalow,
        contactId: ID.contactCleaner,
        workflowTemplateId: ID.templateTurnover,
        type: "cleaning",
        status: "needs_revision",
        scope: "Turnover clean between spring stays.",
        scheduledAt: daysFromNow(-6, CHECK_OUT_HOUR),
        acceptedAt: daysFromNow(-7),
        submittedAt: daysFromNow(-6, 16),
        costCents: 12000,
        reviewNote:
          "Bathroom mirror is still streaky in the photo and the exterior step photo is missing - please redo both and resubmit.",
        requestedBy: "owner",
      },
      {
        id: ID.woApproved,
        unitId: ID.unitMainCabin,
        contactId: ID.contactMaintenance,
        type: "maintenance",
        status: "approved",
        scope: "Replace HVAC filter and test both smoke detectors.",
        scheduledAt: daysFromNow(-6),
        acceptedAt: daysFromNow(-8),
        submittedAt: daysFromNow(-6, 14),
        approvedAt: daysFromNow(-5),
        costCents: 9500,
        requestedBy: "owner",
      },
      {
        id: ID.woPaid,
        unitId: ID.unitCreeksideAdu,
        contactId: ID.contactCleaner,
        workflowTemplateId: ID.templateTurnover,
        type: "cleaning",
        status: "paid",
        scope: "Turnover clean after the early-July ADU stay.",
        scheduledAt: daysFromNow(-13, CHECK_OUT_HOUR),
        acceptedAt: daysFromNow(-14),
        submittedAt: daysFromNow(-13, 15),
        approvedAt: daysFromNow(-12),
        costCents: 12000,
        requestedBy: "owner",
      },
      {
        // Auto-turnover for TODAY's Bungalow checkout (requested_by=system, as
        // calendar sync would create it) — the turnover row on the D3 timeline,
        // scheduled between the departure and the next arrival.
        id: ID.woTurnoverToday,
        unitId: ID.unitBungalow,
        bookingId: ID.bookingCheckoutToday,
        contactId: ID.contactCleaner,
        workflowTemplateId: ID.templateTurnover,
        type: "cleaning",
        status: "assigned",
        scope: "Turnover clean after the Okonkwo stay checks out today.",
        scheduledAt: utcHoursFromNow(0, 16),
        costCents: 12000,
        requestedBy: "system",
      },
    ])
    .onConflictDoUpdate({
      target: workOrders.id,
      set: conflictUpdateAllExcept(workOrders, ["id", "createdAt"]),
    });

  // --- routine series + visits ---------------------------------------------
  await db
    .insert(routineSeries)
    .values([
      {
        id: ID.routineSeriesGrounds,
        propertyId: ID.propertyCedarRidge,
        contactId: ID.contactMaintenance,
        title: "Hot tub & grounds care",
        cadence: "Monthly retainer",
        visitsPerMonth: 2,
        monthlyCostCents: 22000,
        status: "active",
      },
    ])
    .onConflictDoUpdate({
      target: routineSeries.id,
      set: conflictUpdateAllExcept(routineSeries, ["id", "createdAt"]),
    });

  await db
    .insert(routineVisits)
    .values([
      {
        id: ID.routineVisit1,
        seriesId: ID.routineSeriesGrounds,
        visitedAt: daysFromNow(-20),
        note: "Balanced hot tub chemicals, skimmed and topped off water.",
      },
      {
        id: ID.routineVisit2,
        seriesId: ID.routineSeriesGrounds,
        visitedAt: daysFromNow(-6),
        note: "Mowed, cleared trail debris after windstorm.",
      },
    ])
    .onConflictDoUpdate({
      target: routineVisits.id,
      set: conflictUpdateAllExcept(routineVisits, ["id"]),
    });

  // --- quarterly maintenance schedule --------------------------------------
  await db
    .insert(maintenanceSchedules)
    .values([
      {
        id: ID.maintenanceHvacFilter,
        unitId: ID.unitMainCabin,
        label: "Replace HVAC filter",
        cadence: "quarterly",
        lastDoneAt: daysFromNow(-60),
        note: "20x25x1 MERV 11 - spares in the hall closet.",
      },
    ])
    .onConflictDoUpdate({
      target: maintenanceSchedules.id,
      set: conflictUpdateAllExcept(maintenanceSchedules, ["id", "createdAt"]),
    });

  // --- expenses (work-order costs + a non-work-order cost) -----------------
  await db
    .insert(expenses)
    .values([
      {
        id: ID.expenseHvacRepair,
        propertyId: ID.propertyCedarRidge,
        unitId: ID.unitMainCabin,
        workOrderId: ID.woApproved,
        category: "maintenance",
        amountCents: 9500,
        incurredAt: daysFromNow(-5),
        notes: "HVAC filter + smoke detector check (Dale Hutchins).",
      },
      {
        id: ID.expenseTurnoverClean,
        propertyId: ID.propertyCedarRidge,
        unitId: ID.unitCreeksideAdu,
        workOrderId: ID.woPaid,
        category: "cleaning",
        amountCents: 12000,
        incurredAt: daysFromNow(-12),
        notes: "ADU turnover clean (Marisol Vega).",
      },
      {
        id: ID.expenseInsurance,
        propertyId: ID.propertyHarborview,
        unitId: null,
        workOrderId: null,
        category: "insurance",
        amountCents: 78000,
        incurredAt: daysFromNow(-15),
        notes: "Annual STR liability policy installment.",
      },
    ])
    .onConflictDoUpdate({
      target: expenses.id,
      set: conflictUpdateAllExcept(expenses, ["id"]),
    });

  // --- calendar feeds: per-unit import URLs (test feed until real ones land)
  await db
    .insert(calendarFeeds)
    .values([
      {
        id: ID.feedMainCabinAirbnb,
        unitId: ID.unitMainCabin,
        platform: "airbnb" as const,
        url: "https://www.airbnb.com/calendar/ical/00000001.ics?s=seedfixture",
      },
    ])
    .onConflictDoUpdate({
      target: calendarFeeds.id,
      set: conflictUpdateAllExcept(calendarFeeds, ["id", "createdAt"]),
    });

  // --- comm_sync_state: per-source cursors (2026-07-23 pivot) --------------
  // DoNothing, not DoUpdate: never clobber a live Gmail poll cursor.
  await db
    .insert(commSyncState)
    .values([{ id: "airbnb_email" as const }])
    .onConflictDoNothing({ target: commSyncState.id });

  // --- Iteration 2B / D2 — NEEDS YOU triage sources ------------------------
  // Guarantees the seeded world exercises every triage-queue source the owner
  // dashboard reads (lib/services/triageService.ts). submitted_for_review is
  // already covered by woSubmitted; here we add the three that were not:
  //   (a) a sync-flagged turnover + its cancelled booking,
  //   (b) a pending confirm card persisted on an owner agent surface,
  //   (c) an unmatched Airbnb email in the enrichment review bucket.
  //
  // The ingest modules transitively import @/lib/db (whose client reads
  // DATABASE_URL at load) — importing them statically would hoist above
  // loadEnvConfig() and see an unset URL, so load them here, after env is set.
  const { TURNOVER_FLAG_SENTINEL } = await import("../lib/ingest/calendarSync");
  const { enrichFromAirbnbEmail } = await import(
    "../lib/ingest/emailEnrichment"
  );

  // (a) cancelled platform booking whose in-progress system turnover the sync
  //     flagged for review (mirrors calendarSync's composeFlagNote wording).
  await db
    .insert(bookings)
    .values([
      {
        id: ID.bookingCancelledSynced,
        unitId: ID.unitBungalow,
        kind: "booking" as const,
        source: "airbnb" as const,
        externalRef: "airbnb-HMCANCEL0777@airbnb.com",
        confirmationCode: "HMCANCEL0777",
        checkIn: daysFromNow(1, CHECK_IN_HOUR),
        checkOut: daysFromNow(4, CHECK_OUT_HOUR),
        guestName: "Jordan Pike",
        partySize: 2,
        status: "cancelled" as const,
      },
    ])
    .onConflictDoUpdate({
      target: bookings.id,
      set: conflictUpdateAllExcept(bookings, ["id", "createdAt"]),
    });

  await db
    .insert(workOrders)
    .values([
      {
        id: ID.woFlaggedTurnover,
        unitId: ID.unitBungalow,
        bookingId: ID.bookingCancelledSynced,
        contactId: ID.contactCleaner,
        workflowTemplateId: ID.templateTurnover,
        type: "cleaning" as const,
        status: "in_progress" as const,
        scope:
          "Turnover clean — auto-created from airbnb booking sync (checkout).",
        scheduledAt: daysFromNow(4, CHECK_OUT_HOUR),
        acceptedAt: daysFromNow(-1),
        costCents: 12000,
        notes:
          `${TURNOVER_FLAG_SENTINEL} Platform booking was cancelled while this ` +
          "turnover was already in progress — needs owner review.",
        requestedBy: "system" as const,
      },
    ])
    .onConflictDoUpdate({
      target: workOrders.id,
      set: conflictUpdateAllExcept(workOrders, ["id", "createdAt"]),
    });

  // (b) owner agent conversation + a persisted pending confirm surface.
  await db
    .insert(conversations)
    .values([
      {
        id: ID.conversationOwnerAgent,
        subjectType: "owner" as const,
        subjectRef: "seed-owner",
        kind: "agent_chat" as const,
      },
    ])
    .onConflictDoUpdate({
      target: conversations.id,
      set: conflictUpdateAllExcept(conversations, ["id", "createdAt"]),
    });

  await db
    .insert(a2uiSurfaces)
    .values([
      {
        id: ID.surfaceConfirmPending,
        conversationId: ID.conversationOwnerAgent,
        components: [
          {
            id: "cmp-confirm-approve-turnover",
            type: "ConfirmCard",
            props: {
              toolName: "process_payment",
              summary:
                "Marisol Vega · Main Cabin deep clean · paid outside the app, marked here",
              confirmLabel: "Approve & mark paid",
              amountCents: 12000,
              state: "pending",
            },
          },
        ],
        dataModel: { workOrderId: ID.woSubmitted, contactName: "Marisol Vega" },
      },
    ])
    .onConflictDoUpdate({
      target: a2uiSurfaces.id,
      set: conflictUpdateAllExcept(a2uiSurfaces, ["id", "createdAt"]),
    });

  // (c) one unmatched Airbnb email in the enrichment review bucket, created
  //     through the real reconciler (idempotent on the Gmail message id) so the
  //     bucket thread + entry match what listEnrichmentReviewBucket reads.
  await enrichFromAirbnbEmail({
    gmailMessageId: "seed-unmatched-airbnb-0001",
    subject: "Reservation confirmed — your upcoming trip",
    text:
      "Reservation confirmed. Confirmation code: HMNOMATCH42. " +
      "We're getting your stay ready — no matching booking exists in this seed world.",
    from: "automated@airbnb.com",
    receivedAt: daysFromNow(-1),
  });

  // --- activity feed (D5): audit rows across every actor class -------------
  // The unified feed (lib/services/activityService.ts) attributes each entry
  // owner-initiated / agent-executed / system. tool_invocations.actor drives
  // the first two classes (owner_via_agent vs contractor|guest); the system
  // class is the woTurnoverToday sync turnover + the enrichment ledger entry
  // above. createdAt is set explicitly (spread across days so the feed groups
  // into several day sections) and re-anchored on every reseed.
  await db
    .insert(toolInvocations)
    .values([
      {
        // owner_via_agent → owner-initiated ("you did it").
        id: ID.tiApproveWo,
        actor: "owner_via_agent" as const,
        toolName: "approve_work_order",
        args: { workOrderId: ID.woApproved, costCents: 9500 },
        result: {
          ok: true,
          outcome: "Work order approved — $95.00 recorded",
          href: "/jobs",
        },
        entityRefs: {
          workOrderId: ID.woApproved,
          expenseId: ID.expenseHvacRepair,
        },
        createdAt: daysFromNow(-5, 14),
      },
      {
        // owner_via_agent → owner-initiated.
        id: ID.tiRequestChanges,
        actor: "owner_via_agent" as const,
        toolName: "request_changes",
        args: { workOrderId: ID.woNeedsRevision, reviewNote: "[redacted]" },
        result: { ok: true, outcome: "Changes requested; checklist reopened" },
        entityRefs: { workOrderId: ID.woNeedsRevision },
        createdAt: daysFromNow(-6, 17),
      },
      {
        // contractor → agent-executed ("the agent did it for you").
        id: ID.tiContractorSubmit,
        actor: "contractor" as const,
        toolName: "submit_for_review",
        args: { workOrderId: ID.woSubmitted },
        result: {
          ok: true,
          outcome: "Job submitted for review",
          href: "/jobs",
        },
        entityRefs: { workOrderId: ID.woSubmitted },
        createdAt: daysFromNow(-3, 15),
      },
      {
        // guest → agent-executed.
        id: ID.tiGuestReport,
        actor: "guest" as const,
        toolName: "report_a_problem",
        args: { bookingId: ID.bookingMidStay, category: "maintenance" },
        result: {
          ok: true,
          outcome: "Problem reported — work order created (maintenance)",
        },
        entityRefs: {
          workOrderId: ID.woRequested,
          bookingId: ID.bookingMidStay,
        },
        createdAt: daysFromNow(-1, 9),
      },
    ])
    .onConflictDoUpdate({
      target: toolInvocations.id,
      set: conflictUpdateAllExcept(toolInvocations, ["id"]),
    });

  // --- Iteration 2B / D4 — THIS MONTH money anchors ------------------------
  // A recorded payout IN (booking amountCents, check-in on the 1st of this
  // month) and a recorded expense OUT (incurred on the 1st), so the owner
  // dashboard's THIS MONTH section always shows both sides non-zero regardless
  // of when the seed runs. Cancelled bookings are excluded by getMonthMoney, so
  // this confirmed row is what makes IN demonstrable.
  await db
    .insert(bookings)
    .values([
      {
        id: ID.bookingThisMonthPayout,
        unitId: ID.unitMainCabin,
        kind: "booking" as const,
        source: "airbnb" as const,
        externalRef: "airbnb-HMTHISMONTH01@airbnb.com",
        confirmationCode: "HMTHISMONTH01",
        checkIn: utcDayOfThisMonth(1, CHECK_IN_HOUR),
        checkOut: utcDayOfThisMonth(4, CHECK_OUT_HOUR),
        guestName: "Elena Marsh",
        guestEmail: "elena.marsh@example.com",
        partySize: 3,
        pets: false,
        status: "confirmed" as const,
        amountCents: 3 * MAIN_CABIN_RATE_CENTS,
      },
    ])
    .onConflictDoUpdate({
      target: bookings.id,
      set: conflictUpdateAllExcept(bookings, ["id", "createdAt"]),
    });

  await db
    .insert(expenses)
    .values([
      {
        id: ID.expenseThisMonth,
        propertyId: ID.propertyCedarRidge,
        unitId: ID.unitMainCabin,
        workOrderId: null,
        category: "supplies",
        amountCents: 8400,
        incurredAt: utcDayOfThisMonth(1, 12),
        notes: "Guest consumables restock — this-month expense anchor.",
      },
    ])
    .onConflictDoUpdate({
      target: expenses.id,
      set: conflictUpdateAllExcept(expenses, ["id"]),
    });

  // --- Iteration 3 / D3 — demo owner<->guest direct thread -----------------
  // A `kind=direct` thread keyed by the mid-stay booking (Priya Raman), so the
  // owner's Messages inbox + thread view + summary card have real data. The
  // guest authors as the booking id (sender_ref), matching how a tokenized
  // guest reply is attributed; the owner authors as SEED_OWNER_REF.
  await db
    .insert(conversations)
    .values([
      {
        id: ID.conversationGuestThread,
        subjectType: "guest" as const,
        subjectRef: ID.bookingMidStay,
        kind: "direct" as const,
      },
    ])
    .onConflictDoUpdate({
      target: conversations.id,
      set: conflictUpdateAllExcept(conversations, ["id", "createdAt"]),
    });

  // 5 messages alternating author, same UTC day so the thread day-groups into
  // one section (D5). One is edited (edited_at set, original created_at kept),
  // one is a tombstone (deleted_at set — the row and its position survive).
  await db
    .insert(messages)
    .values([
      {
        id: ID.msgGuestOpen,
        conversationId: ID.conversationGuestThread,
        role: "user" as const,
        senderRef: ID.bookingMidStay,
        content:
          "Hi! The AC in the main cabin isn't cooling this afternoon — could someone take a look?",
        createdAt: daysFromNow(-1, 9),
      },
      {
        id: ID.msgOwnerReply,
        conversationId: ID.conversationGuestThread,
        role: "owner" as const,
        senderRef: SEED_OWNER_REF,
        content:
          "So sorry about that, Priya — I've asked Dale to swing by this afternoon to check the unit.",
        createdAt: daysFromNow(-1, 10),
      },
      {
        // Edited after sending: edited_at is stamped, created_at preserved, so
        // this message can never present as pristine (AC-FN-2).
        id: ID.msgGuestEdited,
        conversationId: ID.conversationGuestThread,
        role: "user" as const,
        senderRef: ID.bookingMidStay,
        content:
          "Thank you! Also — would a 1pm late checkout on the 3rd be possible? (edited to add the time)",
        createdAt: daysFromNow(-1, 11),
        editedAt: daysFromNow(-1, 12),
      },
      {
        // Soft-deleted: deleted_at is set but the row + position remain, so the
        // thread history stays continuous with a tombstone in place (AC-FN-3).
        id: ID.msgOwnerTombstoned,
        conversationId: ID.conversationGuestThread,
        role: "owner" as const,
        senderRef: SEED_OWNER_REF,
        content: "Let me check the calendar and confirm the late checkout.",
        createdAt: daysFromNow(-1, 13),
        deletedAt: daysFromNow(-1, 15),
      },
      {
        // Newer than the owner's watermark below → the one unread message.
        id: ID.msgGuestUnread,
        conversationId: ID.conversationGuestThread,
        role: "user" as const,
        senderRef: ID.bookingMidStay,
        content: "No rush — enjoy your evening!",
        createdAt: daysFromNow(-1, 14),
      },
    ])
    .onConflictDoUpdate({
      target: messages.id,
      set: conflictUpdateAllExcept(messages, ["id", "createdAt"]),
    });

  // Owner read watermark: read up to the (now tombstoned) owner reply, leaving
  // the guest's final message unread → the inbox shows one unread for this
  // thread (listOwnerThreads.unreadCount === 1).
  await db
    .insert(messageReadState)
    .values([
      {
        id: ID.readStateOwnerGuestThread,
        conversationId: ID.conversationGuestThread,
        participantRef: SEED_OWNER_REF,
        lastReadMessageId: ID.msgOwnerTombstoned,
        lastReadAt: daysFromNow(-1, 13),
      },
    ])
    .onConflictDoUpdate({
      target: messageReadState.id,
      set: conflictUpdateAllExcept(messageReadState, ["id"]),
    });

  // Cached thread summary (D4 shape) covering the newest message (msgGuestUnread)
  // → the thread view's summary card is a cache HIT: zero model calls, and each
  // claim cites a live seeded message the citations tap through to. The
  // tombstoned reply is deliberately uncited (removed messages are not part of
  // the record to summarize).
  await db
    .insert(threadSummaries)
    .values([
      {
        id: ID.summaryGuestThread,
        conversationId: ID.conversationGuestThread,
        claims: [
          {
            text: "Priya reported the main cabin AC isn't cooling this afternoon.",
            citations: [ID.msgGuestOpen],
          },
          {
            text: "You told her Dale is stopping by this afternoon to check the unit.",
            citations: [ID.msgOwnerReply],
          },
          {
            text: "She also asked whether a 1pm late checkout on the 3rd is possible.",
            citations: [ID.msgGuestEdited],
          },
        ],
        coversThrough: ID.msgGuestUnread,
        generatedAt: daysFromNow(-1, 14),
      },
    ])
    .onConflictDoUpdate({
      target: threadSummaries.conversationId,
      set: conflictUpdateAllExcept(threadSummaries, ["id"]),
    });

  console.log("Seed complete:");
  console.log("  properties: 2, units: 3, contacts: 2");
  console.log("  workflow template: 1 (Standard Turnover Clean, 5 steps)");
  console.log(
    "  bookings: 8 (mid-stay + upcoming + lease + block + today check-out/in" +
      " + cancelled-synced + this-month payout)",
  );
  console.log(
    "  work orders: 9 (every status incl. needs_revision + today system turnover" +
      " + flagged turnover)",
  );
  console.log("  routine series: 1 (+2 visits), maintenance schedules: 1");
  console.log(
    "  calendar feeds: 1, expenses: 4 (incl. this-month anchor)," +
      " comm_sync_state: airbnb_email cursor",
  );
  console.log(
    "  messages: 1 owner<->guest direct thread (5 msgs: 1 edited, 1 tombstoned)" +
      " + owner read watermark (1 unread) + cached thread summary (3 claims)",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

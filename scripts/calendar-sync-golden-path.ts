#!/usr/bin/env tsx
/**
 * Calendar-sync golden-path demo + proof (M1 / D7).
 *
 * Runbook (see docs/features/track-b/plan.md → "D7 golden-path runbook"):
 *   1. npm run import -- --file data/portfolio.example.json
 *   2. npm run dev            (serves the app + the committed fixture .ics files)
 *   3. npm run golden:calendar-sync
 *
 * What it does — trigger THEN prove, reusing the built pieces end-to-end:
 *   - TRIGGER: GETs the real sync cron (`/api/cron/calendar-sync`) with the
 *     Bearer secret when `CRON_SECRET` is set. The cron fetches each imported
 *     `calendar_feeds` row's URL; the example units point at the local fixture
 *     feeds (public/fixtures/calendar/*.ics), served by the same dev server.
 *   - PROVE (bookings): queries `bookings` for the fixture UIDs and asserts each
 *     synced booking exists (source=airbnb/furnished_finder, confirmed).
 *   - PROVE (turnovers): asserts each synced booking has its system-created
 *     checkout-day cleaning work order (the auto-turnover).
 *   - PROVE (export): reads the airbnb unit's `ical_export_token`, GETs
 *     `/api/ical/{token}.ics`, and re-parses it through node-ical, asserting the
 *     synced bookings surface as VEVENTs on the export feed.
 *
 * The assertions check DB/feed STATE, not the trigger's summary counts, so the
 * script is idempotent: a second run (feed hash unchanged → sync short-circuits)
 * still passes because the rows created by the first run persist.
 *
 * Exits non-zero on the first failed assertion so it can gate a demo/CI run.
 * Loads `.env.local` via `@next/env` (same pattern as scripts/import-portfolio.ts)
 * so DATABASE_URL resolves outside the Next runtime; DB-touching modules are
 * dynamic-imported after that call.
 */
import { sync as icalSync } from "node-ical";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

// The base URL the dev server (and the fixture feeds baked into
// data/portfolio.example.json) run on. Override for a non-default port.
const BASE_URL = process.env.CALENDAR_SYNC_BASE_URL ?? "http://localhost:3000";

// UIDs committed in public/fixtures/calendar/*.ics — the sync writes these to
// bookings.external_ref, so they are the golden-path's stable proof keys.
const AIRBNB_HOUSE_UIDS = [
  "example-airbnb-house-0001@stayops-fixture",
  "example-airbnb-house-0002@stayops-fixture",
];
const FF_ADU_UIDS = ["example-ff-adu-0001@furnishedfinder-fixture"];
const ALL_FIXTURE_UIDS = [...AIRBNB_HOUSE_UIDS, ...FF_ADU_UIDS];

const failures: string[] = [];
function check(condition: boolean, message: string): void {
  if (condition) {
    console.log(`  PASS  ${message}`);
  } else {
    console.log(`  FAIL  ${message}`);
    failures.push(message);
  }
}

async function main(): Promise<void> {
  // --- 1. Trigger the real sync cron -------------------------------------
  const cronUrl = `${BASE_URL}/api/cron/calendar-sync`;
  const cronSecret = process.env.CRON_SECRET;
  const headers: Record<string, string> = {};
  if (cronSecret) headers.Authorization = `Bearer ${cronSecret}`;

  console.log(`\n[1/4] Triggering sync cron: GET ${cronUrl}`);
  let cronRes: Response;
  try {
    cronRes = await fetch(cronUrl, { headers });
  } catch (err) {
    console.error(
      `\nCannot reach ${cronUrl}. Is the dev server running (npm run dev)?\n${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    process.exit(1);
  }
  if (!cronRes.ok) {
    console.error(`\nsync cron returned ${cronRes.status}: ${await cronRes.text()}`);
    process.exit(1);
  }
  const summary = await cronRes.json();
  console.log(`  cron summary: ${JSON.stringify(summary)}`);

  // --- 2. Prove bookings ---------------------------------------------------
  // Dynamic import: env is loaded, so @/lib/db constructs against the real DB.
  const { db } = await import("../lib/db");
  const { bookings, units, workOrders } = await import("../lib/db/schema");
  const { inArray, and, eq } = await import("drizzle-orm");

  console.log(`\n[2/4] Bookings written by the sync (external_ref = fixture UID):`);
  const syncedBookings = await db
    .select()
    .from(bookings)
    .where(inArray(bookings.externalRef, ALL_FIXTURE_UIDS));

  const byUid = new Map(syncedBookings.map((b) => [b.externalRef, b]));
  for (const uid of ALL_FIXTURE_UIDS) {
    const b = byUid.get(uid);
    if (b) {
      console.log(
        `  - ${uid}: source=${b.source} status=${b.status} ` +
          `checkIn=${b.checkIn.toISOString().slice(0, 10)} ` +
          `checkOut=${b.checkOut.toISOString().slice(0, 10)} unit=${b.unitId}`,
      );
    }
    check(!!b, `booking exists for ${uid}`);
    if (b) {
      check(b.status === "confirmed", `  booking ${uid} is confirmed`);
    }
  }
  const airbnbBooking = AIRBNB_HOUSE_UIDS.map((u) => byUid.get(u)).find(Boolean);
  const ffBooking = byUid.get(FF_ADU_UIDS[0]);
  check(airbnbBooking?.source === "airbnb", "airbnb house booking has source=airbnb");
  check(
    ffBooking?.source === "furnished_finder",
    "furnished_finder ADU booking has source=furnished_finder",
  );

  // --- 3. Prove auto-turnover work orders ---------------------------------
  console.log(`\n[3/4] System auto-turnover work orders per synced booking:`);
  for (const b of syncedBookings) {
    const turnovers = await db
      .select()
      .from(workOrders)
      .where(
        and(
          eq(workOrders.bookingId, b.id),
          eq(workOrders.requestedBy, "system"),
          eq(workOrders.type, "cleaning"),
        ),
      );
    const wo = turnovers[0];
    if (wo) {
      console.log(
        `  - booking ${b.externalRef}: turnover ${wo.id} status=${wo.status} ` +
          `scheduledAt=${wo.scheduledAt?.toISOString().slice(0, 10)}`,
      );
    }
    check(
      turnovers.length === 1,
      `exactly one system cleaning turnover for ${b.externalRef}`,
    );
    check(
      wo?.scheduledAt?.getTime() === b.checkOut.getTime(),
      `  turnover for ${b.externalRef} is scheduled on the checkout day`,
    );
  }

  // --- 4. Prove the export feed re-parses ---------------------------------
  console.log(`\n[4/4] Export feed round-trip for the airbnb house unit:`);
  if (!airbnbBooking) {
    check(false, "export round-trip skipped — no airbnb booking to key the unit");
  } else {
    const [unit] = await db
      .select({ token: units.icalExportToken })
      .from(units)
      .where(eq(units.id, airbnbBooking.unitId));
    check(!!unit, "airbnb house unit resolves an ical_export_token");
    if (unit) {
      const feedUrl = `${BASE_URL}/api/ical/${unit.token}.ics`;
      console.log(`  GET ${feedUrl}`);
      const feedRes = await fetch(feedUrl);
      check(feedRes.ok, `export feed responds 200 (got ${feedRes.status})`);
      const feedText = await feedRes.text();
      check(
        feedText.startsWith("BEGIN:VCALENDAR"),
        "export feed is a VCALENDAR document",
      );
      // Re-parse our own output through node-ical (RFC 5545 round-trip).
      const parsed = icalSync.parseICS(feedText);
      const eventUids = Object.values(parsed)
        .filter((c) => (c as { type?: string }).type === "VEVENT")
        .map((c) => (c as { uid?: string }).uid);
      for (const b of syncedBookings.filter(
        (b) => b.unitId === airbnbBooking.unitId,
      )) {
        check(
          eventUids.includes(`${b.id}@stayops`),
          `export feed re-parses and contains VEVENT ${b.id}@stayops`,
        );
      }
    }
  }

  // --- Result --------------------------------------------------------------
  console.log("");
  if (failures.length > 0) {
    console.error(`GOLDEN PATH FAILED — ${failures.length} assertion(s) failed:`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("GOLDEN PATH PASSED — sync → bookings + turnovers + export feed all proven.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

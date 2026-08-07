/**
 * M1 / D2 — portfolio importer invariants against the seeded dev DB.
 *
 * Asserts the committed test world (data/portfolio.example.json):
 *   1. validates against the PortfolioFile schema,
 *   2. imports — creating a calendar_feeds row for every unit with an
 *      icalImportUrl (and exercising all three inferPlatform branches),
 *   3. is idempotent on re-run — same row ids, zero new creations.
 *
 * DB hygiene (same contract as tests/services.test.ts): load `.env.local` via
 * @next/env in development mode, self-skip cleanly when DATABASE_URL is missing,
 * and delete EVERY row this file CREATED in afterAll (child→parent order).
 *
 * Crucial: the example file is also the D7 golden-path world, so the owner may
 * have already imported it into the shared dev Neon. The importer reports
 * created vs updated per entity; cleanup deletes ONLY rows whose first import
 * returned `created` — so a pre-existing golden world is left intact while the
 * idempotency assertions still hold either way.
 *
 * lib/db constructs the Neon driver from process.env.DATABASE_URL at import
 * time, so — like services.test.ts — every DB-touching module is loaded via
 * dynamic import inside beforeAll, AFTER the env block below has run.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { loadEnvConfig } from "@next/env";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// vitest sets NODE_ENV=test and @next/env skips `.env.local` in test mode — but
// this suite hits the same dev Neon branch the app and seed script use, so load
// env the way they do (development mode), then restore NODE_ENV.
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
    "[tests/portfolio.test.ts] DATABASE_URL is not set (expected in .env.local) — " +
      "skipping portfolio import tests (D2). Point DATABASE_URL at the seeded dev " +
      "Neon branch and re-run `npm test` to execute them.",
  );
}

const describeDb = databaseUrl ? describe : describe.skip;

// Neon HTTP round-trips per query and the import chains many; give headroom.
const DB_TEST_TIMEOUT_MS = 30_000;

describeDb("portfolio importer (D2)", () => {
  type ImportModule = typeof import("@/lib/portfolio/importPortfolio");
  type SchemaModule = typeof import("@/lib/portfolio/schema");
  type DbModule = typeof import("@/lib/db");
  type DbSchemaModule = typeof import("@/lib/db/schema");

  let importPortfolio: ImportModule["importPortfolio"];
  let portfolioFileSchema: SchemaModule["portfolioFileSchema"];
  let db: DbModule["db"];
  let dbSchema: DbSchemaModule;
  let exampleData: unknown;

  // Ids CREATED by this run, deleted in afterAll (child→parent order).
  const created = {
    feeds: [] as string[],
    units: [] as string[],
    properties: [] as string[],
    contacts: [] as string[],
  };

  let firstResult: Awaited<ReturnType<ImportModule["importPortfolio"]>>;

  beforeAll(async () => {
    const [importMod, schemaMod, dbMod, dbSchemaMod] = await Promise.all([
      import("@/lib/portfolio/importPortfolio"),
      import("@/lib/portfolio/schema"),
      import("@/lib/db"),
      import("@/lib/db/schema"),
    ]);
    importPortfolio = importMod.importPortfolio;
    portfolioFileSchema = schemaMod.portfolioFileSchema;
    db = dbMod.db;
    dbSchema = dbSchemaMod;
    exampleData = JSON.parse(
      readFileSync(
        join(process.cwd(), "data", "portfolio.example.json"),
        "utf8",
      ),
    );
  });

  afterAll(async () => {
    if (!db || !dbSchema) return;
    // Feeds first: a feed created on a pre-existing (updated) unit would not be
    // covered by a unit cascade, so delete created feeds explicitly.
    if (created.feeds.length > 0) {
      await db
        .delete(dbSchema.calendarFeeds)
        .where(inArray(dbSchema.calendarFeeds.id, created.feeds));
    }
    if (created.units.length > 0) {
      await db
        .delete(dbSchema.units)
        .where(inArray(dbSchema.units.id, created.units));
    }
    if (created.properties.length > 0) {
      await db
        .delete(dbSchema.properties)
        .where(inArray(dbSchema.properties.id, created.properties));
    }
    if (created.contacts.length > 0) {
      await db
        .delete(dbSchema.contacts)
        .where(inArray(dbSchema.contacts.id, created.contacts));
    }
  });

  it("validates the committed example world against the schema", () => {
    const parsed = portfolioFileSchema.safeParse(exampleData);
    expect(parsed.success).toBe(true);
  });

  it(
    "imports the portfolio and creates a feed row per unit with an import URL",
    async () => {
      firstResult = await importPortfolio(exampleData);

      // Track only rows this run created, for a golden-world-safe cleanup.
      created.properties = firstResult.properties
        .filter((p) => p.action === "created")
        .map((p) => p.id);
      created.units = firstResult.units
        .filter((u) => u.action === "created")
        .map((u) => u.id);
      created.feeds = firstResult.feeds
        .filter((f) => f.action === "created")
        .map((f) => f.id);
      created.contacts = firstResult.contacts
        .filter((c) => c.action === "created")
        .map((c) => c.id);

      // Example world shape: 2 properties, 3 units, 3 feeds, 2 contacts.
      expect(firstResult.properties).toHaveLength(2);
      expect(firstResult.units).toHaveLength(3);
      expect(firstResult.feeds).toHaveLength(3);
      expect(firstResult.contacts).toHaveLength(2);

      // A calendar_feeds row exists for each imported unit, with all three
      // inferPlatform branches represented (airbnb + furnished_finder + other).
      const unitIds = firstResult.units.map((u) => u.id);
      const feedRows = await db
        .select()
        .from(dbSchema.calendarFeeds)
        .where(inArray(dbSchema.calendarFeeds.unitId, unitIds));
      expect(feedRows).toHaveLength(3);
      const platforms = new Set(feedRows.map((row) => row.platform));
      expect(platforms.has("airbnb")).toBe(true);
      expect(platforms.has("furnished_finder")).toBe(true);
      expect(platforms.has("other")).toBe(true);
    },
    DB_TEST_TIMEOUT_MS,
  );

  it(
    "is idempotent on re-run — same ids, zero new creations",
    async () => {
      const secondResult = await importPortfolio(exampleData);

      const ids = (
        entities: ReadonlyArray<{ id: string }>,
      ): string[] => entities.map((e) => e.id).sort();

      expect(ids(secondResult.properties)).toEqual(ids(firstResult.properties));
      expect(ids(secondResult.units)).toEqual(ids(firstResult.units));
      expect(ids(secondResult.feeds)).toEqual(ids(firstResult.feeds));
      expect(ids(secondResult.contacts)).toEqual(ids(firstResult.contacts));

      // A second run of the same file creates nothing new.
      expect(
        secondResult.properties.every((p) => p.action === "updated"),
      ).toBe(true);
      expect(secondResult.units.every((u) => u.action === "updated")).toBe(true);
      expect(secondResult.feeds.every((f) => f.action === "updated")).toBe(true);
      expect(
        secondResult.contacts.every((c) => c.action === "updated"),
      ).toBe(true);
    },
    DB_TEST_TIMEOUT_MS,
  );
});

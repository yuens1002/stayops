/**
 * Portfolio import — listing-photo persistence + rehost-once idempotency
 * (amendment 2026-08-09), against the seeded dev DB.
 *
 * `rehostPhotos` is MOCKED here (so no Blob/network is touched and global fetch
 * stays intact for the Neon HTTP driver); the importer's DB writes are real.
 * Asserts: (1) a unit with `photoUrls` persists the rehost output to
 * `units.photos`; (2) a re-import SKIPS rehosting a unit that already has
 * photos — `rehostPhotos` is called exactly once across both imports and the
 * stored photos are unchanged.
 *
 * DB hygiene mirrors tests/portfolio.test.ts: load `.env.local` via @next/env in
 * development mode, self-skip when DATABASE_URL is missing, and delete every row
 * this file created in afterAll (child→parent order). A unique property name
 * keeps this world from colliding with the seed or the example golden path on a
 * shared dev Neon.
 */
import { loadEnvConfig } from "@next/env";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { UnitPhoto } from "@/lib/db/schema";

const MOCK_PHOTOS: UnitPhoto[] = [
  { url: "https://blob.example.com/unit-photos/photo-rehost/aaa-1.jpg" },
  { url: "https://blob.example.com/unit-photos/photo-rehost/bbb-2.jpg" },
];

const { rehostPhotosMock } = vi.hoisted(() => ({
  rehostPhotosMock: vi.fn(async (): Promise<UnitPhoto[]> => MOCK_PHOTOS),
}));
vi.mock("@/lib/portfolio/rehostPhotos", () => ({ rehostPhotos: rehostPhotosMock }));

// Same env dance as tests/portfolio.test.ts: vitest sets NODE_ENV=test and
// @next/env skips `.env.local` in test mode, but this suite hits the dev Neon
// branch — load env in development mode, then restore NODE_ENV.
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
    "[tests/portfolio-photos.test.ts] DATABASE_URL is not set — skipping unit-photo " +
      "import tests. Point DATABASE_URL at the seeded dev Neon branch to run them.",
  );
}

const describeDb = databaseUrl ? describe : describe.skip;
const DB_TEST_TIMEOUT_MS = 30_000;

const SOURCE_PHOTO_URLS = [
  "https://cdn.example.com/photo-rehost/source-1.jpg",
  "https://cdn.example.com/photo-rehost/source-2.jpg",
];

/** A one-property, one-unit portfolio carrying source photoUrls to rehost. */
const photoPortfolio = {
  properties: [
    {
      ref: "photo-rehost-property",
      name: "Photo Rehost Test Property",
      address: "1 Rehost Way, Testville, OR 97000",
      units: [
        {
          ref: "photo-rehost-unit",
          label: "Rehost Unit",
          unitType: "whole_property" as const,
          maxGuests: 4,
          rates: [{ rateType: "per_night" as const, amountCents: 15000 }],
          photoUrls: SOURCE_PHOTO_URLS,
        },
      ],
    },
  ],
};

describeDb("portfolio import — unit photos (amendment 2026-08-09)", () => {
  type ImportModule = typeof import("@/lib/portfolio/importPortfolio");
  type DbModule = typeof import("@/lib/db");
  type DbSchemaModule = typeof import("@/lib/db/schema");

  let importPortfolio: ImportModule["importPortfolio"];
  let db: DbModule["db"];
  let dbSchema: DbSchemaModule;

  const created = { units: [] as string[], properties: [] as string[] };
  let firstResult: Awaited<ReturnType<ImportModule["importPortfolio"]>>;

  beforeAll(async () => {
    const [importMod, dbMod, dbSchemaMod] = await Promise.all([
      import("@/lib/portfolio/importPortfolio"),
      import("@/lib/db"),
      import("@/lib/db/schema"),
    ]);
    importPortfolio = importMod.importPortfolio;
    db = dbMod.db;
    dbSchema = dbSchemaMod;
  });

  afterAll(async () => {
    if (!db || !dbSchema) return;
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
  });

  it(
    "rehosts source photoUrls and persists the result to units.photos",
    async () => {
      firstResult = await importPortfolio(photoPortfolio);
      created.properties = firstResult.properties
        .filter((p) => p.action === "created")
        .map((p) => p.id);
      created.units = firstResult.units
        .filter((u) => u.action === "created")
        .map((u) => u.id);

      // rehostPhotos was invoked once, with the source URLs + the unit ref.
      expect(rehostPhotosMock).toHaveBeenCalledTimes(1);
      expect(rehostPhotosMock).toHaveBeenCalledWith(
        SOURCE_PHOTO_URLS,
        "photo-rehost-unit",
      );

      const unitId = firstResult.units[0]?.id;
      expect(unitId, "the rehost unit must have been imported").toBeDefined();
      const [row] = await db
        .select()
        .from(dbSchema.units)
        .where(inArray(dbSchema.units.id, [unitId!]));
      expect(row.photos).toEqual(MOCK_PHOTOS);
    },
    DB_TEST_TIMEOUT_MS,
  );

  it(
    "skips rehosting on re-import when the unit already has photos",
    async () => {
      const secondResult = await importPortfolio(photoPortfolio);

      // Same unit id, and rehostPhotos was NOT called a second time (the
      // existing non-empty photos short-circuit the rehost).
      expect(secondResult.units[0]?.id).toBe(firstResult.units[0]?.id);
      expect(rehostPhotosMock).toHaveBeenCalledTimes(1);

      // Stored photos are unchanged.
      const unitId = firstResult.units[0]!.id;
      const [row] = await db
        .select()
        .from(dbSchema.units)
        .where(inArray(dbSchema.units.id, [unitId]));
      expect(row.photos).toEqual(MOCK_PHOTOS);
    },
    DB_TEST_TIMEOUT_MS,
  );
});

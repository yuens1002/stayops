/**
 * Shared DB-test harness — env loading + a lazy Drizzle handle.
 *
 * DB-touching suites (seed invariants, service invariants, ingestion) all need
 * the same dev Neon branch the app and seed script use. vitest sets
 * NODE_ENV=test and `@next/env` deliberately skips `.env.local` in test mode,
 * so we load env in development mode exactly as drizzle.config.ts /
 * scripts/seed.ts / tests/seed.test.ts do, then restore NODE_ENV.
 *
 * `neon()` throws when DATABASE_URL is unset, so the modules under test (which
 * construct `@/lib/db` at import time) must be imported LAZILY — a suite gates
 * on {@link DATABASE_URL} with `describe.skip` and only dynamic-imports the code
 * under test inside the guarded block, keeping `npm test` green offline.
 */
import { loadEnvConfig } from "@next/env";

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

/** Present only when the dev Neon branch is configured (skip guard otherwise). */
export const DATABASE_URL = process.env.DATABASE_URL;

/** Neon HTTP round-trips per query — give DB tests headroom over the 5s default. */
export const DB_TEST_TIMEOUT_MS = 30_000;

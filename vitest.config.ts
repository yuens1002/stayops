import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

/**
 * T1 / D7 — vitest runner config (docs/features/t1-contracts/plan.md).
 *
 * Contract + seed invariant suites live under `tests/`. DB-touching tests load
 * `.env.local` themselves via `@next/env` (same pattern as drizzle.config.ts /
 * scripts/seed.ts) and self-skip with a clear message when DATABASE_URL is
 * missing, so `npm test` is deterministic and non-interactive everywhere.
 *
 * The `@/` alias mirrors tsconfig `paths` so suites (and the `lib/*` modules
 * they import, which reference siblings via `@/…`) resolve under vitest, which
 * does not read tsconfig paths on its own. Track F adds `.tsx` suites
 * (component render tests against the A2UI renderer), so `include` covers both.
 */
export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",
  },
});

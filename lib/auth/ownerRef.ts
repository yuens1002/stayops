/**
 * Owner participant-ref resolution for owner-surface PAGES and their data
 * endpoints (Iteration 3 / D5).
 *
 * The agent transport resolves the owner from the Clerk session and fails
 * closed to a 401 when there is none ({@link import("@/lib/agent/caller")}).
 * A read-only owner PAGE cannot 401 the same way in local dev, where Clerk keys
 * are unprovisioned (see proxy.ts) — so this resolver keeps the same "Clerk is
 * the source of truth" rule but adds ONE dev-only fallback: outside production,
 * an unauthenticated request resolves to {@link DEV_OWNER_REF}, the same ref the
 * seed keys the demo owner's threads and read watermark by. In production an
 * unauthenticated request resolves to `null` (the caller decides: the `(app)`
 * shell is Clerk-gated), never a defaulted identity.
 *
 * Server-only (imports `@clerk/nextjs/server`); never reaches the client bundle.
 */
import { auth } from "@clerk/nextjs/server";

/**
 * The demo owner participant ref. Matches `SEED_OWNER_REF` in `scripts/seed.ts`,
 * so the dev fallback reads the exact threads + read watermark the seed writes.
 */
export const DEV_OWNER_REF = "seed-owner";

/**
 * The signed-in owner's participant ref: the Clerk user id when a session
 * resolves; in non-production, {@link DEV_OWNER_REF} when it does not (Clerk
 * throws when its middleware never ran — unprovisioned dev keys); `null`
 * otherwise. Never a defaulted identity in production.
 */
export async function resolveOwnerRef(): Promise<string | null> {
  try {
    const { userId } = await auth();
    if (userId) return userId;
  } catch {
    // Clerk middleware did not run (dev keys unprovisioned) — treat as no
    // session and fall through to the dev fallback below.
  }
  if (process.env.NODE_ENV !== "production") return DEV_OWNER_REF;
  return null;
}

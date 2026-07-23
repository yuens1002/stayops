/**
 * Caller resolution for the transport endpoints (Track B / D9, AC-FN-10).
 *
 * Every request that reaches the agent pipe or the upload endpoint carries an
 * identity resolved SERVER-SIDE — the client never states which surface it is
 * beyond the route it hit, and never supplies its own scope ids:
 *
 *  - owner       → Clerk session (`auth()`; the `(app)` shell, PLAN.md "Roles")
 *  - guest       → `guest_sessions` token → its booking (D5 `verifyGuestToken`)
 *  - contractor  → `contact_tokens` token → its contact (D5 `verifyContactToken`)
 *
 * Token surfaces present their token as `Authorization: Bearer <token>` — one
 * mechanism for all three endpoints (stream, action, uploads). Any failure
 * (missing/expired/revoked/unknown) resolves to a 401 and NEVER to a partial
 * or defaulted scope: the token helpers already fail closed.
 *
 * The resolved scope is exactly the pipe's per-surface scoping fields, so a
 * route can spread it straight into {@link import("./pipe").RunAgentPipeInput}.
 */
import { auth } from "@clerk/nextjs/server";

import { verifyContactToken, verifyGuestToken } from "@/lib/tokens";

import type { AgentSurface } from "./pipe";

export const AGENT_SURFACES = ["owner", "guest", "contractor"] as const;

export function isAgentSurface(value: string): value is AgentSurface {
  return (AGENT_SURFACES as readonly string[]).includes(value);
}

/** Server-resolved caller identity — mirrors the pipe's per-surface scoping. */
export type AgentCallerScope =
  | { surface: "owner"; ownerRef: string }
  | { surface: "guest"; bookingId: string }
  | { surface: "contractor"; contactId: string };

/** A refusal the route turns into its error response verbatim. */
export interface CallerRejection {
  ok: false;
  status: number;
  code: "unauthorized";
  message: string;
}

export type ResolveCallerResult =
  | { ok: true; scope: AgentCallerScope }
  | CallerRejection;

const UNAUTHORIZED_STATUS = 401;

function reject(message: string): CallerRejection {
  return {
    ok: false,
    status: UNAUTHORIZED_STATUS,
    code: "unauthorized",
    message,
  };
}

const BEARER_PREFIX = "Bearer ";

/** The `Authorization: Bearer <token>` value, or null when absent/malformed. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header || !header.startsWith(BEARER_PREFIX)) return null;
  const token = header.slice(BEARER_PREFIX.length).trim();
  return token || null;
}

/**
 * The Clerk user id of the signed-in owner, or null. Clerk throws when its
 * middleware did not run (keys unprovisioned in dev — see proxy.ts); that is
 * an unauthenticated request as far as this endpoint is concerned, not a 500.
 */
async function clerkOwnerRef(): Promise<string | null> {
  try {
    const { userId } = await auth();
    return userId ?? null;
  } catch {
    return null;
  }
}

/**
 * Resolve the caller for a specific surface. The surface comes from the route,
 * so an owner token can never open a guest stream and vice versa.
 */
export async function resolveAgentCaller(
  request: Request,
  surface: AgentSurface,
  now: Date = new Date(),
): Promise<ResolveCallerResult> {
  if (surface === "owner") {
    const ownerRef = await clerkOwnerRef();
    if (!ownerRef) return reject("owner surface requires a Clerk session");
    return { ok: true, scope: { surface: "owner", ownerRef } };
  }

  const token = bearerToken(request);
  if (!token) {
    return reject(
      `${surface} surface requires an Authorization: Bearer <token> header`,
    );
  }

  if (surface === "guest") {
    const resolution = await verifyGuestToken(token, now);
    if (!resolution) return reject("guest token is invalid or expired");
    return {
      ok: true,
      scope: { surface: "guest", bookingId: resolution.booking.id },
    };
  }

  const verified = await verifyContactToken(token, now);
  if (!verified) return reject("contractor token is invalid, expired, or revoked");
  return {
    ok: true,
    scope: { surface: "contractor", contactId: verified.contact.id },
  };
}

/**
 * Resolve a caller on a surface-agnostic endpoint (uploads): a Clerk session
 * OR either token type. Fails closed to a 401 when none resolves.
 */
export async function resolveAnyCaller(
  request: Request,
  now: Date = new Date(),
): Promise<ResolveCallerResult> {
  const ownerRef = await clerkOwnerRef();
  if (ownerRef) return { ok: true, scope: { surface: "owner", ownerRef } };

  const token = bearerToken(request);
  if (!token) {
    return reject(
      "a Clerk session or an Authorization: Bearer <token> header is required",
    );
  }

  // Both verifiers reject a wrong-prefix token before any DB round trip, so
  // trying each costs at most one lookup.
  const contractor = await verifyContactToken(token, now);
  if (contractor) {
    return {
      ok: true,
      scope: { surface: "contractor", contactId: contractor.contact.id },
    };
  }

  const guest = await verifyGuestToken(token, now);
  if (guest) {
    return { ok: true, scope: { surface: "guest", bookingId: guest.booking.id } };
  }

  return reject("token is invalid, expired, or revoked");
}

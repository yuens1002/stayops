/**
 * `OwnerAgentMount` — M1 / D4 + D5. The server seam for the owner agent sheet.
 *
 * A server component (no `"use client"`) so it can run the cold-start
 * rehydration read on the server and hand the result to the client chrome as a
 * plain, serialisable prop. The D5 integration contract, end to end:
 *
 *   resolveOwnerRef()  →  loadOwnerAgentRehydration(ownerRef)  →  initialEnvelopes
 *
 * The owner's persisted transcript + any still-pending confirm surfaces are read
 * from Postgres and seeded into the owner `SseTransportProvider` (mounted inside
 * `OwnerChrome`) BEFORE the first live turn — so a browser reload restores the
 * conversation and any gate the owner still owes a decision on.
 *
 * An unauthenticated request (only reachable outside the Clerk-gated `(app)`
 * shell) resolves to no owner ref and mounts the chrome cold — an empty, idle
 * transport, identical to a first-time owner with no history.
 *
 * Server-only (its imports pull `@clerk/nextjs/server` + the db); never reaches
 * the client bundle.
 */
import type { ServerEnvelope } from "@/lib/a2ui/protocol";
import { loadOwnerAgentRehydration } from "@/lib/agent/rehydrate";
import { resolveOwnerRef } from "@/lib/auth/ownerRef";

import { OwnerChrome } from "./OwnerChrome";

export async function OwnerAgentMount() {
  const ownerRef = await resolveOwnerRef();
  const envelopes: ServerEnvelope[] = ownerRef
    ? (await loadOwnerAgentRehydration(ownerRef)).envelopes
    : [];

  return <OwnerChrome initialEnvelopes={envelopes} />;
}

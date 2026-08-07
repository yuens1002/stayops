"use client";

/**
 * `<AgentSurface />` — Track F / D7 (AC-FN-3). **The provider mount + swap site.**
 *
 * Wraps the chat stream in the session + transport providers. This is the one
 * place the concrete transport is named, so replacing the fixture stub with the
 * real SSE client at M1 is a single-line substitution here — every consumer
 * reads the feed through `useTransport()`, so nothing else changes.
 */
import { useState } from "react";

import type { ServerEnvelope } from "@/lib/a2ui/protocol";
import type { Session } from "@/lib/a2ui/session";

import { ContractorNavProvider } from "./contractor/ContractorNavContext";
import type { PublicThreadData } from "./messages/thread-model";
import { PublicSurface } from "./PublicSurface";
import { SessionProvider } from "./session/SessionContext";
import { FixtureStreamProvider } from "./transport/FixtureStreamProvider";

/** A stream per contractor work order, keyed by `WorkOrderNav.id` (D9). */
export type WorkOrderStreams = Record<string, ServerEnvelope[]>;

export function AgentSurface({
  session,
  stream,
  workOrderStreams,
  messageThread,
}: {
  session: Session;
  /**
   * Fixture envelopes replayed by the stub (guest concierge — a single stream).
   * Removed when SSE lands (M1).
   */
  stream?: ServerEnvelope[];
  /**
   * Contractor drill-down streams, one per work order (D9). The active work
   * order (owned here, the transport seam) selects which one is replayed — the
   * M1-shaped model where the SSE client subscribes per active work order.
   */
  workOrderStreams?: WorkOrderStreams;
  /**
   * The party's own single-thread history (Iteration 3 / D9), resolved
   * server-side from the token. Handed to `<PublicSurface />` for the Messages
   * nav-chip view; this is REAL DB data, distinct from the fixture stream stub.
   */
  messageThread?: PublicThreadData;
}) {
  // Active work order for the contractor drill-down; guests never read this.
  const [activeWorkOrderId, setActiveWorkOrderId] = useState(() =>
    session.kind === "contractor" ? (session.workOrders[0]?.id ?? "") : "",
  );

  const script =
    session.kind === "contractor"
      ? (workOrderStreams?.[activeWorkOrderId] ?? [])
      : (stream ?? []);

  const surface = (
    /*
     * ─────────────────────── TRANSPORT SWAP SITE (M1) ───────────────────────
     * TODAY (Track F, no backend): replay fixture envelopes over a fake stream.
     *
     * AT M1, swap ONLY this element for the real SSE client, e.g.
     *
     *     <SseTransportProvider surface={session.kind} authToken={session.token}>
     *       <PublicSurface />
     *     </SseTransportProvider>
     *
     * The client POSTs the turn to `/api/agent/{surface}` and streams the SSE
     * envelopes back into the same TransportContext this stub publishes.
     *
     * Both providers publish the same TransportContext, and <AgentStream /> +
     * every catalog card read it through useTransport(). No consumer imports a
     * provider, so this is the only line that moves — swap the `script` source
     * (here the active work order's stream) for the live subscription and
     * nothing downstream changes.
     * ─────────────────────────────────────────────────────────────────────────
     */
    <FixtureStreamProvider script={script}>
      <PublicSurface messageThread={messageThread} />
    </FixtureStreamProvider>
  );

  return (
    <SessionProvider session={session}>
      {session.kind === "contractor" ? (
        <ContractorNavProvider
          value={{
            workOrders: session.workOrders,
            activeWorkOrderId,
            setActiveWorkOrderId,
          }}
        >
          {surface}
        </ContractorNavProvider>
      ) : (
        surface
      )}
    </SessionProvider>
  );
}

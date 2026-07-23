"use client";

/**
 * `<AgentSurface />` — Track F / D7 (AC-FN-3). **The provider mount + swap site.**
 *
 * Wraps the chat stream in the session + transport providers. This is the one
 * place the concrete transport is named, so replacing the fixture stub with the
 * real SSE client at M1 is a single-line substitution here — every consumer
 * reads the feed through `useTransport()`, so nothing else changes.
 */
import type { ServerEnvelope } from "@/lib/a2ui/protocol";
import type { Session } from "@/lib/a2ui/session";

import { AgentStream } from "./AgentStream";
import { SessionProvider } from "./session/SessionContext";
import { FixtureStreamProvider } from "./transport/FixtureStreamProvider";

export function AgentSurface({
  session,
  stream,
}: {
  session: Session;
  /** Fixture envelopes replayed by the stub. Removed when SSE lands (M1). */
  stream: ServerEnvelope[];
}) {
  return (
    <SessionProvider session={session}>
      {/*
       * ─────────────────────── TRANSPORT SWAP SITE (M1) ───────────────────────
       * TODAY (Track F, no backend): replay fixture envelopes over a fake stream.
       *
       * AT M1, swap ONLY this element for the real SSE client, e.g.
       *
       *     <SseTransportProvider url={`/api/a2ui/stream/${session.token}`}>
       *       <AgentStream />
       *     </SseTransportProvider>
       *
       * Both providers publish the same TransportContext, and <AgentStream /> +
       * every catalog card read it through useTransport(). No consumer imports a
       * provider, so this is the only line that moves — drop the `stream` prop
       * and the fixture import at the call sites and nothing downstream changes.
       * ─────────────────────────────────────────────────────────────────────────
       */}
      <FixtureStreamProvider script={stream}>
        <AgentStream />
      </FixtureStreamProvider>
    </SessionProvider>
  );
}

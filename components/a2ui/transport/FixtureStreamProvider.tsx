"use client";

/**
 * Fixture stream provider — Track F / D7 (AC-FN-3). **This is the stub.**
 *
 * Replays a fixed `script` of server envelopes over a *fake stream* — one
 * envelope every `STEP_MS`, accumulating into `TransportState` exactly as the
 * real SSE client will once it lands (M1). It publishes through the shared
 * `TransportContext`, so it is a drop-in for the future `SseTransportProvider`.
 *
 * ── Do not import this from a UI component. ──────────────────────────────────
 * The ONLY caller is the `<AgentSurface />` swap site, which is where the
 * fixture → SSE substitution happens. Everything else reads the feed through
 * `useTransport()` (see `TransportContext`), so this file never appears in a
 * card's or the stream's import graph.
 */
import { useEffect, useState, type ReactNode } from "react";

import type { ServerEnvelope } from "@/lib/a2ui/protocol";

import {
  TransportContextProvider,
  type TransportState,
} from "./TransportContext";

/** Delay between successive fake-stream envelopes. */
const STEP_MS = 350;

export function FixtureStreamProvider({
  script,
  children,
}: {
  /** Envelopes to replay, in the order the server would emit them. */
  script: ServerEnvelope[];
  children: ReactNode;
}) {
  const [state, setState] = useState<TransportState>({
    envelopes: [],
    status: "connecting",
  });

  useEffect(() => {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];

    // Fake stream: emit one envelope per tick, mirroring SSE `a2ui.*` events.
    // All setState happens inside the async timeout callbacks (never
    // synchronously in the effect body); the first tick resets the buffer so a
    // `script` swap starts clean without a synchronous reset.
    script.forEach((envelope, index) => {
      timers.push(
        setTimeout(
          () => {
            if (cancelled) return;
            setState((prev) => ({
              envelopes:
                index === 0 ? [envelope] : [...prev.envelopes, envelope],
              status: index === script.length - 1 ? "done" : "streaming",
            }));
          },
          STEP_MS * (index + 1),
        ),
      );
    });

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [script]);

  return (
    <TransportContextProvider value={state}>
      {children}
    </TransportContextProvider>
  );
}

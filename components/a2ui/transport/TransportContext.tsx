"use client";

/**
 * Transport context — Track F / D7 (AC-FN-3).
 *
 * The single seam between the A2UI surface UI and its envelope source. Every
 * consumer (the chat stream and, transitively, the catalog cards) reads the
 * server → client envelope feed through `useTransport()` — NEVER by importing a
 * concrete provider. That is what makes the fixture-stub → real-SSE swap a
 * one-line change at the `<AgentSurface />` swap site: both providers publish
 * the same `TransportState` through this context, so nothing downstream moves.
 *
 * A provider (today `FixtureStreamProvider`; at M1 an `SseTransportProvider`)
 * owns the effect that pulls envelopes from its source, accumulates them into
 * `envelopes` in wire order, and republishes on each arrival.
 */
import { createContext, useContext } from "react";

import type { ServerEnvelope } from "@/lib/a2ui/protocol";

export type TransportStatus =
  | "connecting"
  | "streaming"
  | "done"
  | "error";

export interface TransportState {
  /** Envelopes received so far, in wire order. Append-only within a session. */
  envelopes: ServerEnvelope[];
  status: TransportStatus;
}

const TransportContext = createContext<TransportState | null>(null);

/**
 * Providers render this to publish the feed. UI components must NOT use it
 * directly — they read the feed through `useTransport()`.
 */
export const TransportContextProvider = TransportContext.Provider;

/** The live envelope feed. Throws outside a transport provider. */
export function useTransport(): TransportState {
  const state = useContext(TransportContext);
  if (!state) {
    throw new Error("useTransport must be used within a transport provider");
  }
  return state;
}

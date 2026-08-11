"use client";

/**
 * Send seam — M1 / D3. The client → server half of the transport seam.
 *
 * `TransportContext` carries the server → client envelope feed; this carries the
 * one thing a live transport also needs and the fixture stub does not: a way to
 * START a turn. Kept in its own file for the SAME reason the transport seam is:
 * a consumer (the owner sheet's composer) reads `useTransportSend()` and NEVER
 * imports a concrete provider, so a fixture ↔ SSE swap moves no consumer code.
 *
 * The fixture provider does not supply this (it auto-plays a script), so
 * `useTransportSend()` returns `null` outside a live provider — a composer wired
 * against it stays inert under the stub, exactly as it does today.
 */
import { createContext, useContext } from "react";

/**
 * Starts one agent turn with the user's text. Idempotent-by-turn: a live
 * provider ignores a call made while a turn is already streaming (one turn at a
 * time is the server's model).
 */
export type SendFn = (text: string) => void;

const SendContext = createContext<SendFn | null>(null);

export const SendContextProvider = SendContext.Provider;

/**
 * The turn-starter, or `null` when no live transport is mounted (e.g. under the
 * fixture stub). Consumers treat `null` as "sending is not wired here".
 */
export function useTransportSend(): SendFn | null {
  return useContext(SendContext);
}

"use client";

/**
 * Action seam — M1 / D4. The client → server half for SURFACE actions.
 *
 * `SendContext` starts a chat turn (`POST /api/agent/<surface>`); this starts a
 * SURFACE action (`POST /api/agent/action`) — a tap on a rendered A2UI surface,
 * the owner sheet's `ConfirmCard` confirm/cancel handshake being the only one
 * this wave needs. Kept in its own file for the SAME reason the transport seam
 * is: a consumer (the confirm-card wrapper) reads `useTransportAction()` and
 * NEVER imports a concrete provider, so a fixture ↔ SSE swap moves no consumer.
 *
 * The action route re-derives the confirmation gate from the `ClientAction`
 * server-side, so a live provider POSTs the action + the current transcript and
 * streams the resulting envelopes into the SAME `TransportState` the chat turn
 * feeds. The fixture stub supplies neither send nor action, so this returns
 * `null` there and a wrapper wired against it stays inert.
 *
 * Contract-scoped import only (`lib/a2ui/protocol` — the `ClientAction` shape);
 * never `lib/agent/*`, which would drag the db into the browser bundle.
 */
import { createContext, useContext } from "react";

import type { ClientAction } from "@/lib/a2ui/protocol";

/**
 * Dispatches one surface interaction to `/api/agent/action`. Idempotent-by-turn:
 * a live provider ignores a call made while a turn is already streaming (one
 * turn at a time is the server's model, shared with `send`).
 */
export type ActionFn = (action: ClientAction) => void;

const ActionContext = createContext<ActionFn | null>(null);

export const ActionContextProvider = ActionContext.Provider;

/**
 * The surface-action dispatcher, or `null` when no live transport is mounted
 * (e.g. under the fixture stub). Consumers treat `null` as "actions are not
 * wired here".
 */
export function useTransportAction(): ActionFn | null {
  return useContext(ActionContext);
}

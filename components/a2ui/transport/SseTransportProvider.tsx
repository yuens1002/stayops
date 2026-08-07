"use client";

/**
 * `<SseTransportProvider />` — M1 / D3. **The live transport.**
 *
 * The real client that replaces `FixtureStreamProvider` at the `<AgentSurface />`
 * swap site. On `send(text)` it POSTs the turn to `/api/agent/<surface>`, reads
 * the SSE response body, decodes each `a2ui.*` frame (`./sse`), and accumulates
 * the envelopes into the SAME `TransportState` published through the shared
 * `TransportContext` — so every consumer keeps reading the feed through
 * `useTransport()` and nothing downstream moves. It is a drop-in: the only extra
 * capability over the stub is starting a turn, exposed through the sibling
 * `SendContext` (`useTransportSend()`), which the stub simply does not supply.
 *
 * Contract-scoped imports only: this file (and everything under
 * `components/a2ui/transport/`) imports from `lib/a2ui/protocol.ts` — the frozen,
 * client-safe contract — and NEVER from `lib/agent/*`, which pulls the db, the
 * pipe, and Clerk into what must stay a browser bundle.
 *
 * Turn model (mirrors the server): ONE turn in flight at a time; assistant prose
 * arrives as a single `message` envelope at turn end (no token deltas), so the
 * status shows `"streaming"` from the POST until the stream closes.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { parseSseEnvelopes } from "./sse";
import { SendContextProvider, type SendFn } from "./SendContext";
import {
  TransportContextProvider,
  type TransportState,
} from "./TransportContext";

/**
 * The three tokenized agent surfaces. Declared locally rather than imported from
 * `lib/agent/pipe` on purpose — see the import-scope note in the file header.
 */
export type SurfaceKind = "owner" | "guest" | "contractor";

/**
 * Cap on turns replayed to the server in one request. Mirrors `MAX_TURN_MESSAGES`
 * in `lib/agent/transport.ts` (the request schema's own bound) — kept as a local
 * literal because that module is not client-importable (it pulls in the db).
 */
const MAX_REPLAY_TURNS = 50;

/** A turn the client replays as context — only ever `user`/`assistant`. */
interface Turn {
  role: "user" | "assistant";
  content: string;
}

/** A transport-level failure the renderer must show (on-contract error envelope). */
function transportError(code: string, message: string): TransportState["envelopes"][number] {
  return { type: "error", code, message };
}

const IDLE_STATE: TransportState = { envelopes: [], status: "done" };

export function SseTransportProvider({
  surface,
  authToken,
  children,
}: {
  /** Selects the endpoint segment + toolset server-side: `/api/agent/<surface>`. */
  surface: SurfaceKind;
  /**
   * The D5 token for guest/contractor surfaces, sent as `Authorization: Bearer`.
   * Owner needs none — same-origin fetch carries the Clerk session cookie.
   */
  authToken?: string;
  children: ReactNode;
}) {
  const [state, setState] = useState<TransportState>(IDLE_STATE);

  // The replayed transcript lives in a ref so `send` reads the latest turns
  // synchronously (append-only, never closure-captured stale).
  const transcriptRef = useRef<Turn[]>([]);
  // One turn at a time: a send while a turn is streaming is ignored.
  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  // Guards against publishing after unmount (the aborted read rejects, but a
  // setState may already be scheduled).
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const publish = useCallback(
    (next: (prev: TransportState) => TransportState) => {
      if (!mountedRef.current) return;
      setState(next);
    },
    [],
  );

  const send = useCallback<SendFn>(
    (text) => {
      const content = text.trim();
      if (!content || inFlightRef.current) return;

      inFlightRef.current = true;
      transcriptRef.current = [...transcriptRef.current, { role: "user", content }];

      const controller = new AbortController();
      abortRef.current = controller;

      // POST in flight, no bytes yet.
      publish((prev) => ({ ...prev, status: "connecting" }));

      void (async () => {
        try {
          const response = await fetch(`/api/agent/${surface}`, {
            method: "POST",
            signal: controller.signal,
            headers: {
              "Content-Type": "application/json",
              ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
            },
            body: JSON.stringify({
              messages: transcriptRef.current.slice(-MAX_REPLAY_TURNS),
            }),
          });

          if (!response.ok || !response.body) {
            // Non-2xx is JSON (`AgentErrorBody`), never a partial SSE stream.
            const message = await errorBodyMessage(response);
            publish((prev) => ({
              envelopes: [...prev.envelopes, transportError("transport_failed", message)],
              status: "error",
            }));
            return;
          }

          publish((prev) => ({ ...prev, status: "streaming" }));

          for await (const envelope of parseSseEnvelopes(response.body)) {
            if (envelope.type === "message" && envelope.role === "assistant") {
              transcriptRef.current = [
                ...transcriptRef.current,
                { role: "assistant", content: envelope.content },
              ];
            }
            publish((prev) => ({
              envelopes: [...prev.envelopes, envelope],
              status: "streaming",
            }));
          }

          publish((prev) => ({ ...prev, status: "done" }));
        } catch (error) {
          // An unmount/replace aborts the turn deliberately — not an error to show.
          if (controller.signal.aborted) return;
          publish((prev) => ({
            envelopes: [
              ...prev.envelopes,
              transportError("transport_failed", errorMessage(error)),
            ],
            status: "error",
          }));
        } finally {
          inFlightRef.current = false;
          if (abortRef.current === controller) abortRef.current = null;
        }
      })();
    },
    [surface, authToken, publish],
  );

  return (
    <TransportContextProvider value={state}>
      <SendContextProvider value={send}>{children}</SendContextProvider>
    </TransportContextProvider>
  );
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** Reads the `AgentErrorBody` message off a non-2xx response, defensively. */
async function errorBodyMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      body &&
      typeof body === "object" &&
      "error" in body &&
      body.error &&
      typeof body.error === "object" &&
      "message" in body.error &&
      typeof (body.error as { message: unknown }).message === "string"
    ) {
      return (body.error as { message: string }).message;
    }
  } catch {
    // fall through to the status-line default
  }
  return `Request failed (${response.status}).`;
}

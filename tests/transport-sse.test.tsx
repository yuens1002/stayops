/**
 * M1 / D3 — SSE client transport.
 *
 * Two layers, no live endpoint (the AI Gateway key is absent this wave — every
 * stream here is fabricated):
 *
 *   1. The pure parser (`parseSseEnvelopes`) decodes server-format `a2ui.*`
 *      frames into validated envelopes, IN ORDER, tolerant of a chunk boundary
 *      that lands mid-JSON, and skips a malformed / off-contract frame rather
 *      than aborting.
 *   2. The provider (`SseTransportProvider`) accumulates those envelopes into the
 *      shared `TransportState` read via `useTransport()`, drives the status
 *      `connecting → streaming → done` across a turn, exposes `send()` through
 *      `useTransportSend()`, POSTs the turn to `/api/agent/<surface>`, and
 *      surfaces a non-2xx JSON error as an `error` envelope + `"error"` status.
 *
 * Frames are built from the frozen protocol contract (`sseEventName`) — NOT from
 * `lib/agent/transport.ts`, which would drag the db into a DB-less suite.
 *
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  sseEventName,
  type ServerEnvelope,
} from "../lib/a2ui/protocol";
import { parseSseEnvelopes } from "../components/a2ui/transport/sse";
import { SseTransportProvider } from "../components/a2ui/transport/SseTransportProvider";
import { useTransport } from "../components/a2ui/transport/TransportContext";
import { useTransportSend } from "../components/a2ui/transport/SendContext";

// ---------------------------------------------------------------------------
// Fixtures + stream helpers
// ---------------------------------------------------------------------------

const MESSAGE_ENVELOPE: ServerEnvelope = {
  type: "message",
  messageId: "msg-1",
  role: "assistant",
  content: "On it — created the work order.",
};

const RECEIPT_ENVELOPE: ServerEnvelope = {
  type: "receipt",
  toolInvocationId: "ti-1",
  toolName: "create_work_order",
  status: "done",
  outcome: "WO #483 created",
  href: "/owner/work-orders/483",
};

const ERROR_ENVELOPE: ServerEnvelope = {
  type: "error",
  code: "tool_failed",
  message: "The vendor lookup timed out.",
};

/** One SSE frame, exactly as the server's `encodeSseEvent` writes it. */
function frame(envelope: ServerEnvelope): string {
  return `event: ${sseEventName(envelope.type)}\ndata: ${JSON.stringify(envelope)}\n\n`;
}

/** A `ReadableStream<Uint8Array>` over the given text/byte chunks, then closed. */
function streamOf(chunks: readonly (string | Uint8Array)[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(typeof chunk === "string" ? encoder.encode(chunk) : chunk);
      }
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<ServerEnvelope[]> {
  const out: ServerEnvelope[] = [];
  for await (const envelope of parseSseEnvelopes(stream)) out.push(envelope);
  return out;
}

// ---------------------------------------------------------------------------
// Layer 1 — parser
// ---------------------------------------------------------------------------

describe("parseSseEnvelopes (D3)", () => {
  it("decodes frames into validated envelopes in wire order", async () => {
    const wire = frame(RECEIPT_ENVELOPE) + frame(MESSAGE_ENVELOPE);
    const envelopes = await collect(streamOf([wire]));
    expect(envelopes).toEqual([RECEIPT_ENVELOPE, MESSAGE_ENVELOPE]);
  });

  it("reassembles a frame whose JSON is split across two chunks", async () => {
    const wire = frame(RECEIPT_ENVELOPE) + frame(MESSAGE_ENVELOPE);
    // Cut mid-JSON of the first frame's data payload.
    const cut = wire.indexOf("WO #483");
    const envelopes = await collect(
      streamOf([wire.slice(0, cut), wire.slice(cut)]),
    );
    expect(envelopes).toEqual([RECEIPT_ENVELOPE, MESSAGE_ENVELOPE]);
  });

  it("emits a final frame that the server closed without a trailing blank line", async () => {
    const wire = `event: ${sseEventName("error")}\ndata: ${JSON.stringify(ERROR_ENVELOPE)}`;
    const envelopes = await collect(streamOf([wire]));
    expect(envelopes).toEqual([ERROR_ENVELOPE]);
  });

  it("skips a malformed or off-contract frame without aborting the stream", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const wire =
      "event: a2ui.message\ndata: {not json}\n\n" +
      'event: a2ui.message\ndata: {"type":"nope"}\n\n' +
      frame(RECEIPT_ENVELOPE);
    const envelopes = await collect(streamOf([wire]));
    expect(envelopes).toEqual([RECEIPT_ENVELOPE]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Layer 2 — provider
// ---------------------------------------------------------------------------

/** Probe: records status on every render and drives a turn on click. */
function Probe({ statusLog }: { statusLog: string[] }) {
  const { envelopes, status } = useTransport();
  const send = useTransportSend();
  statusLog.push(status);
  return (
    <div>
      <button type="button" onClick={() => send?.("make a work order")}>
        send
      </button>
      <output data-testid="status">{status}</output>
      <ul data-testid="feed">
        {envelopes.map((envelope, index) => (
          <li key={index}>{`${envelope.type}:${describe_(envelope)}`}</li>
        ))}
      </ul>
    </div>
  );
}

function describe_(envelope: ServerEnvelope): string {
  if (envelope.type === "receipt") return envelope.outcome;
  if (envelope.type === "message") return envelope.content;
  if (envelope.type === "error") return envelope.message;
  return envelope.type;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SseTransportProvider (D3)", () => {
  it("POSTs the turn and accumulates the SSE feed with connecting→streaming→done", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: streamOf([frame(RECEIPT_ENVELOPE) + frame(MESSAGE_ENVELOPE)]),
    });
    vi.stubGlobal("fetch", fetchMock);

    const statusLog: string[] = [];
    render(
      <SseTransportProvider surface="owner">
        <Probe statusLog={statusLog} />
      </SseTransportProvider>,
    );

    expect(screen.getByTestId("status").textContent).toBe("done"); // idle
    fireEvent.click(screen.getByText("send"));

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("done");
      expect(screen.getByTestId("feed").children).toHaveLength(2);
    });

    // Envelopes accumulated in wire order.
    const items = Array.from(screen.getByTestId("feed").children).map(
      (li) => li.textContent,
    );
    expect(items).toEqual([
      "receipt:WO #483 created",
      "message:On it — created the work order.",
    ]);

    // The turn left idle ("connecting" once the POST is in flight) and settled
    // back to "done". Fast streams coalesce the intermediate "streaming" commits
    // into the final "done" render, so the deterministic streaming assertion
    // lives in the gated in-flight test below.
    expect(statusLog[0]).toBe("done"); // idle before the click
    expect(statusLog).toContain("connecting");
    expect(statusLog.lastIndexOf("done")).toBeGreaterThan(
      statusLog.indexOf("connecting"),
    );

    // The turn hit the surface endpoint with the user turn as the body.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/agent/owner");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      messages: [{ role: "user", content: "make a work order" }],
    });
  });

  it("sends the D5 token as a Bearer header for a token surface", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: streamOf([frame(MESSAGE_ENVELOPE)]),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SseTransportProvider surface="guest" authToken="tok-abc">
        <Probe statusLog={[]} />
      </SseTransportProvider>,
    );
    fireEvent.click(screen.getByText("send"));

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("done");
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/agent/guest");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer tok-abc",
    );
  });

  it("seeds the feed AND the replay transcript from initialEnvelopes (D5 cold start)", async () => {
    // A rehydration seed: a prior user turn, the agent's reply, and a pending
    // confirm surface — the shape `loadAgentRehydration` returns.
    const seededUser: ServerEnvelope = {
      type: "message",
      messageId: "seed-u1",
      role: "user",
      content: "cancel that booking",
    };
    const seededAssistant: ServerEnvelope = {
      type: "message",
      messageId: "seed-a1",
      role: "assistant",
      content: "Confirm below and I'll cancel it.",
    };
    const seededSurface: ServerEnvelope = {
      type: "surface",
      surfaceId: "seed-s1",
      components: [
        {
          id: "confirm",
          type: "ConfirmCard",
          props: {
            toolName: "cancel_manual_booking",
            summary: "Cancel Priya's booking",
            confirmLabel: "Cancel booking",
            state: "pending",
          },
        },
      ],
      dataModel: { toolName: "cancel_manual_booking", confirmationKey: "k-1" },
    };

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      body: streamOf([frame(MESSAGE_ENVELOPE)]),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SseTransportProvider
        surface="owner"
        initialEnvelopes={[seededUser, seededAssistant, seededSurface]}
      >
        <Probe statusLog={[]} />
      </SseTransportProvider>,
    );

    // The seeded feed is visible at mount, idle — no turn ran to produce it.
    expect(screen.getByTestId("status").textContent).toBe("done");
    const seeded = Array.from(screen.getByTestId("feed").children).map(
      (li) => li.textContent,
    );
    expect(seeded).toEqual([
      "message:cancel that booking",
      "message:Confirm below and I'll cancel it.",
      "surface:surface",
    ]);

    // The first live turn must POST the seeded transcript (both message turns,
    // the surface is display-only, not a turn) plus the new user turn — else the
    // server, which has no session memory, would answer with amnesia.
    fireEvent.click(screen.getByText("send"));
    await waitFor(() => {
      expect(screen.getByTestId("feed").children).toHaveLength(4);
    });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      messages: [
        { role: "user", content: "cancel that booking" },
        { role: "assistant", content: "Confirm below and I'll cancel it." },
        { role: "user", content: "make a work order" },
      ],
    });
  });

  it("surfaces a non-2xx JSON error as an error envelope and error status", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      body: null,
      json: async () => ({
        error: { code: "unauthorized", message: "owner surface requires a Clerk session" },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <SseTransportProvider surface="owner">
        <Probe statusLog={[]} />
      </SseTransportProvider>,
    );
    fireEvent.click(screen.getByText("send"));

    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("error");
    });
    const items = Array.from(screen.getByTestId("feed").children).map(
      (li) => li.textContent,
    );
    expect(items).toEqual(["error:owner surface requires a Clerk session"]);
  });

  it("ignores a second send while a turn is already in flight", async () => {
    const gate: { release: (() => void) | null } = { release: null };
    const gated = new ReadableStream<Uint8Array>({
      start(controller) {
        const encoder = new TextEncoder();
        controller.enqueue(encoder.encode(frame(RECEIPT_ENVELOPE)));
        // Hold the stream open until the test releases it.
        gate.release = () => controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, body: gated });
    vi.stubGlobal("fetch", fetchMock);

    const statusLog: string[] = [];
    render(
      <SseTransportProvider surface="owner">
        <Probe statusLog={statusLog} />
      </SseTransportProvider>,
    );

    fireEvent.click(screen.getByText("send"));
    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("streaming");
    });
    // Second send mid-turn is a no-op — no second fetch.
    fireEvent.click(screen.getByText("send"));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    gate.release?.();
    await waitFor(() => {
      expect(screen.getByTestId("status").textContent).toBe("done");
    });

    // The gate holds the turn open at "streaming", so the full transition is
    // deterministically observable: done (idle) → connecting → streaming → done.
    expect(statusLog[0]).toBe("done");
    const connecting = statusLog.indexOf("connecting");
    const streaming = statusLog.indexOf("streaming");
    expect(connecting).toBeGreaterThan(0);
    expect(streaming).toBeGreaterThan(connecting);
    expect(statusLog.lastIndexOf("done")).toBeGreaterThan(streaming);
  });
});

/**
 * M1 / D4 — owner agent sheet, LIVE over the SSE transport.
 *
 * The presentational Track-F sheet is now a live client: a real composer that
 * POSTs a turn, a feed that renders the streamed envelopes (both the owner's own
 * `user` turns from a rehydration seed AND the agent's `assistant` turns), a
 * `ConfirmCard` gate whose confirm tap POSTs a `ClientAction` to the action
 * endpoint, and a staged launch that auto-sends. Transport is mocked exactly as
 * in `transport-sse.test.tsx` — a fabricated SSE `ReadableStream` per turn.
 *
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { sseEventName, type ServerEnvelope } from "../lib/a2ui/protocol";
import type { StagedAgentRequest } from "../lib/agent/stagedRequest";
import { SseTransportProvider } from "../components/a2ui/transport/SseTransportProvider";
import { AgentSheetContent } from "../components/a2ui/owner-chrome/AgentSheetContent";

// ---------------------------------------------------------------------------
// Fixtures + stream helpers (mirrors transport-sse.test.tsx)
// ---------------------------------------------------------------------------

const ASSISTANT_REPLY = {
  type: "message",
  messageId: "msg-live-1",
  role: "assistant",
  content: "Done — I extended the stay.",
} satisfies ServerEnvelope;

/** A rehydration seed: a prior owner turn, the agent's reply, a pending confirm. */
const SEED_USER = {
  type: "message",
  messageId: "seed-u1",
  role: "user",
  content: "Approve Marisol's turnover payment.",
} satisfies ServerEnvelope;

const SEED_ASSISTANT = {
  type: "message",
  messageId: "seed-a1",
  role: "assistant",
  content: "Confirm below and I'll mark it paid.",
} satisfies ServerEnvelope;

const CONFIRMATION_KEY = "confirm-key-abc";

const SEED_CONFIRM: ServerEnvelope = {
  type: "surface",
  surfaceId: "surface-1",
  components: [
    {
      id: "confirm",
      type: "ConfirmCard",
      props: {
        toolName: "process_payment",
        summary: "Marisol Vega · Creekside ADU turnover · paid outside the app",
        confirmLabel: "Approve & mark paid",
        amountCents: 12000,
        state: "pending",
      },
    },
  ],
  dataModel: { confirmationKey: CONFIRMATION_KEY, toolName: "process_payment" },
};

function frame(envelope: ServerEnvelope): string {
  return `event: ${sseEventName(envelope.type)}\ndata: ${JSON.stringify(envelope)}\n\n`;
}

function streamOf(text: string): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.close();
    },
  });
}

/** Every fetch resolves to a one-frame SSE stream of the agent's reply. */
function mockTransport() {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    body: streamOf(frame(ASSISTANT_REPLY)),
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderSheet(options?: {
  initialEnvelopes?: ServerEnvelope[];
  stagedRequest?: StagedAgentRequest;
}) {
  return render(
    <SseTransportProvider
      surface="owner"
      initialEnvelopes={options?.initialEnvelopes}
    >
      <AgentSheetContent
        pageLabel="Calendar"
        stagedRequest={options?.stagedRequest ?? null}
      />
    </SseTransportProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------

describe("AgentSheetContent — live owner sheet (D4)", () => {
  it("sends a composed turn: enabled send POSTs the turn to /api/agent/owner", async () => {
    const fetchMock = mockTransport();
    renderSheet();

    const input = screen.getByPlaceholderText("Message your agent…");
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;

    // Empty composer → send is disabled.
    expect(send.disabled).toBe(true);

    fireEvent.change(input, { target: { value: "Extend Priya's stay two nights" } });
    expect(send.disabled).toBe(false);
    fireEvent.click(send);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/agent/owner");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({
      messages: [
        { role: "user", content: "Extend Priya's stay two nights" },
      ],
    });

    // The streamed assistant reply renders in the feed.
    await waitFor(() => {
      expect(screen.getByText(ASSISTANT_REPLY.content)).toBeTruthy();
    });
  });

  it("renders the rehydrated feed — a user bubble, an assistant bubble, and the confirm gate", () => {
    mockTransport();
    renderSheet({
      initialEnvelopes: [SEED_USER, SEED_ASSISTANT, SEED_CONFIRM],
    });

    // The owner's own turn renders (the live stream never re-emits user turns —
    // the renderer must show both halves or rehydrated history is one-sided).
    const userBubble = screen.getByText(SEED_USER.content);
    expect(userBubble.closest("[data-role='user']")).toBeTruthy();

    // The agent's reply and the pending confirm gate render.
    expect(screen.getByText(SEED_ASSISTANT.content)).toBeTruthy();
    const card = document.querySelector(
      '[data-a2ui-component="ConfirmCard"][data-state="pending"]',
    );
    expect(card, "the pending confirm gate rehydrates into the feed").toBeTruthy();
  });

  it("confirm tap POSTs a ClientAction to /api/agent/action, and its reply joins the feed", async () => {
    const fetchMock = mockTransport();
    renderSheet({
      initialEnvelopes: [SEED_USER, SEED_ASSISTANT, SEED_CONFIRM],
    });

    // The confirm button is the card's own footer button (label from the card).
    const confirm = screen.getByRole("button", { name: "Approve & mark paid" });
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/agent/action");
    const body = JSON.parse(init.body as string);
    // The gate literals are load-bearing: the route re-derives the confirmation
    // from action="confirm" + payload.confirmationKey, and clears nothing else.
    expect(body.action).toEqual({
      surfaceId: "surface-1",
      componentId: "confirm",
      action: "confirm",
      payload: { confirmationKey: CONFIRMATION_KEY },
    });
    // The action carries the rehydrated transcript so the memoryless server has
    // context (the confirm surface is display-only, not a turn).
    expect(body.messages).toEqual([
      { role: "user", content: SEED_USER.content },
      { role: "assistant", content: SEED_ASSISTANT.content },
    ]);

    // The action stream's envelopes flow into the SAME feed — the whole reason
    // the transport grew an action sender.
    await waitFor(() => {
      expect(screen.getByText(ASSISTANT_REPLY.content)).toBeTruthy();
    });
  });

  it("a launched staged request auto-sends its prompt on open", async () => {
    const fetchMock = mockTransport();
    const staged: StagedAgentRequest = {
      request: { kind: "approve_work_order", workOrderId: "wo-1" },
      entityRef: { type: "workOrder", id: "wo-1" },
      prompt: "Approve the Bungalow turnover and pay $120.",
      label: "Approve & pay",
      contextTitle: "Bungalow turnover",
    };

    renderSheet({ stagedRequest: staged });

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/agent/owner");
    expect(JSON.parse(init.body as string)).toEqual({
      messages: [{ role: "user", content: staged.prompt }],
    });

    // The agent's reply to the auto-sent ask lands in the feed. (A live turn is
    // not echoed to the sender — the owner's own bubbles come from rehydration,
    // asserted separately — so the reply is the observable that the turn ran.)
    await waitFor(() => {
      expect(screen.getByText(ASSISTANT_REPLY.content)).toBeTruthy();
    });
  });

  it("keeps the attachment control disabled (Blob is M2)", () => {
    mockTransport();
    renderSheet();
    const attach = screen.getByRole("button", {
      name: "Attach a photo",
    }) as HTMLButtonElement;
    expect(attach.disabled).toBe(true);
  });
});

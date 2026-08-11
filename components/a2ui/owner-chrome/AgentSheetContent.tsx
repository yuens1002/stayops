"use client";

/**
 * `AgentSheetContent` — owner agent sheet body. Track F / D6 shell, made LIVE at
 * M1 / D4.
 *
 * The conversation + composer inside the summonable agent sheet, now wired to
 * the real transport. It reads the streamed feed through `useTransport()` and
 * renders each server envelope in wire order — message bubbles (BOTH the owner's
 * own `user` turns and the agent's `assistant` turns, since a rehydrated history
 * seeds user turns the live stream never re-emits), `ToolReceipt`s, and the
 * `ConfirmCard` confirm gate (all from the frozen catalog). The composer POSTs a
 * turn through `useTransportSend()`; the confirm gate's confirm/cancel taps POST
 * a `ClientAction` through `useTransportAction()`.
 *
 * D7 launcher contract: when a NEEDS-YOU tile launches the sheet it arrives with
 * a `stagedRequest` — the ask is pre-loaded into the composer and sent once on
 * open (D4: the launch both stages AND sends). The tile still never acts — it
 * hands the agent an ask, and the agent gates any money/destructive tool behind
 * a `ConfirmCard` server-side, so the launcher invariant holds.
 *
 * Attachments stay disabled — Blob uploads land at M2.
 */
import { useEffect, useRef, useState } from "react";
import { PaperclipIcon, SendIcon } from "lucide-react";

import type { StagedAgentRequest } from "@/lib/agent/stagedRequest";
import type {
  MessageEnvelope,
  ReceiptEnvelope,
  ServerEnvelope,
  SurfaceEnvelope,
} from "@/lib/a2ui/protocol";

import { SurfaceRenderer } from "@/components/a2ui/Renderer";
import { ToolReceipt } from "@/components/a2ui/owner/ToolReceipt";
import { useTransport } from "@/components/a2ui/transport/TransportContext";
import { useTransportSend } from "@/components/a2ui/transport/SendContext";
import { useTransportAction } from "@/components/a2ui/transport/ActionContext";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The component name of the catalog's confirm gate (its wire `type`). */
const CONFIRM_CARD_TYPE = "ConfirmCard";
/** The `ClientAction.action` name the confirm tap authorizes (gating semantics). */
const CONFIRM_ACTION = "confirm";
/** The `ClientAction.action` name the cancel tap sends (no gate). */
const CANCEL_ACTION = "cancel";

function MessageBubble({ envelope }: { envelope: MessageEnvelope }) {
  if (envelope.role === "system") {
    return (
      <p className="px-2 text-center text-xs text-muted-foreground">
        {envelope.content}
      </p>
    );
  }
  const isOwner = envelope.role === "user";
  return (
    <div
      data-role={envelope.role}
      className={cn("flex", isOwner ? "justify-end" : "justify-start")}
    >
      <p
        className={cn(
          "max-w-[85%] rounded-2xl px-3 py-2 font-prose text-sm break-words",
          isOwner
            ? "rounded-br-sm bg-primary text-primary-foreground"
            : "rounded-bl-sm bg-card text-card-foreground ring-1 ring-card-border",
        )}
      >
        {envelope.content}
      </p>
    </div>
  );
}

/**
 * A live `receipt` envelope rendered through the frozen catalog's `ToolReceipt`.
 * The envelope carries no `timestamp` (it is not part of the wire receipt); the
 * card's timestamp line is simply omitted.
 */
function ReceiptRow({ envelope }: { envelope: ReceiptEnvelope }) {
  return (
    <ToolReceipt
      toolInvocationId={envelope.toolInvocationId}
      toolName={envelope.toolName}
      status={envelope.status}
      outcome={envelope.outcome}
      href={envelope.href}
    />
  );
}

/**
 * A `surface` envelope (the owner confirm gate) rendered through the shared
 * catalog renderer, with the confirm/cancel taps wired to the action transport.
 * The catalog exposes no callback props, so the taps are captured by delegation
 * on this wrapper (the buttons carry `data-confirm-action`) and turned into a
 * `ClientAction` POSTed to `/api/agent/action` — exactly the "wired by the
 * transport, not from inside the card" contract `ConfirmCard` documents.
 */
function ConfirmSurface({ envelope }: { envelope: SurfaceEnvelope }) {
  const sendAction = useTransportAction();

  const confirmComponent = envelope.components.find(
    (component) => component.type === CONFIRM_CARD_TYPE,
  );
  const componentId = confirmComponent?.id ?? CONFIRM_ACTION;
  const confirmationKey =
    typeof envelope.dataModel.confirmationKey === "string"
      ? envelope.dataModel.confirmationKey
      : undefined;

  function handleClick(event: React.MouseEvent<HTMLDivElement>) {
    if (!sendAction) return;
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "button[data-confirm-action]",
    );
    if (!button) return;
    const card = button.closest<HTMLElement>(
      '[data-a2ui-component="ConfirmCard"]',
    );
    // Only a live (pending) gate is actionable; a resolved/expired card is inert.
    if (!card || card.getAttribute("data-state") !== "pending") return;

    const kind =
      button.getAttribute("data-confirm-action") === CONFIRM_ACTION
        ? CONFIRM_ACTION
        : CANCEL_ACTION;
    const payload: Record<string, string> =
      kind === CONFIRM_ACTION && confirmationKey ? { confirmationKey } : {};

    sendAction({
      surfaceId: envelope.surfaceId,
      componentId,
      action: kind,
      payload,
    });
  }

  return (
    <div onClick={handleClick}>
      <SurfaceRenderer envelope={envelope} />
    </div>
  );
}

function StreamEnvelope({ envelope }: { envelope: ServerEnvelope }) {
  switch (envelope.type) {
    case "message":
      return <MessageBubble envelope={envelope} />;
    case "receipt":
      return <ReceiptRow envelope={envelope} />;
    case "surface":
      return <ConfirmSurface envelope={envelope} />;
    case "error":
      return (
        <div
          role="note"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {envelope.message}
        </div>
      );
    case "data":
      // Data envelopes patch a surface's data model; they render no bubble.
      return null;
  }
}

export function AgentSheetContent({
  pageLabel,
  stagedRequest = null,
}: {
  pageLabel: string;
  stagedRequest?: StagedAgentRequest | null;
}) {
  const { envelopes, status } = useTransport();
  const send = useTransportSend();

  const [draft, setDraft] = useState(stagedRequest?.prompt ?? "");
  const inFlight = status === "connecting" || status === "streaming";

  // A launched staged request is sent once on open (D4). The tile pre-loads the
  // ask AND fires it — the agent, not the tile, acts, and gates risky tools.
  const autoSentRef = useRef(false);
  useEffect(() => {
    if (!stagedRequest || !send || autoSentRef.current) return;
    autoSentRef.current = true;
    send(stagedRequest.prompt);
    setDraft("");
  }, [stagedRequest, send]);

  function submit() {
    const content = draft.trim();
    if (!content || !send || inFlight) return;
    send(content);
    setDraft("");
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Page-context chip (owner spec §3.1: current page injected as context) */}
      <div className="flex flex-wrap items-center gap-2 px-4 pb-3">
        <Badge variant="attention" data-owner-chrome="context-chip">
          Viewing {pageLabel}
        </Badge>
        <span className="text-xs text-muted-foreground">
          The agent can act on what you&rsquo;re looking at.
        </span>
      </div>

      {/* Live conversation — scrolls; composer stays pinned below */}
      <div
        data-owner-chrome="agent-feed"
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4"
      >
        {envelopes.length === 0 ? (
          <p className="mt-8 text-center font-prose text-sm text-muted-foreground">
            Ask your agent to make a change — every action runs as a tool call
            and leaves a receipt.
          </p>
        ) : (
          envelopes.map((envelope, index) => (
            // Wire order is append-only within a session, so the index is stable.
            <StreamEnvelope key={index} envelope={envelope} />
          ))
        )}
      </div>

      {/* Composer — live send; attachments stay disabled until M2. */}
      <div className="border-t border-divider bg-surface-paper p-3">
        <div className="flex items-end gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Attach a photo"
            disabled
          >
            <PaperclipIcon />
          </Button>
          <textarea
            data-owner-chrome="composer-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            rows={1}
            placeholder="Message your agent…"
            className="max-h-32 min-h-9 flex-1 resize-none rounded-2xl bg-card px-3 py-2 text-sm text-foreground ring-1 ring-card-border outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          />
          <Button
            size="icon-sm"
            aria-label="Send"
            data-owner-chrome="composer-send"
            disabled={!send || inFlight || draft.trim().length === 0}
            onClick={submit}
          >
            <SendIcon />
          </Button>
        </div>
        <p className="mt-1.5 px-1 text-[10px] text-muted-foreground">
          Actions run as tool calls · photo uploads travel over the web app.
        </p>
      </div>
    </div>
  );
}

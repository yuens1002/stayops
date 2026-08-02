/**
 * `AgentSheetContent` — Track F / D6 (owner spec §2–§4).
 *
 * The body of the summonable agent sheet: the current session's history — agent
 * / owner message bubbles interleaved with tool receipts and a pending confirm
 * card — over a stubbed composer. Receipts and the confirm card COMPOSE the D5
 * catalog components (`ToolReceipt`, `ConfirmCard`); this component only lays
 * out the conversation around them.
 *
 * Presentational (no hooks) so it can render inside the client `OwnerChrome`
 * sheet without pulling extra state. Track F ships zero backend: the composer
 * is inert, wired to the real transport in M1.
 *
 * D7 (AC-FN-1): when a NEEDS-YOU tile launches the sheet it arrives with a
 * `stagedRequest` — the ask pre-loaded into the composer under a "staged"
 * banner. The prompt is DISPLAYED, not sent; the owner presses send. This is
 * the whole point of tiles-as-launchers — a tile stages an ask, it never acts.
 */
import { PaperclipIcon, SendIcon, WandSparklesIcon } from "lucide-react";

import type { StagedAgentRequest } from "@/lib/agent/stagedRequest";

import { ConfirmCard } from "@/components/a2ui/owner/ConfirmCard";
import { ToolReceipt } from "@/components/a2ui/owner/ToolReceipt";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import {
  AGENT_SHEET_CONFIRM,
  AGENT_SHEET_RECEIPTS,
} from "./fixtures";

function MessageBubble({
  author,
  children,
}: {
  author: "agent" | "owner";
  children: string;
}) {
  const isOwner = author === "owner";
  return (
    <div className={cn("flex", isOwner ? "justify-end" : "justify-start")}>
      <p
        className={cn(
          "max-w-[85%] rounded-2xl px-3 py-2 font-prose text-sm",
          isOwner
            ? "rounded-br-sm bg-primary text-primary-foreground"
            : "rounded-bl-sm bg-card text-card-foreground ring-1 ring-card-border",
        )}
      >
        {children}
      </p>
    </div>
  );
}

export function AgentSheetContent({
  pageLabel,
  stagedRequest = null,
}: {
  pageLabel: string;
  stagedRequest?: StagedAgentRequest | null;
}) {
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

      {/* Conversation history — scrolls; composer stays pinned below */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
        <p className="text-center text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          Today
        </p>

        <MessageBubble author="owner">
          Extend Priya&rsquo;s stay by two nights and set up the Bungalow
          turnover.
        </MessageBubble>

        <MessageBubble author="agent">
          Done — I moved her checkout to Aug 15 and opened a turnover work order
          for the Bungalow. Receipts below.
        </MessageBubble>

        {AGENT_SHEET_RECEIPTS.map((receipt) => (
          <ToolReceipt key={receipt.toolInvocationId} {...receipt} />
        ))}

        <MessageBubble author="agent">
          The Creekside turnover was submitted for review. Want me to approve
          and mark Marisol paid?
        </MessageBubble>

        <ConfirmCard {...AGENT_SHEET_CONFIRM} />
      </div>

      {/* Composer — inert stub (Track F ships no backend). When a tile launched
          the sheet, the staged ask sits pre-loaded here, unsent (D7). */}
      <div className="border-t border-divider bg-surface-paper p-3">
        {stagedRequest ? (
          <div
            data-staged-request
            data-staged-kind={stagedRequest.request.kind}
            className="mb-2 flex items-start gap-2 rounded-lg bg-accent-tint px-3 py-2"
          >
            <WandSparklesIcon
              className="mt-0.5 size-4 shrink-0 text-accent-strong"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-accent-strong">
                Staged · {stagedRequest.label}
              </p>
              <p className="font-prose text-xs text-muted-foreground">
                {stagedRequest.contextTitle} — review and send; nothing runs
                until you do.
              </p>
            </div>
          </div>
        ) : null}
        <div className="flex items-end gap-2">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Attach a photo"
            disabled
          >
            <PaperclipIcon />
          </Button>
          <div
            className={cn(
              "flex-1 rounded-2xl bg-card px-3 py-2 text-sm ring-1 ring-card-border",
              stagedRequest ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {stagedRequest ? (
              <span data-staged-prompt>{stagedRequest.prompt}</span>
            ) : (
              "Message your agent…"
            )}
          </div>
          <Button size="icon-sm" aria-label="Send" disabled>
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

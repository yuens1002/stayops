"use client";

/**
 * Agent chat stream — Track F / D7.
 *
 * The presentational body of the tokenized public surfaces: a phone-width,
 * single-column chat (guest concierge / contractor job assistant). It reads the
 * session via `useSession()` and the envelope feed via `useTransport()` — never
 * a concrete provider — and renders each server envelope in wire order
 * (messages as bubbles, `surface` envelopes through the catalog renderer,
 * receipts and errors inline).
 *
 * The composer is a designed-in affordance only (no backend this track); it is
 * inert and reserves the attach / send / voice controls per the surface specs.
 */
import {
  LockIcon,
  MessageCircleIcon,
  MicIcon,
  PaperclipIcon,
  SendHorizontalIcon,
  SparklesIcon,
} from "lucide-react";

import type {
  MessageEnvelope,
  ReceiptEnvelope,
  ServerEnvelope,
} from "@/lib/a2ui/protocol";
import { cn } from "@/lib/utils";

import { SurfaceRenderer } from "./Renderer";
import { useSession } from "./session/SessionContext";
import { useTransport } from "./transport/TransportContext";

function SurfaceHeader() {
  const session = useSession();
  const link =
    session.kind === "guest" ? session.conciergeUrl : session.jobUrl;
  return (
    <header className="shrink-0 border-b border-divider bg-surface-paper px-4 pt-4 pb-5">
      <p className="flex items-center gap-1.5 truncate font-mono text-xs text-muted-foreground">
        <LockIcon aria-hidden="true" className="size-3 shrink-0" />
        <span className="truncate">{link.replace(/^https?:\/\//, "")}</span>
      </p>
      {session.kind === "guest" ? (
        <div className="mt-3">
          <span className="inline-block rounded-full bg-accent-tint px-2.5 py-1 text-[0.7rem] font-semibold tracking-wide text-accent-strong uppercase">
            Staying, made conversational
          </span>
          <h1 className="mt-2 text-2xl font-bold">Hi {session.guestName}</h1>
          <p className="mt-1 font-serif text-base text-muted-foreground">
            {session.propertyName} — your concierge is live for the whole stay.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Tokenized guest link — no account, no password. Expires after
            checkout.
          </p>
        </div>
      ) : (
        <div className="mt-3">
          <h1 className="text-2xl font-bold">Hey {session.contractorName}</h1>
          <p className="mt-1 font-mono text-sm text-muted-foreground">
            {session.daySummary}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Tokenized job link — no account needed. Expires when the job is
            closed.
          </p>
        </div>
      )}
    </header>
  );
}

function MessageBubble({ envelope }: { envelope: MessageEnvelope }) {
  if (envelope.role === "system") {
    return (
      <p className="px-2 text-center text-xs text-muted-foreground">
        {envelope.content}
      </p>
    );
  }
  const isUser = envelope.role === "user";
  return (
    <div
      data-role={envelope.role}
      className={cn("flex flex-col gap-1", isUser ? "items-end" : "items-start")}
    >
      {!isUser && (
        <span className="flex items-center gap-1 pl-1 text-[0.7rem] font-semibold tracking-wide text-muted-foreground uppercase">
          <SparklesIcon aria-hidden="true" className="size-3" />
          Assistant
        </span>
      )}
      <div
        className={cn(
          "max-w-[85%] px-3.5 py-2.5 font-serif text-[0.95rem] break-words",
          isUser
            ? "rounded-[14px_14px_3px_14px] bg-accent text-accent-foreground"
            : "rounded-[14px_14px_14px_3px] bg-surface-card text-card-foreground ring-1 ring-card-border",
        )}
      >
        {envelope.content}
      </div>
    </div>
  );
}

function ReceiptRow({ envelope }: { envelope: ReceiptEnvelope }) {
  return (
    <div
      data-a2ui="receipt-row"
      className="flex items-center gap-2 rounded-lg bg-surface-paper px-3 py-2 text-sm ring-1 ring-card-border"
    >
      <span className="font-mono text-xs text-muted-foreground">
        {envelope.toolName}
      </span>
      <span className="min-w-0 flex-1 truncate">{envelope.outcome}</span>
      {envelope.href ? (
        <a href={envelope.href} className="text-xs font-semibold text-primary">
          View
        </a>
      ) : null}
    </div>
  );
}

function StreamEnvelope({ envelope }: { envelope: ServerEnvelope }) {
  switch (envelope.type) {
    case "message":
      return <MessageBubble envelope={envelope} />;
    case "surface":
      return <SurfaceRenderer envelope={envelope} />;
    case "receipt":
      return <ReceiptRow envelope={envelope} />;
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
      // Data envelopes patch an existing surface's data model; they render no
      // standalone UI. The real renderer will merge them into the target
      // surface (M1) — the fixture stub emits none.
      return null;
  }
}

function Composer() {
  const session = useSession();
  const placeholder =
    session.kind === "guest"
      ? "Ask your concierge anything…"
      : "Try: mark step 3 done…";
  return (
    <div className="shrink-0 border-t border-divider bg-surface-paper px-4 py-3">
      {session.kind === "guest" && (
        <button
          type="button"
          disabled
          className="mb-2 flex items-center gap-2 rounded-full bg-surface-card px-3 py-1.5 text-xs font-semibold text-muted-foreground ring-1 ring-card-border"
        >
          <MessageCircleIcon aria-hidden="true" className="size-3.5" />
          Messages
          <span
            aria-hidden="true"
            className="size-1.5 rounded-full bg-accent"
          />
        </button>
      )}
      <div className="flex items-center gap-2 rounded-full bg-surface-card px-2 py-1.5 ring-1 ring-card-border">
        <button
          type="button"
          disabled
          aria-label="Attach photo"
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground"
        >
          <PaperclipIcon aria-hidden="true" className="size-4" />
        </button>
        <input
          readOnly
          disabled
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
        <button
          type="button"
          disabled
          aria-label="Send"
          className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"
        >
          <MicIcon aria-hidden="true" className="size-4" />
          <SendHorizontalIcon aria-hidden="true" className="hidden size-4" />
        </button>
      </div>
    </div>
  );
}

export function AgentStream() {
  const session = useSession();
  const { envelopes } = useTransport();
  return (
    <div
      data-agent-surface={session.kind}
      className="flex min-h-dvh min-w-0 flex-1 flex-col"
    >
      <SurfaceHeader />
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-5">
        {envelopes.map((envelope, index) => (
          // Wire order is append-only within a session, so the index is stable.
          <StreamEnvelope key={index} envelope={envelope} />
        ))}
      </div>
      <Composer />
    </div>
  );
}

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
import type { ReactNode } from "react";

import { LockIcon, SparklesIcon } from "lucide-react";

import type {
  MessageEnvelope,
  ReceiptEnvelope,
  ServerEnvelope,
} from "@/lib/a2ui/protocol";
import { cn } from "@/lib/utils";

import { Composer } from "./Composer";
import { SurfaceRenderer } from "./Renderer";
import { useSession } from "./session/SessionContext";
import { useTransport } from "./transport/TransportContext";

/**
 * Chat-view header — the compact tokenized-link pill only. The arrival greeting,
 * eyebrow, and fine print now live on the landing (D8); by the time the stream
 * is shown the guest/contractor has already left that view.
 */
function SurfaceHeader() {
  const session = useSession();
  const link =
    session.kind === "guest" ? session.conciergeUrl : session.jobUrl;
  return (
    <header className="shrink-0 border-b border-divider bg-surface-paper px-4 py-3">
      <p className="flex items-center gap-1.5 truncate font-system text-xs text-muted-foreground">
        <LockIcon aria-hidden="true" className="size-3 shrink-0" />
        <span className="truncate">{link.replace(/^https?:\/\//, "")}</span>
      </p>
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
          "max-w-[85%] px-3.5 py-2.5 font-prose text-[0.95rem] break-words",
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
      <span className="font-system text-xs text-muted-foreground">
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

/**
 * The chat/drill-down body. `header` overrides the default tokenized-link pill
 * (the contractor work-order drill-down passes a `<JobBreadcrumb />` here, D9);
 * `showComposer` gates the composer so it appears on the landing only, never on
 * a drill-down (D9 / AC-UI-9). `footer` fills the bottom action slot the dropped
 * composer leaves on a drill-down (the contractor "Revise submission" affordance,
 * D10 / AC-UI-7). All default to the guest-stream behaviour, so the guest
 * concierge view is unchanged.
 */
export function AgentStream({
  header,
  footer,
  showComposer = true,
}: {
  header?: ReactNode;
  footer?: ReactNode;
  showComposer?: boolean;
} = {}) {
  const session = useSession();
  const { envelopes } = useTransport();
  return (
    <div
      data-agent-surface={session.kind}
      className="flex min-h-dvh min-w-0 flex-1 flex-col"
    >
      {header ?? <SurfaceHeader />}
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-5">
        {envelopes.map((envelope, index) => (
          // Wire order is append-only within a session, so the index is stable.
          <StreamEnvelope key={index} envelope={envelope} />
        ))}
      </div>
      {showComposer ? <Composer /> : null}
      {footer}
    </div>
  );
}

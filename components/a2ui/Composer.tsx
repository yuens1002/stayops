"use client";

/**
 * `<Composer />` — the shared bottom dock for the tokenized public surfaces
 * (Track F chat stream + Iteration 2A landing pages, D8).
 *
 * One composer drives both the landing and the chat view, and both guest and
 * contractor surfaces — the nav chips above the input are the surface's utility
 * views (guest: Messages; contractor: Messages · Calendar · Jobs, contractor
 * spec §2). It reads the surface kind from `useSession()`; it imports no
 * transport.
 *
 * There is no backend this iteration, so the input and chips are designed-in
 * affordances (inert). When an `onActivate` handler is supplied (landing view),
 * tapping the input or send button is the *explicit transition* into the chat
 * stream — a presentation-only view switch, not a message send.
 */
import {
  CalendarIcon,
  ClipboardListIcon,
  MessageCircleIcon,
  MicIcon,
  PaperclipIcon,
  SendHorizontalIcon,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";

import { usePublicView } from "./PublicViewContext";
import { useSession } from "./session/SessionContext";

interface NavChip {
  label: string;
  icon: LucideIcon;
  /** Render the accent unread dot (Messages). */
  unread?: boolean;
  /** Opens the single-thread messages view (D9); other chips stay inert. */
  opensMessages?: boolean;
}

const NAV_CHIPS: Record<"guest" | "contractor", NavChip[]> = {
  guest: [
    { label: "Messages", icon: MessageCircleIcon, unread: true, opensMessages: true },
  ],
  contractor: [
    { label: "Messages", icon: MessageCircleIcon, unread: true, opensMessages: true },
    { label: "Calendar", icon: CalendarIcon },
    { label: "Jobs", icon: ClipboardListIcon },
  ],
};

export function Composer({ onActivate }: { onActivate?: () => void }) {
  const session = useSession();
  const publicView = usePublicView();
  const placeholder =
    session.kind === "guest"
      ? "Ask your concierge anything…"
      : "Try: mark step 3 done…";
  const chips = NAV_CHIPS[session.kind];

  return (
    <div className="shrink-0 border-t border-divider bg-surface-paper px-4 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-1.5">
        {chips.map(({ label, icon: Icon, unread, opensMessages }) => {
          // The Messages chip opens the single-thread view (D9) when the surface
          // wired the navigation; every other chip stays a designed-in stub.
          const onOpen =
            opensMessages && publicView ? publicView.openMessages : undefined;
          return (
            <button
              key={label}
              type="button"
              disabled={!onOpen}
              onClick={onOpen}
              className={cn(
                "flex items-center gap-1.5 rounded-full bg-surface-card px-3 py-1.5 font-heading text-xs font-semibold text-muted-foreground ring-1 ring-card-border",
                onOpen &&
                  "cursor-pointer text-foreground hover:bg-surface-paper",
              )}
            >
              <Icon aria-hidden="true" className="size-3.5" />
              {label}
              {unread ? (
                <span
                  aria-hidden="true"
                  className="size-1.5 rounded-full bg-accent"
                />
              ) : null}
            </button>
          );
        })}
      </div>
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
          disabled={!onActivate}
          onFocus={onActivate}
          onClick={onActivate}
          placeholder={placeholder}
          className={cn(
            "min-w-0 flex-1 bg-transparent font-prose text-sm outline-none placeholder:text-muted-foreground",
            onActivate && "cursor-pointer",
          )}
        />
        <button
          type="button"
          disabled={!onActivate}
          onClick={onActivate}
          aria-label={onActivate ? "Start a conversation" : "Send"}
          className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground"
        >
          <MicIcon aria-hidden="true" className="size-4" />
          <SendHorizontalIcon aria-hidden="true" className="hidden size-4" />
        </button>
      </div>
    </div>
  );
}

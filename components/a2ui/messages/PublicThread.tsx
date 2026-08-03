"use client";

/**
 * `PublicThread` — the guest/contractor single-thread history (Iteration 3 / D9,
 * AC-UI-5).
 *
 * ONE conversation — never a thread list — reachable from the Messages nav chip
 * on each tokenized landing (`/g/<token>`, `/wo/<token>`). It reuses the SAME
 * pieces as the owner view: `ThreadView` (day-grouped bubbles + poll-on-focus
 * freshness) and `OwnerThreadComposer` (write/send with an explicit failure
 * path), pointed at the thread's TOKEN-keyed endpoints. There is deliberately NO
 * summary card here — the summary is an owner-only triage tool.
 *
 * Tokenized isolation is already enforced upstream: the server resolved this
 * party's token to ITS OWN thread (`getGuestThreadByToken` /
 * `getContactThreadByToken`) and handed down only that thread's history; the
 * token-keyed API base below (`/api/messages/link/{kind}/{token}`) re-resolves
 * the same way on every poll and send, so a party can only ever read/write its
 * own thread. Edit/delete is out of scope for this surface (`allowManagement`
 * off), so no bubble grows an overflow menu.
 */
import { ChevronLeftIcon } from "lucide-react";

import { useSession } from "../session/SessionContext";

import { OwnerThreadComposer } from "./OwnerThreadComposer";
import { ThreadView } from "./ThreadView";
import type { PublicThreadData } from "./thread-model";

export function PublicThread({
  data,
  onBack,
}: {
  data: PublicThreadData;
  onBack: () => void;
}) {
  const session = useSession();
  // Token-keyed endpoints — no conversation id in the path, so a brand-new
  // party with no thread yet still sends (the send route creates the thread).
  const apiBasePath = `/api/messages/link/${session.kind}/${session.token}`;
  // A stable key/attr for the view; the token drives the actual fetch URL, not
  // this, so it never leaks into a DOM data attribute.
  const threadKey = data.conversationId ?? "pending";

  return (
    <div
      data-public-view="messages"
      className="flex min-h-dvh min-w-0 flex-1 flex-col bg-surface-cream"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-divider bg-surface-paper px-3 py-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-surface-card"
        >
          <ChevronLeftIcon aria-hidden="true" className="size-5" />
        </button>
        <div className="flex min-w-0 flex-col">
          <span className="truncate font-heading text-sm font-bold text-foreground">
            {data.counterparty.name}
          </span>
          <span className="truncate font-heading text-[0.7rem] text-muted-foreground">
            Messages
          </span>
        </div>
      </header>

      <div className="flex flex-1 flex-col overflow-y-auto px-4 py-5">
        <ThreadView
          key={threadKey}
          conversationId={threadKey}
          apiBasePath={apiBasePath}
          allowManagement={false}
          initialMessages={data.messages}
          initialReadState={data.readState}
          viewer={data.viewer}
          counterparty={data.counterparty}
          composerSlot={
            <OwnerThreadComposer
              conversationId={threadKey}
              apiBasePath={apiBasePath}
              viewer={data.viewer}
            />
          }
        />
      </div>
    </div>
  );
}

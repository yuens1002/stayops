/**
 * Messages page — Track F / D6 (owner spec §5.4).
 *
 * The one full inbox (the exception to agent-only mutation): tabbed inboxes
 * All · Contractors · Guests · Public, per-thread unread dots, and the
 * "sent by your agent" attribution line on agent-sent threads. A "New message"
 * affordance sits in the header. Read-only chrome elsewhere, but this page
 * keeps its own compose entry point (§5.4). Fixture data, zero backend.
 *
 * Server component rendering the client `Tabs` primitive (tab switching is
 * client-side; no page navigation).
 */
import { PencilLineIcon } from "lucide-react";

import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import {
  OWNER_THREADS,
  type MessageChannel,
  type MessageThread,
} from "@/components/a2ui/owner-chrome/fixtures";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

type InboxTab = { value: string; label: string; channel?: MessageChannel };

const INBOX_TABS: readonly InboxTab[] = [
  { value: "all", label: "All" },
  { value: "contractor", label: "Contractors", channel: "contractor" },
  { value: "guest", label: "Guests", channel: "guest" },
  { value: "public", label: "Public", channel: "public" },
];

function threadsFor(tab: InboxTab): readonly MessageThread[] {
  if (!tab.channel) return OWNER_THREADS;
  return OWNER_THREADS.filter((thread) => thread.channel === tab.channel);
}

function ThreadRow({ thread }: { thread: MessageThread }) {
  return (
    <li
      data-owner-thread={thread.id}
      data-unread={thread.unread ? "true" : undefined}
      className="flex items-start gap-3 border-b border-divider p-4 last:border-b-0"
    >
      <span
        aria-hidden="true"
        className={
          thread.unread
            ? "mt-1.5 size-2 shrink-0 rounded-full bg-primary"
            : "mt-1.5 size-2 shrink-0 rounded-full bg-transparent"
        }
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p
            className={
              thread.unread
                ? "truncate text-sm font-bold text-foreground"
                : "truncate text-sm font-medium text-foreground"
            }
          >
            {thread.contactName}
          </p>
          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
            {thread.timeLabel}
          </span>
        </div>
        {thread.agentSent ? (
          <p className="font-heading text-[11px] font-semibold text-primary">
            sent by your agent
          </p>
        ) : null}
        <p className="mt-0.5 truncate font-serif text-sm text-muted-foreground">
          {thread.preview}
        </p>
      </div>
    </li>
  );
}

function ThreadList({ threads }: { threads: readonly MessageThread[] }) {
  if (threads.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-muted-foreground">
        No messages here yet.
      </p>
    );
  }
  return (
    <ul>
      {threads.map((thread) => (
        <ThreadRow key={thread.id} thread={thread} />
      ))}
    </ul>
  );
}

export default function MessagesPage() {
  return (
    <div className="flex flex-col gap-5">
      <OwnerPageHeader
        title="Messages"
        subtitle="Contractors, guests, and pre-booking inquiries."
        actions={
          <Button size="sm">
            <PencilLineIcon data-icon="inline-start" aria-hidden="true" />
            New message
          </Button>
        }
      />

      <Tabs defaultValue="all">
        <TabsList className="w-full">
          {INBOX_TABS.map((tab) => (
            <TabsTrigger key={tab.value} value={tab.value}>
              {tab.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {INBOX_TABS.map((tab) => (
          <TabsContent key={tab.value} value={tab.value}>
            <Card className="p-0">
              <ThreadList threads={threadsFor(tab)} />
            </Card>
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}

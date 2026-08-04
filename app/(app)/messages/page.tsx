/**
 * Messages — owner thread view (Iteration 3 / D5; owner spec §5.4, AC-UI-1).
 *
 * Replaces the Track F fixture placeholder: the Messages surface now reads REAL
 * seeded `kind=direct` threads. A thread opens to its AI summary card expanded
 * AT THE TOP with the full thread visible underneath — the record is never
 * hidden (owner-settled landing view). The header carries the counterparty, the
 * stay's date range, and the unit; the body is day-grouped bubbles with sender
 * avatar, `Sender · Role · time` attribution, and read receipts derived from the
 * per-participant watermark.
 *
 * Messaging a human is the fast path the lock-chip rule does NOT protect (owner
 * spec), so this page has no lock chip; the composer (D7) and edit/delete (D8)
 * land in later deliverables. Freshness is poll-on-focus + a light interval
 * inside `ThreadView` (owner-decided: not SSE). A compact thread rail (desktop)
 * lets the owner switch threads via `?c=<id>`.
 *
 * Server component: resolves the owner and assembles each thread's data through
 * the services; `ThreadView` (client) owns polling and receipt derivation.
 */
import Link from "next/link";

import { resolveOwnerRef } from "@/lib/auth/ownerRef";
import { getBooking } from "@/lib/services/bookingService";
import { getContact } from "@/lib/services/contactService";
import { getProperty, getUnit } from "@/lib/services/propertyService";
import {
  getThreadHistory,
  listOwnerThreads,
  listThreadReadState,
  type ConversationSubjectType,
  type OwnerThreadSummary,
} from "@/lib/services/messageService";
import {
  getThreadSummary,
  resolveClaimCitations,
} from "@/lib/services/threadSummaryService";
import { formatDateRangeWithYear } from "@/lib/format";
import { cn } from "@/lib/utils";

import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import {
  serializeMessage,
  serializeReadState,
} from "@/components/a2ui/messages/thread-model";
import {
  ThreadHeader,
  type ThreadHeaderContext,
} from "@/components/a2ui/messages/ThreadHeader";
import {
  ThreadSummaryCard,
  type SummaryClaimView,
} from "@/components/a2ui/messages/ThreadSummaryCard";
import {
  ThreadView,
  type ThreadParticipant,
} from "@/components/a2ui/messages/ThreadView";
import { OwnerThreadComposer } from "@/components/a2ui/messages/OwnerThreadComposer";

// Read-only owner PAGE, so it must not be prerendered against a build-time DB.
export const dynamic = "force-dynamic";

const ROLE_LABEL: Record<ConversationSubjectType, string> = {
  owner: "Host",
  guest: "Guest",
  contractor: "Contractor",
  public_inquiry: "Inquiry",
};

/** The viewer is always the host reading their own inbox. */
const VIEWER_ROLE_LABEL = "Host";

/**
 * Resolve a thread's header context + the counterparty participant from its
 * subject. A guest thread carries the stay (booking → unit → property); a
 * contractor thread is a contact with no stay; a public inquiry is a bare ref.
 */
async function resolveThreadContext(
  subjectType: ConversationSubjectType,
  subjectRef: string,
): Promise<{ header: ThreadHeaderContext; counterparty: ThreadParticipant }> {
  const roleLabel = ROLE_LABEL[subjectType];

  if (subjectType === "guest") {
    const booking = await getBooking(subjectRef);
    const name = booking?.guestName ?? "Guest";
    const unit = booking ? await getUnit(booking.unitId) : null;
    const property = unit ? await getProperty(unit.propertyId) : null;
    return {
      header: {
        participantName: name,
        roleLabel,
        stayRange: booking
          ? formatDateRangeWithYear(
              booking.checkIn.toISOString(),
              booking.checkOut.toISOString(),
            )
          : null,
        unitLabel: unit?.label ?? null,
        propertyName: property?.name ?? null,
      },
      counterparty: { ref: subjectRef, name, roleLabel },
    };
  }

  if (subjectType === "contractor") {
    const contact = await getContact(subjectRef);
    const name = contact?.name ?? "Contractor";
    return {
      header: {
        participantName: name,
        roleLabel,
        stayRange: null,
        unitLabel: null,
        propertyName: null,
      },
      counterparty: { ref: subjectRef, name, roleLabel },
    };
  }

  // owner / public_inquiry — no stay, the ref is the display label.
  return {
    header: {
      participantName: subjectRef,
      roleLabel,
      stayRange: null,
      unitLabel: null,
      propertyName: null,
    },
    counterparty: { ref: subjectRef, name: subjectRef, roleLabel },
  };
}

/** One-line preview of a thread's last message for the rail. */
function previewOf(thread: OwnerThreadSummary): string {
  const last = thread.lastMessage;
  if (!last) return "No messages yet";
  if (last.deletedAt !== null) return "Message removed";
  const content = last.content;
  if (typeof content === "string") return content;
  return content === null || content === undefined
    ? ""
    : JSON.stringify(content);
}

function ThreadRail({
  threads,
  activeId,
}: {
  threads: OwnerThreadSummary[];
  activeId: string;
}) {
  return (
    <nav
      aria-label="Conversations"
      className="hidden lg:flex lg:w-72 lg:shrink-0 lg:flex-col lg:gap-1"
    >
      <p className="px-2 pb-1 font-heading text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Conversations
      </p>
      {threads.map((thread) => {
        const active = thread.conversation.id === activeId;
        return (
          <Link
            key={thread.conversation.id}
            href={`/messages?c=${thread.conversation.id}`}
            aria-current={active ? "page" : undefined}
            data-thread-rail-item={thread.conversation.id}
            className={cn(
              "flex flex-col gap-0.5 rounded-lg px-3 py-2 transition-colors",
              active ? "bg-accent-tint" : "hover:bg-muted",
            )}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span
                className={cn(
                  "truncate text-sm",
                  thread.unreadCount > 0
                    ? "font-bold text-foreground"
                    : "font-medium text-foreground",
                )}
              >
                {thread.participant.displayName}
              </span>
              {thread.unreadCount > 0 ? (
                <span className="flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground">
                  {thread.unreadCount}
                </span>
              ) : null}
            </div>
            <span className="truncate font-prose text-xs text-muted-foreground">
              {previewOf(thread)}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

function EmptyMessages() {
  return (
    <div className="flex flex-col gap-5">
      <OwnerPageHeader
        title="Messages"
        subtitle="Contractors, guests, and pre-booking inquiries."
      />
      <p className="rounded-xl bg-card p-8 text-center text-sm text-muted-foreground ring-1 ring-card-border">
        No conversations yet.
      </p>
    </div>
  );
}

/** Load the summary for the open thread and resolve each claim's citations.
 * The summary is a triage aid, not the record — if it is unavailable (e.g. no
 * model configured), the thread still renders; the card is simply omitted. */
async function loadSummaryClaims(
  conversationId: string,
  historyMessages: Awaited<ReturnType<typeof getThreadHistory>>["messages"],
): Promise<SummaryClaimView[] | null> {
  try {
    const summary = await getThreadSummary(conversationId);
    const resolved = resolveClaimCitations(summary.claims, historyMessages);
    return resolved.map((claim) => ({
      text: claim.text,
      citations: claim.citations.map((c) => ({
        messageId: c.messageId,
        status: c.status,
      })),
    }));
  } catch {
    return null;
  }
}

export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ c?: string }>;
}) {
  // Fail closed: with no authenticated owner (production, no Clerk session)
  // resolveOwnerRef returns null — never run inbox queries against an empty ref.
  const ownerRef = await resolveOwnerRef();
  if (!ownerRef) return <EmptyMessages />;
  const threads = await listOwnerThreads(ownerRef);
  if (threads.length === 0) return <EmptyMessages />;

  const { c } = await searchParams;
  const active = threads.find((t) => t.conversation.id === c) ?? threads[0];
  const conversationId = active.conversation.id;

  const [history, readState] = await Promise.all([
    getThreadHistory(conversationId),
    listThreadReadState(conversationId),
  ]);

  const { header, counterparty } = await resolveThreadContext(
    active.conversation.subjectType,
    active.conversation.subjectRef,
  );
  const summaryClaims = await loadSummaryClaims(
    conversationId,
    history.messages,
  );

  const viewer: ThreadParticipant = {
    ref: ownerRef,
    name: "You",
    roleLabel: VIEWER_ROLE_LABEL,
  };

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:gap-6">
      <ThreadRail threads={threads} activeId={conversationId} />

      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <ThreadHeader {...header} />
        {summaryClaims ? (
          <ThreadSummaryCard
            claims={summaryClaims}
            actionContext={{
              conversationId,
              counterpartyName: counterparty.name,
            }}
          />
        ) : null}
        <ThreadView
          key={conversationId}
          conversationId={conversationId}
          initialMessages={history.messages.map(serializeMessage)}
          initialReadState={readState.map(serializeReadState)}
          viewer={viewer}
          counterparty={counterparty}
          composerSlot={
            <OwnerThreadComposer
              conversationId={conversationId}
              viewer={viewer}
            />
          }
        />
      </div>
    </div>
  );
}

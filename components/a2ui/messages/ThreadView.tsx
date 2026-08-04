"use client";

/**
 * `ThreadView` — the scrolling record of a thread (Iteration 3 / D5). Shared by
 * the owner thread view and the guest/contractor single-thread view (D9), which
 * reuse the same bubble + day grouping.
 *
 * Renders day-grouped bubbles with sender avatar, `Sender · Role · time`
 * attribution, and read receipts derived from the per-participant watermarks
 * (owner spec). A single "New" divider marks where the viewer's unread inbound
 * messages begin.
 *
 * FRESHNESS — poll on focus + a light interval, NOT SSE (owner-decided
 * 2026-08-03): the view re-fetches `getThreadHistory` (via the history route)
 * when the tab regains focus/visibility and on a slow interval, then re-derives
 * receipts. No realtime transport, no coupling to the agent SSE channel. Initial
 * data is server-rendered and seeds state, so the first paint needs no fetch.
 *
 * The composer (D7) mounts through `composerSlot`. Because the page is a server
 * component, the composer is passed in already-rendered (a ReactNode, not a
 * callback — a function prop can't cross the RSC boundary); it reaches this
 * view's message state through {@link useThreadOutbox}, a client context this
 * view provides. On a successful send the composer calls `appendConfirmed` with
 * the real message, swapping its optimistic bubble for the record in one flush —
 * no refetch, and the next poll harmlessly de-dupes by id.
 *
 * EDIT / DELETE (D8) — the view owns the author-only lifecycle writes for the
 * bubbles it renders. It supplies `management` handlers ONLY on the viewer's own
 * non-deleted messages (authorship is `sender_ref === viewer.ref`); a bubble
 * without them shows no overflow menu. Each handler PATCHes/DELETEs the
 * per-message endpoint and folds the returned record back into state, so an
 * edit gains its "edited" marker and a delete becomes a tombstone in place with
 * no refetch. Authorship is re-enforced server-side (D2) regardless of the UI.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import { formatShortDate } from "@/lib/format";

import { MessageBubble, type MessageReceipt } from "./MessageBubble";
import {
  deriveReadModel,
  groupByDay,
  type SerializedMessage,
  type SerializedReadState,
  type ThreadHistoryPayload,
} from "./thread-model";

/** A thread participant as the view labels them. */
export interface ThreadParticipant {
  ref: string;
  name: string;
  roleLabel: string;
}

/**
 * The client bridge from the composer (D7) to this view's message state. The
 * composer, mounted through `composerSlot`, calls `appendConfirmed` with the
 * message the send endpoint returned; the view merges it into the record (id
 * de-duped, so a subsequent poll that already carries it is a no-op).
 */
interface ThreadOutbox {
  appendConfirmed: (message: SerializedMessage) => void;
}

const ThreadOutboxContext = createContext<ThreadOutbox | null>(null);

/** The composer reads the view's confirm bridge here. Throws when rendered
 * outside a `ThreadView` so a misplaced composer fails loudly, not silently. */
export function useThreadOutbox(): ThreadOutbox {
  const ctx = useContext(ThreadOutboxContext);
  if (ctx === null) {
    throw new Error("useThreadOutbox must be used within a ThreadView");
  }
  return ctx;
}

/** How often to re-fetch while the tab stays focused (the "light interval"). */
const POLL_INTERVAL_MS = 25_000;

export function ThreadView({
  conversationId,
  initialMessages,
  initialReadState,
  viewer,
  counterparty,
  composerSlot,
  apiBasePath,
  allowManagement = true,
}: {
  conversationId: string;
  initialMessages: SerializedMessage[];
  initialReadState: SerializedReadState[];
  viewer: ThreadParticipant;
  counterparty: ThreadParticipant;
  composerSlot?: ReactNode;
  /**
   * Base path for this thread's REST endpoints (`{base}` send, `{base}/history`
   * poll, `{base}/{messageId}` edit/delete). Defaults to the owner's
   * conversation-keyed routes; the guest/contractor view (D9) passes a
   * token-keyed base (`/api/messages/link/{kind}/{token}`) so the SAME view
   * drives both surfaces without a conversation id and with tokenized isolation.
   */
  apiBasePath?: string;
  /**
   * Whether the viewer may edit/delete their OWN messages (D8). True on the
   * owner view; the guest/contractor single-thread view (D9) passes false — its
   * scope is read + send, so no overflow menu is wired on any bubble.
   */
  allowManagement?: boolean;
}) {
  const base = apiBasePath ?? `/api/messages/${conversationId}`;
  const [messages, setMessages] = useState(initialMessages);
  const [readState, setReadState] = useState(initialReadState);

  useEffect(() => {
    let cancelled = false;

    async function refresh() {
      try {
        const res = await fetch(`${base}/history`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as ThreadHistoryPayload;
        if (cancelled) return;
        setMessages(data.messages);
        setReadState(data.readState);
      } catch {
        // A dropped poll is non-fatal — the record already on screen stands
        // until the next focus/interval refresh succeeds.
      }
    }

    function onVisible() {
      if (document.visibilityState === "visible") refresh();
    }

    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    const interval = window.setInterval(refresh, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(interval);
    };
  }, [base]);

  const appendConfirmed = useCallback((message: SerializedMessage) => {
    setMessages((prev) =>
      prev.some((m) => m.id === message.id) ? prev : [...prev, message],
    );
  }, []);

  /** Fold an updated record (edited/tombstoned) back into the thread in place —
   * keeps its position in history, only swapping the row's content. */
  const replaceRecord = useCallback((message: SerializedMessage) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === message.id ? message : m)),
    );
  }, []);

  const editRecord = useCallback(
    async (messageId: string, nextBody: string): Promise<void> => {
      const res = await fetch(`${base}/${messageId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: nextBody }),
      });
      if (!res.ok) throw new Error(`edit failed: ${res.status}`);
      const data = (await res.json()) as { message: SerializedMessage };
      replaceRecord(data.message);
    },
    [base, replaceRecord],
  );

  const deleteRecord = useCallback(
    async (messageId: string): Promise<void> => {
      const res = await fetch(`${base}/${messageId}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`delete failed: ${res.status}`);
      const data = (await res.json()) as { message: SerializedMessage };
      replaceRecord(data.message);
    },
    [base, replaceRecord],
  );

  const readModel = deriveReadModel(
    messages,
    readState,
    viewer.ref,
    counterparty.ref,
  );
  const groups = groupByDay(messages);

  function authorFor(senderRef: string | null): {
    name: string;
    role: string;
    isViewer: boolean;
  } {
    if (senderRef === viewer.ref) {
      return { name: viewer.name, role: viewer.roleLabel, isViewer: true };
    }
    if (senderRef === counterparty.ref) {
      return {
        name: counterparty.name,
        role: counterparty.roleLabel,
        isViewer: false,
      };
    }
    // Agent/system message (no human author) — never the viewer.
    return { name: "System", role: "System", isViewer: false };
  }

  function receiptFor(message: SerializedMessage): MessageReceipt {
    if (message.id !== readModel.receiptForId) return null;
    return readModel.receiptRead ? "Read" : "Sent";
  }

  return (
    <ThreadOutboxContext.Provider value={{ appendConfirmed }}>
      <section
        className="flex flex-col gap-6"
        data-thread-view={conversationId}
      >
        {messages.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No messages in this thread yet.
          </p>
        ) : (
          groups.map((group) => (
            <div key={group.dayKey} className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <span className="h-px flex-1 bg-divider" />
                <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                  {formatShortDate(group.dayKey)}
                </span>
                <span className="h-px flex-1 bg-divider" />
              </div>

              <ul className="flex flex-col gap-4">
                {group.messages.map((message) => {
                  const author = authorFor(message.senderRef);
                  // Edit/delete only on the viewer's OWN, live messages (D8);
                  // the server re-enforces authorship regardless.
                  const management =
                    allowManagement &&
                    author.isViewer &&
                    message.senderRef !== null &&
                    message.deletedAt === null
                      ? {
                          onEdit: (nextBody: string) =>
                            editRecord(message.id, nextBody),
                          onDelete: () => deleteRecord(message.id),
                        }
                      : undefined;
                  return (
                    <div key={message.id} className="flex flex-col gap-4">
                      {message.id === readModel.firstUnreadId ? (
                        <div
                          data-unread-divider
                          className="flex items-center gap-3"
                        >
                          <span className="h-px flex-1 bg-accent-strong/40" />
                          <span className="rounded-full bg-accent-tint px-2 py-0.5 text-[10px] font-bold tracking-wide text-accent-strong uppercase">
                            New
                          </span>
                          <span className="h-px flex-1 bg-accent-strong/40" />
                        </div>
                      ) : null}
                      <MessageBubble
                        message={message}
                        authorName={author.name}
                        authorRole={author.role}
                        isViewer={author.isViewer}
                        receipt={receiptFor(message)}
                        management={management}
                      />
                    </div>
                  );
                })}
              </ul>
            </div>
          ))
        )}

        {composerSlot}
      </section>
    </ThreadOutboxContext.Provider>
  );
}

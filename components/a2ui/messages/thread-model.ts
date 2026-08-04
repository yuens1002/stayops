/**
 * Messaging surface — serialization + read-receipt derivation (Iteration 3 / D5).
 *
 * Pure module (no `"use client"`, no `db`): shared by the server page (initial
 * render), the history API route (poll payload), and the client `ThreadView`.
 * The thread view is a client component that re-fetches on focus/interval, so
 * every message that crosses that boundary is a plain JSON-serializable shape
 * with ISO-string timestamps — `Date`s and the raw jsonb body never travel to
 * the client. Read receipts are DERIVED here from the per-participant watermarks
 * (owner spec: "read receipts (derived from the watermark)"), never stored
 * per-message.
 */
import type {
  MessageReadState,
  ThreadMessage,
} from "@/lib/services/messageService";

/** A thread message as it crosses to the client — no `Date`, no raw jsonb. */
export interface SerializedMessage {
  id: string;
  /** Transport-level role (owner/user/…); the display role label is derived. */
  role: string;
  /** Authoring participant ref, or null for an agent/system message. */
  senderRef: string | null;
  /** Display body; `null` for a tombstone (soft-deleted) message. */
  body: string | null;
  /** Send time (ISO) — always the ORIGINAL send, preserved across edits. */
  createdAt: string;
  /** Edit stamp (ISO) when the message was edited, else null. */
  editedAt: string | null;
  /** Tombstone stamp (ISO) when soft-deleted, else null. */
  deletedAt: string | null;
}

/** A participant's read watermark as it crosses to the client. */
export interface SerializedReadState {
  participantRef: string;
  lastReadMessageId: string | null;
}

/** The full poll payload the history endpoint returns and the view consumes. */
export interface ThreadHistoryPayload {
  messages: SerializedMessage[];
  readState: SerializedReadState[];
}

/** A thread participant as the view labels them (structurally the ThreadView
 * `ThreadParticipant`, kept here so server code can build it without importing a
 * client module). */
export interface SerializedParticipant {
  ref: string;
  name: string;
  roleLabel: string;
}

/**
 * Everything the guest/contractor single-thread view (D9) needs to render one
 * conversation, computed server-side and handed across the RSC boundary as plain
 * JSON. Mirrors what the owner Messages page assembles inline, minus the summary
 * (the summary is an owner-only triage tool — never on the guest/contractor side).
 * `conversationId` is null until the party's first message creates the thread.
 */
export interface PublicThreadData {
  conversationId: string | null;
  messages: SerializedMessage[];
  readState: SerializedReadState[];
  viewer: SerializedParticipant;
  counterparty: SerializedParticipant;
}

/**
 * A tombstoned message already has its `content` suppressed to null by
 * `getThreadHistory`; a live body is a plain string in the common case, else
 * JSON-encoded so structured content still renders rather than "[object]".
 */
function bodyOf(message: ThreadMessage): string | null {
  if (message.deletedAt !== null) return null;
  const content = message.content;
  if (content === null || content === undefined) return null;
  return typeof content === "string" ? content : JSON.stringify(content);
}

export function serializeMessage(message: ThreadMessage): SerializedMessage {
  return {
    id: message.id,
    role: message.role,
    senderRef: message.senderRef,
    body: bodyOf(message),
    createdAt: message.createdAt.toISOString(),
    editedAt: message.editedAt ? message.editedAt.toISOString() : null,
    deletedAt: message.deletedAt ? message.deletedAt.toISOString() : null,
  };
}

export function serializeReadState(
  row: MessageReadState,
): SerializedReadState {
  return {
    participantRef: row.participantRef,
    lastReadMessageId: row.lastReadMessageId,
  };
}

/** Up-to-two-letter initials for an avatar; "?" when there is no name. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

// ---------------------------------------------------------------------------
// Read-receipt derivation — from the per-participant watermarks (owner spec).
// A watermark names the newest message a participant has read; the index of
// that message in send order is how far they have read. Messages are never
// hard-deleted, so a watermark id always resolves to a position.
// ---------------------------------------------------------------------------

/** Index of `messageId` in send order, or -1 when it is absent/null. */
function indexOfId(
  messages: SerializedMessage[],
  messageId: string | null,
): number {
  if (messageId === null) return -1;
  return messages.findIndex((m) => m.id === messageId);
}

/** The read watermark index for `participantRef`, or -1 when never marked. */
function readIndexFor(
  messages: SerializedMessage[],
  readState: SerializedReadState[],
  participantRef: string,
): number {
  const row = readState.find((r) => r.participantRef === participantRef);
  return row ? indexOfId(messages, row.lastReadMessageId) : -1;
}

/**
 * Derived per-message read cues for the owner thread view, computed once from
 * the two watermarks (the viewer/owner's and the counterparty's):
 *
 *  - `firstUnreadId` — the first INBOUND, non-tombstone message newer than the
 *    viewer's own watermark. The view draws a single "New" divider before it.
 *  - `receiptForId` + `receiptRead` — the viewer's LAST own (non-tombstone)
 *    message carries a "Read"/"Sent" receipt: "Read" once the counterparty's
 *    watermark reaches it, else "Sent". Shown on that one message, iMessage-style.
 */
export interface ThreadReadModel {
  firstUnreadId: string | null;
  receiptForId: string | null;
  receiptRead: boolean;
}

export function deriveReadModel(
  messages: SerializedMessage[],
  readState: SerializedReadState[],
  viewerRef: string,
  counterpartyRef: string,
): ThreadReadModel {
  const viewerReadIndex = readIndexFor(messages, readState, viewerRef);
  const counterpartyReadIndex = readIndexFor(
    messages,
    readState,
    counterpartyRef,
  );

  let firstUnreadId: string | null = null;
  let lastOwnIndex = -1;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const inbound = m.senderRef !== viewerRef && m.deletedAt === null;
    if (
      firstUnreadId === null &&
      inbound &&
      i > viewerReadIndex &&
      m.senderRef !== null
    ) {
      firstUnreadId = m.id;
    }
    if (m.senderRef === viewerRef && m.deletedAt === null) {
      lastOwnIndex = i;
    }
  }

  return {
    firstUnreadId,
    receiptForId: lastOwnIndex >= 0 ? messages[lastOwnIndex].id : null,
    receiptRead: lastOwnIndex >= 0 && counterpartyReadIndex >= lastOwnIndex,
  };
}

/** Group messages into contiguous runs sharing a UTC calendar day (send order
 * is already ascending). The key is the `YYYY-MM-DD` prefix — everything renders
 * in UTC (lib/format.ts), so the day divider and each bubble's clock time agree. */
export function groupByDay(
  messages: SerializedMessage[],
): { dayKey: string; messages: SerializedMessage[] }[] {
  const groups: { dayKey: string; messages: SerializedMessage[] }[] = [];
  for (const message of messages) {
    const dayKey = message.createdAt.slice(0, 10);
    const last = groups.at(-1);
    if (last && last.dayKey === dayKey) {
      last.messages.push(message);
    } else {
      groups.push({ dayKey, messages: [message] });
    }
  }
  return groups;
}

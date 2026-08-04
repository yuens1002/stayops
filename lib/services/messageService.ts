/**
 * Direct-message threads — `kind=direct` conversations/messages: the owner's
 * Messages inbox (owner spec §5.4) and guest/contractor "message the host"
 * threads. Distinct from `kind=agent_chat` transcripts, which the agent pipe
 * (D8) owns.
 *
 * Source: docs/PLAN.md "Data model" → conversations / messages; Track B plan
 * D4 (AC-FN-4: send creates-or-appends).
 */
import { and, asc, count, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import { jsonValueSchema } from "@/lib/a2ui/protocol";
import { db } from "@/lib/db";
import {
  bookings,
  contacts,
  conversationSubjectTypeEnum,
  conversations,
  messageChannelEnum,
  messageReadState,
  messages,
} from "@/lib/db/schema";
import { verifyContactToken, verifyGuestToken } from "@/lib/tokens";

export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type MessageReadState = typeof messageReadState.$inferSelect;
export type ConversationSubjectType =
  (typeof conversationSubjectTypeEnum.enumValues)[number];

// ---------------------------------------------------------------------------
// Errors — D2 lifecycle rules are server-enforced; a violated rule throws a
// typed MessageServiceError (mirrors WorkOrderServiceError) so callers and
// tests can assert the exact `code`, never a stringly-typed message.
// ---------------------------------------------------------------------------

export type MessageErrorCode =
  | "MESSAGE_NOT_FOUND"
  | "NOT_AUTHOR"
  | "MESSAGE_DELETED";

export class MessageServiceError extends Error {
  constructor(
    readonly code: MessageErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "MessageServiceError";
  }
}

export const sendDirectMessageInputSchema = z.object({
  subjectType: z.enum(conversationSubjectTypeEnum.enumValues),
  /**
   * Who/what the thread is about (schema comment): Clerk user id (owner),
   * guest_sessions/bookings ref (guest), contacts ref (contractor), or an
   * E.164 number for unmatched public inquiries.
   */
  subjectRef: z.string().min(1),
  /** Transport-level sender role — vocabulary owned by the agent pipe. */
  role: z.string().min(1),
  /**
   * Iteration 3 authorship stamp: the acting participant's ref (owner Clerk
   * id, or the guest/contact participant ref). Persisted to `sender_ref` so
   * only the author may later edit/delete this message. Omitted for
   * agent/system messages, which have no human author and can never be edited.
   */
  senderRef: z.string().min(1).optional(),
  content: jsonValueSchema,
  channel: z.enum(messageChannelEnum.enumValues).default("app"),
  /**
   * External idempotency key (Gmail message id for the Google Voice/SMS
   * channel) — a duplicate send with the same ref is a no-op returning the
   * existing message.
   */
  externalRef: z.string().min(1).optional(),
  audioUrl: z.url().optional(),
});
export type SendDirectMessageInput = z.input<
  typeof sendDirectMessageInputSchema
>;

export type SendDirectMessageResult = {
  conversation: Conversation;
  message: Message;
  /** false when the externalRef idempotency guard suppressed a duplicate. */
  created: boolean;
};

/**
 * Finds the existing `kind=direct` thread for a subject, creating it on
 * first contact. (No unique index backs (kind, subject_type, subject_ref) in
 * the frozen schema, so a concurrent first-send race can duplicate a thread
 * — acceptable for a single-owner app.)
 */
export async function getOrCreateDirectConversation(
  subjectType: ConversationSubjectType,
  subjectRef: string,
): Promise<Conversation> {
  const existing = await db.query.conversations.findFirst({
    where: and(
      eq(conversations.kind, "direct"),
      eq(conversations.subjectType, subjectType),
      eq(conversations.subjectRef, subjectRef),
    ),
  });
  if (existing) return existing;
  const [row] = await db
    .insert(conversations)
    .values({ subjectType, subjectRef, kind: "direct" })
    .returning();
  return row;
}

/**
 * Sends a direct message: creates the subject's `kind=direct` conversation
 * if it doesn't exist, then appends the message to it (AC-FN-4).
 */
export async function sendDirectMessage(
  input: SendDirectMessageInput,
): Promise<SendDirectMessageResult> {
  const parsed = sendDirectMessageInputSchema.parse(input);
  const conversation = await getOrCreateDirectConversation(
    parsed.subjectType,
    parsed.subjectRef,
  );
  const values = {
    conversationId: conversation.id,
    role: parsed.role,
    senderRef: parsed.senderRef,
    channel: parsed.channel,
    externalRef: parsed.externalRef,
    audioUrl: parsed.audioUrl,
    content: parsed.content,
  };
  if (parsed.externalRef) {
    const inserted = await db
      .insert(messages)
      .values(values)
      .onConflictDoNothing({ target: messages.externalRef })
      .returning();
    if (inserted.length > 0) {
      return { conversation, message: inserted[0], created: true };
    }
    const existing = await db.query.messages.findFirst({
      where: eq(messages.externalRef, parsed.externalRef),
    });
    if (!existing) {
      throw new Error(
        `message with external_ref ${parsed.externalRef} conflicted but was not found`,
      );
    }
    return { conversation, message: existing, created: false };
  }
  const [message] = await db.insert(messages).values(values).returning();
  return { conversation, message, created: true };
}

export async function getConversation(
  id: string,
): Promise<Conversation | undefined> {
  return db.query.conversations.findFirst({
    where: eq(conversations.id, z.uuid().parse(id)),
  });
}

/** Direct (human) threads only, newest first — the Messages inbox list. */
export async function listDirectConversations(filter?: {
  subjectType?: ConversationSubjectType;
}): Promise<Conversation[]> {
  const conditions = [
    eq(conversations.kind, "direct" as const),
    filter?.subjectType
      ? eq(conversations.subjectType, filter.subjectType)
      : undefined,
  ].filter((c) => c !== undefined);
  return db
    .select()
    .from(conversations)
    .where(and(...conditions))
    .orderBy(desc(conversations.createdAt));
}

/** A conversation's messages in send order. */
export async function listMessages(conversationId: string): Promise<Message[]> {
  return db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, z.uuid().parse(conversationId)))
    .orderBy(asc(messages.createdAt), asc(messages.id));
}

// ---------------------------------------------------------------------------
// D2 — message lifecycle on `kind=direct` threads (AC-FN-1..4)
//
// Authorship is the single gate for edit/delete: the acting participant must
// equal the message's `sender_ref`. A message with no `sender_ref` (agent /
// system) therefore has no author and can never be edited or deleted here.
// All rules are enforced in the service, not the UI.
// ---------------------------------------------------------------------------

async function findMessageOrThrow(messageId: string): Promise<Message> {
  const message = await db.query.messages.findFirst({
    where: eq(messages.id, z.uuid().parse(messageId)),
  });
  if (!message) {
    throw new MessageServiceError(
      "MESSAGE_NOT_FOUND",
      `message ${messageId} not found`,
    );
  }
  return message;
}

/**
 * Authorship gate (AC-FN-1): the acting participant may only act on a message
 * they authored. A null `sender_ref` (agent/system message) has no author, so
 * every participant is rejected. Throws `NOT_AUTHOR` on mismatch.
 */
function assertAuthor(message: Message, actingParticipantRef: string): void {
  if (
    message.senderRef === null ||
    message.senderRef !== actingParticipantRef
  ) {
    throw new MessageServiceError(
      "NOT_AUTHOR",
      `participant ${actingParticipantRef} did not author message ${message.id}`,
    );
  }
}

export const editMessageInputSchema = z.object({
  messageId: z.uuid(),
  /** The participant attempting the edit — must equal the message's sender_ref. */
  actingParticipantRef: z.string().min(1),
  content: jsonValueSchema,
});
export type EditMessageInput = z.input<typeof editMessageInputSchema>;

/**
 * Edit a message the acting participant authored (AC-FN-1, AC-FN-2).
 *
 * - Author-only: a non-author is REJECTED server-side (`NOT_AUTHOR`).
 * - Stamps `edited_at` so an edited message can NEVER present as pristine; the
 *   original `created_at` is preserved untouched.
 * - A tombstoned (soft-deleted) message cannot be edited (`MESSAGE_DELETED`).
 */
export async function editMessage(input: EditMessageInput): Promise<Message> {
  const parsed = editMessageInputSchema.parse(input);
  const message = await findMessageOrThrow(parsed.messageId);
  assertAuthor(message, parsed.actingParticipantRef);
  if (message.deletedAt !== null) {
    throw new MessageServiceError(
      "MESSAGE_DELETED",
      `message ${parsed.messageId} is deleted and cannot be edited`,
    );
  }
  const [updated] = await db
    .update(messages)
    .set({ content: parsed.content, editedAt: new Date() })
    .where(eq(messages.id, parsed.messageId))
    .returning();
  return updated;
}

export const deleteMessageInputSchema = z.object({
  messageId: z.uuid(),
  /** The participant attempting the delete — must equal the message's sender_ref. */
  actingParticipantRef: z.string().min(1),
});
export type DeleteMessageInput = z.input<typeof deleteMessageInputSchema>;

/**
 * Soft-delete a message the acting participant authored (AC-FN-1, AC-FN-3).
 *
 * - Author-only: a non-author is REJECTED server-side (`NOT_AUTHOR`).
 * - SOFT delete only: sets `deleted_at` and KEEPS the row (content and its
 *   position in history preserved). No code path hard-deletes a message — the
 *   thread is the operational record of what was agreed.
 * - Idempotent: re-deleting an already-tombstoned message preserves the
 *   original `deleted_at` and returns the row unchanged.
 */
export async function deleteMessage(
  input: DeleteMessageInput,
): Promise<Message> {
  const parsed = deleteMessageInputSchema.parse(input);
  const message = await findMessageOrThrow(parsed.messageId);
  assertAuthor(message, parsed.actingParticipantRef);
  if (message.deletedAt !== null) {
    return message;
  }
  const [updated] = await db
    .update(messages)
    .set({ deletedAt: new Date() })
    .where(eq(messages.id, parsed.messageId))
    .returning();
  return updated;
}

export const markReadInputSchema = z.object({
  conversationId: z.uuid(),
  /** The participant whose read watermark advances (owner/guest/contact ref). */
  participantRef: z.string().min(1),
  /** The message the participant has now read up to (inclusive). */
  messageId: z.uuid(),
});
export type MarkReadInput = z.input<typeof markReadInputSchema>;

/**
 * True when `candidate` sits strictly after `current` in send order, matching
 * the `asc(created_at), asc(id)` order {@link listMessages} returns. Messages
 * are never hard-deleted, so a watermark pointer never dangles.
 */
function isNewerMessage(candidate: Message, current: Message): boolean {
  const candidateTime = candidate.createdAt.getTime();
  const currentTime = current.createdAt.getTime();
  if (candidateTime !== currentTime) return candidateTime > currentTime;
  return candidate.id > current.id;
}

/**
 * Advance the acting participant's read watermark (AC-FN-4).
 *
 * - Per participant: only the acting participant's `message_read_state` row is
 *   touched (unique on (conversation_id, participant_ref)).
 * - Monotonic: the watermark only ever moves to a NEWER message; marking an
 *   older-or-equal message is a no-op (never regresses).
 * - Idempotent: a repeat mark of the same message changes nothing.
 *
 * The target message must belong to the conversation.
 */
export async function markRead(
  input: MarkReadInput,
): Promise<MessageReadState> {
  const parsed = markReadInputSchema.parse(input);

  const target = await db.query.messages.findFirst({
    where: and(
      eq(messages.id, parsed.messageId),
      eq(messages.conversationId, parsed.conversationId),
    ),
  });
  if (!target) {
    throw new MessageServiceError(
      "MESSAGE_NOT_FOUND",
      `message ${parsed.messageId} is not in conversation ${parsed.conversationId}`,
    );
  }

  const existing = await db.query.messageReadState.findFirst({
    where: and(
      eq(messageReadState.conversationId, parsed.conversationId),
      eq(messageReadState.participantRef, parsed.participantRef),
    ),
  });

  if (!existing) {
    const [created] = await db
      .insert(messageReadState)
      .values({
        conversationId: parsed.conversationId,
        participantRef: parsed.participantRef,
        lastReadMessageId: parsed.messageId,
        lastReadAt: new Date(),
      })
      .returning();
    return created;
  }

  // Monotonic guard: advance only when the target is strictly newer than the
  // current watermark. A null watermark (row exists, never marked) advances.
  // The lookup is SCOPED to this conversation — `last_read_message_id` is not an
  // FK, so a stale/corrupted watermark pointing at another thread's message
  // resolves to nothing here and the guard advances to the correct in-thread
  // target rather than comparing against a foreign send order.
  if (existing.lastReadMessageId !== null) {
    const current = await db.query.messages.findFirst({
      where: and(
        eq(messages.id, existing.lastReadMessageId),
        eq(messages.conversationId, parsed.conversationId),
      ),
    });
    if (current && !isNewerMessage(target, current)) {
      return existing;
    }
  }

  const [updated] = await db
    .update(messageReadState)
    .set({ lastReadMessageId: parsed.messageId, lastReadAt: new Date() })
    .where(eq(messageReadState.id, existing.id))
    .returning();
  return updated;
}

// ---------------------------------------------------------------------------
// D3 — thread queries (AC-FN-5)
//
// Three readers over `kind=direct` threads:
//   - listOwnerThreads : the owner's Messages inbox — one row per thread with
//     the resolved counterparty, the last message, and an unread count derived
//     from the owner's read watermark.
//   - getThreadHistory : a single thread's messages, paginated + ascending,
//     INCLUDING tombstoned messages in position with their bodies suppressed.
//   - getGuestThreadByToken / getContactThreadByToken : tokenized isolation —
//     a token resolves ONLY to its own thread (its own subject_ref), so a
//     foreign token can never read another party's history.
// ---------------------------------------------------------------------------

/** Default page size for {@link getThreadHistory}. A direct thread is low-volume
 * (the whole thread is meant to fit one view — plan §"no RAG"), so the default
 * loads the thread in full; the offset window is a safety valve, not the norm. */
const DEFAULT_THREAD_PAGE_SIZE = 100;

/**
 * A thread message as returned to a READER. A tombstoned (soft-deleted) message
 * keeps its row and its position in history, but its `content` is suppressed to
 * `null` here so a deleted body never crosses the wire (AC-FN-3). `deletedAt`
 * being non-null is the signal for the UI to render a tombstone in place.
 */
export type ThreadMessage = Message;

/** Suppress a tombstoned message's body; pass a live message through untouched. */
function toThreadMessage(message: Message): ThreadMessage {
  if (message.deletedAt !== null) {
    return { ...message, content: null };
  }
  return message;
}

export type OwnerThreadSummary = {
  conversation: Conversation;
  participant: {
    subjectType: ConversationSubjectType;
    /** The thread's subject_ref: booking id (guest), contact id (contractor),
     * E.164 number (public inquiry), or owner ref. */
    subjectRef: string;
    /** Resolved counterparty label: guest name / contact name, else the ref. */
    displayName: string;
  };
  /** Newest message (body suppressed if tombstoned), or null for an empty thread. */
  lastMessage: ThreadMessage | null;
  /** Messages the owner has not yet read (see {@link countUnreadForOwner}). */
  unreadCount: number;
};

/**
 * Count the owner's unread messages in a thread, derived from their read
 * watermark. A message is unread when it is newer than the watermark, was not
 * authored by the owner (you never have unread mail from yourself), and is not
 * a tombstone (a removed message is nothing to read). A missing watermark means
 * the thread was never opened → every inbound, live message is unread.
 */
function countUnreadForOwner(
  ascMessages: Message[],
  watermark: MessageReadState | undefined,
  ownerRef: string,
): number {
  const watermarkId = watermark?.lastReadMessageId ?? null;
  const watermarkMessage =
    watermarkId !== null
      ? (ascMessages.find((m) => m.id === watermarkId) ?? null)
      : null;

  return ascMessages.filter((m) => {
    if (m.deletedAt !== null) return false;
    if (m.senderRef === ownerRef) return false;
    if (watermarkMessage === null) return true;
    return isNewerMessage(m, watermarkMessage);
  }).length;
}

/**
 * The owner's Messages inbox: every `kind=direct` thread with its resolved
 * counterparty, last message, and unread count. Newest activity first (threads
 * with no messages sort by creation, last). `ownerRef` is the participant ref
 * the owner's read watermark is keyed by.
 */
export async function listOwnerThreads(
  ownerRef: string,
): Promise<OwnerThreadSummary[]> {
  const threads = await listDirectConversations();
  if (threads.length === 0) return [];

  const conversationIds = threads.map((t) => t.id);

  const guestRefs = threads
    .filter((t) => t.subjectType === "guest")
    .map((t) => t.subjectRef);
  const contactRefs = threads
    .filter((t) => t.subjectType === "contractor")
    .map((t) => t.subjectRef);

  const [allMessages, watermarks, guestRows, contactRows] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(inArray(messages.conversationId, conversationIds))
      .orderBy(asc(messages.createdAt), asc(messages.id)),
    db
      .select()
      .from(messageReadState)
      .where(
        and(
          inArray(messageReadState.conversationId, conversationIds),
          eq(messageReadState.participantRef, ownerRef),
        ),
      ),
    guestRefs.length > 0
      ? db
          .select({ id: bookings.id, guestName: bookings.guestName })
          .from(bookings)
          .where(inArray(bookings.id, guestRefs))
      : Promise.resolve([] as { id: string; guestName: string | null }[]),
    contactRefs.length > 0
      ? db
          .select({ id: contacts.id, name: contacts.name })
          .from(contacts)
          .where(inArray(contacts.id, contactRefs))
      : Promise.resolve([] as { id: string; name: string }[]),
  ]);

  const guestNameById = new Map(
    guestRows.map((r) => [r.id, r.guestName ?? undefined]),
  );
  const contactNameById = new Map(contactRows.map((r) => [r.id, r.name]));

  const messagesByConversation = new Map<string, Message[]>();
  for (const message of allMessages) {
    const bucket = messagesByConversation.get(message.conversationId);
    if (bucket) {
      bucket.push(message);
    } else {
      messagesByConversation.set(message.conversationId, [message]);
    }
  }

  const watermarkByConversation = new Map(
    watermarks.map((w) => [w.conversationId, w]),
  );

  const summaries: OwnerThreadSummary[] = threads.map((conversation) => {
    const threadMessages = messagesByConversation.get(conversation.id) ?? [];
    const last = threadMessages.at(-1) ?? null;
    return {
      conversation,
      participant: {
        subjectType: conversation.subjectType,
        subjectRef: conversation.subjectRef,
        displayName: resolveParticipantName(
          conversation.subjectType,
          conversation.subjectRef,
          guestNameById,
          contactNameById,
        ),
      },
      lastMessage: last ? toThreadMessage(last) : null,
      unreadCount: countUnreadForOwner(
        threadMessages,
        watermarkByConversation.get(conversation.id),
        ownerRef,
      ),
    };
  });

  // Newest activity first; threads with no messages fall back to when the
  // thread itself was created, and sort after any thread that has messages.
  return summaries.sort((a, b) => activityTime(b) - activityTime(a));
}

function activityTime(summary: OwnerThreadSummary): number {
  return (
    summary.lastMessage?.createdAt.getTime() ??
    summary.conversation.createdAt.getTime()
  );
}

/** How a thread's counterparty is labelled in the inbox: the guest's or
 * contact's name when the ref resolves, else the raw ref (a public-inquiry
 * number, or an owner ref). */
function resolveParticipantName(
  subjectType: ConversationSubjectType,
  subjectRef: string,
  guestNameById: Map<string, string | undefined>,
  contactNameById: Map<string, string>,
): string {
  if (subjectType === "guest") {
    return guestNameById.get(subjectRef) ?? subjectRef;
  }
  if (subjectType === "contractor") {
    return contactNameById.get(subjectRef) ?? subjectRef;
  }
  return subjectRef;
}

export type ThreadHistoryPage = {
  messages: ThreadMessage[];
  /** Total messages in the thread, tombstones included. */
  total: number;
  /** True when messages older/newer than this window remain unfetched. */
  hasMore: boolean;
};

/**
 * A single thread's messages, ascending (send order), paginated by
 * offset/limit. Tombstoned messages are INCLUDED in position with their bodies
 * suppressed (see {@link toThreadMessage}) — the thread is the operational
 * record, so a deleted message still occupies its slot in history.
 */
export async function getThreadHistory(
  conversationId: string,
  opts?: { limit?: number; offset?: number },
): Promise<ThreadHistoryPage> {
  const id = z.uuid().parse(conversationId);
  const limit = opts?.limit ?? DEFAULT_THREAD_PAGE_SIZE;
  const offset = opts?.offset ?? 0;

  const [rows, totals] = await Promise.all([
    db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(asc(messages.createdAt), asc(messages.id))
      .limit(limit)
      .offset(offset),
    db
      .select({ value: count() })
      .from(messages)
      .where(eq(messages.conversationId, id)),
  ]);

  const total = totals[0]?.value ?? 0;
  return {
    messages: rows.map(toThreadMessage),
    total,
    hasMore: offset + rows.length < total,
  };
}

/**
 * Every participant's read watermark for a thread — the owner's and the
 * counterparty's (one row per participant, unique on (conversation, participant)).
 * The owner thread view (D5) derives read receipts from these: a message is
 * "read by" a participant when that participant's watermark sits at or past it.
 * Read-only; advancing a watermark is {@link markRead}.
 */
export async function listThreadReadState(
  conversationId: string,
): Promise<MessageReadState[]> {
  return db
    .select()
    .from(messageReadState)
    .where(
      eq(messageReadState.conversationId, z.uuid().parse(conversationId)),
    );
}

/**
 * A tokenized participant's own thread — the guest/contractor "message the
 * host" view. `conversation` is null until the first message creates the
 * thread; `participantRef` is the ref the participant authors as (their
 * `sender_ref` on send, so only they may later edit/delete their own message).
 */
export type TokenizedThread = {
  conversation: Conversation | null;
  participantRef: string;
  messages: ThreadMessage[];
};

/**
 * Load the single `kind=direct` thread for a resolved participant. Isolation is
 * structural: the caller has already resolved the token to ITS OWN subject_ref,
 * and this only ever queries `(kind=direct, subjectType, subjectRef=that ref)`
 * — a different token resolves to a different ref and a different (or absent)
 * thread, so cross-thread reads are impossible by construction.
 */
async function loadTokenizedThread(
  subjectType: ConversationSubjectType,
  participantRef: string,
): Promise<TokenizedThread> {
  const conversation = await db.query.conversations.findFirst({
    where: and(
      eq(conversations.kind, "direct"),
      eq(conversations.subjectType, subjectType),
      eq(conversations.subjectRef, participantRef),
    ),
  });
  if (!conversation) {
    return { conversation: null, participantRef, messages: [] };
  }
  const { messages: history } = await getThreadHistory(conversation.id);
  return { conversation, participantRef, messages: history };
}

/**
 * Resolve a guest token to its OWN thread (AC-FN-5). The token verifies to its
 * booking; the guest thread is keyed by that booking id. Returns `null` (fail
 * closed, same contract as {@link verifyGuestToken}) when the token is
 * malformed, unknown, expired, or its booking is cancelled — never another
 * booking's history.
 */
export async function getGuestThreadByToken(
  token: string,
  now: Date = new Date(),
): Promise<TokenizedThread | null> {
  const resolved = await verifyGuestToken(token, now);
  if (!resolved) return null;
  return loadTokenizedThread("guest", resolved.booking.id);
}

/**
 * Resolve a contact token to its OWN thread (AC-FN-5). The token verifies to
 * its contact; the contractor thread is keyed by that contact id. Returns
 * `null` (fail closed, same contract as {@link verifyContactToken}) when the
 * token is malformed, unknown, revoked, or expired — never another contact's
 * history.
 */
export async function getContactThreadByToken(
  token: string,
  now: Date = new Date(),
): Promise<TokenizedThread | null> {
  const resolved = await verifyContactToken(token, now);
  if (!resolved) return null;
  return loadTokenizedThread("contractor", resolved.contact.id);
}

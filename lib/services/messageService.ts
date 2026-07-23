/**
 * Direct-message threads — `kind=direct` conversations/messages: the owner's
 * Messages inbox (owner spec §5.4) and guest/contractor "message the host"
 * threads. Distinct from `kind=agent_chat` transcripts, which the agent pipe
 * (D8) owns.
 *
 * Source: docs/PLAN.md "Data model" → conversations / messages; Track B plan
 * D4 (AC-FN-4: send creates-or-appends).
 */
import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";

import { jsonValueSchema } from "@/lib/a2ui/protocol";
import { db } from "@/lib/db";
import {
  conversationSubjectTypeEnum,
  conversations,
  messageChannelEnum,
  messages,
} from "@/lib/db/schema";

export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type ConversationSubjectType =
  (typeof conversationSubjectTypeEnum.enumValues)[number];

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

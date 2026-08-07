/**
 * Agent-chat conversation lookup — the single home for "which `conversations`
 * row is the agent transcript for this subject".
 *
 * Extracted so the WRITE path (the pipe, {@link ./pipe}) and the READ path (the
 * cold-start rehydration resolver, {@link ./rehydrate}) agree on the identity of
 * an agent thread — a `kind=agent_chat` row keyed by `(subjectType, subjectRef)`
 * — without either duplicating the predicate or the rehydration resolver having
 * to import the pipe (which pulls all three surface toolsets into a read).
 *
 * Server-only: constructs no state, just queries `@/lib/db`.
 */
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  conversations,
  type conversationSubjectTypeEnum,
} from "@/lib/db/schema";

export type ConversationSubjectType =
  (typeof conversationSubjectTypeEnum.enumValues)[number];

/** The `conversations.kind` that marks an agent transcript (vs a `direct` thread). */
export const AGENT_CHAT_KIND = "agent_chat" as const;

/**
 * The agent-transcript conversation id for a subject, or `null` when the subject
 * has never had a turn. FIND-ONLY: it never creates a row, so a cold owner
 * rehydrates to nothing rather than minting an empty conversation on sheet open.
 */
export async function findAgentConversationId(
  subjectType: ConversationSubjectType,
  subjectRef: string,
): Promise<string | null> {
  const existing = await db.query.conversations.findFirst({
    columns: { id: true },
    where: and(
      eq(conversations.kind, AGENT_CHAT_KIND),
      eq(conversations.subjectType, subjectType),
      eq(conversations.subjectRef, subjectRef),
    ),
  });
  return existing?.id ?? null;
}

/**
 * The agent-transcript conversation id for a subject, creating it on the first
 * turn. The pipe uses this to open (or reopen) the transcript it persists into.
 */
export async function getOrCreateAgentConversationId(
  subjectType: ConversationSubjectType,
  subjectRef: string,
): Promise<string> {
  const existing = await findAgentConversationId(subjectType, subjectRef);
  if (existing) return existing;
  const [row] = await db
    .insert(conversations)
    .values({ subjectType, subjectRef, kind: AGENT_CHAT_KIND })
    .returning({ id: conversations.id });
  return row.id;
}

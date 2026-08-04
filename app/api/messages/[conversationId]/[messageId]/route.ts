/**
 * Owner message lifecycle — edit + soft-delete endpoint (Iteration 3 / D8,
 * AC-UI-4).
 *
 * `PATCH  /api/messages/{conversationId}/{messageId}` edits the body of a
 * message the owner authored; `DELETE` soft-deletes it (tombstone, never a hard
 * delete). Both return the updated message (serialized) so the thread view can
 * swap the bubble in place without a refetch — an edited message gains its
 * `editedAt` marker, a deleted one becomes a tombstone.
 *
 * Author-only, enforced server-side (D2): the acting participant is the owner
 * resolved from the session ({@link resolveOwnerRef}), passed as
 * `actingParticipantRef`. {@link editMessage}/{@link deleteMessage} reject any
 * message the caller did not author (`NOT_AUTHOR` → 403) — the UI hiding the
 * overflow menu on others' messages is a convenience, not the gate. As with the
 * send route, only `kind=direct` threads are served (agent transcripts are the
 * agent pipe's, not the Messages inbox's) and an unauthenticated production
 * request is a 401, never a defaulted author.
 *
 * Node runtime (Neon HTTP + Drizzle); uncached.
 */
import { z } from "zod"

import { resolveOwnerRef } from "@/lib/auth/ownerRef"
import {
  deleteMessage,
  editMessage,
  getConversation,
  MessageServiceError,
  type MessageErrorCode,
} from "@/lib/services/messageService"
import { serializeMessage } from "@/components/a2ui/messages/thread-model"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** The edit body: the replacement text, trimmed and bounded to the same cap as
 * a fresh send (a direct thread stays within one prompt/one view). */
const editBodySchema = z.object({
  content: z.string().trim().min(1).max(4000),
})

/** Map a lifecycle-rule violation to an HTTP status. Authorship is a 403 (the
 * owner is authenticated but not the author); a missing message is a 404; an
 * already-tombstoned edit target is a 409 (a deleted message can't be edited). */
const ERROR_STATUS: Record<MessageErrorCode, number> = {
  MESSAGE_NOT_FOUND: 404,
  NOT_AUTHOR: 403,
  MESSAGE_DELETED: 409,
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  })
}

/** Resolve the owner and confirm the target is a real `kind=direct` thread —
 * the shared preamble for both verbs. Returns the owner ref on success, or the
 * Response to short-circuit with. */
async function resolveDirectThread(
  conversationId: string,
): Promise<{ ownerRef: string } | { response: Response }> {
  const ownerRef = await resolveOwnerRef()
  if (!ownerRef) {
    return { response: json({ error: "owner session required" }, 401) }
  }
  if (!z.uuid().safeParse(conversationId).success) {
    return { response: json({ error: "invalid conversation id" }, 400) }
  }
  const conversation = await getConversation(conversationId)
  if (!conversation || conversation.kind !== "direct") {
    return { response: json({ error: "thread not found" }, 404) }
  }
  return { ownerRef }
}

export async function PATCH(
  request: Request,
  ctx: { params: Promise<{ conversationId: string; messageId: string }> },
): Promise<Response> {
  const { conversationId, messageId } = await ctx.params
  if (!z.uuid().safeParse(messageId).success) {
    return json({ error: "invalid message id" }, 400)
  }

  const resolved = await resolveDirectThread(conversationId)
  if ("response" in resolved) return resolved.response

  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return json({ error: "invalid JSON body" }, 400)
  }
  const parsed = editBodySchema.safeParse(payload)
  if (!parsed.success) {
    return json({ error: "message content required" }, 422)
  }

  try {
    const message = await editMessage({
      messageId,
      actingParticipantRef: resolved.ownerRef,
      content: parsed.data.content,
    })
    return json({ message: serializeMessage(message) })
  } catch (error) {
    if (error instanceof MessageServiceError) {
      return json({ error: error.code }, ERROR_STATUS[error.code])
    }
    throw error
  }
}

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ conversationId: string; messageId: string }> },
): Promise<Response> {
  const { conversationId, messageId } = await ctx.params
  if (!z.uuid().safeParse(messageId).success) {
    return json({ error: "invalid message id" }, 400)
  }

  const resolved = await resolveDirectThread(conversationId)
  if ("response" in resolved) return resolved.response

  try {
    const message = await deleteMessage({
      messageId,
      actingParticipantRef: resolved.ownerRef,
    })
    return json({ message: serializeMessage(message) })
  } catch (error) {
    if (error instanceof MessageServiceError) {
      return json({ error: error.code }, ERROR_STATUS[error.code])
    }
    throw error
  }
}

/**
 * Owner thread send — composer endpoint (Iteration 3 / D7, AC-UI-3).
 *
 * `POST /api/messages/{conversationId}` appends the owner's typed message to a
 * `kind=direct` thread and returns the created message (serialized) so the
 * composer can swap its optimistic bubble for the confirmed record without a
 * refetch. The send routes through D2's {@link sendDirectMessage}, stamping the
 * owner as `sender_ref` (authorship) — so only the owner may later edit/delete
 * it — with the transport `role="owner"` the seed and agent pipe use.
 *
 * Owner-only: the caller is resolved server-side ({@link resolveOwnerRef} —
 * Clerk session, with a dev fallback where keys are unprovisioned); an
 * unauthenticated production request is a 401, never a defaulted author. Only
 * `kind=direct` threads accept a send here — agent transcripts
 * (`kind=agent_chat`) are the agent pipe's, not the Messages inbox's, and
 * resolve to 404. The subject the message is filed under comes from the
 * conversation itself, never the client, so a caller cannot redirect a send
 * into another thread.
 *
 * Node runtime (Neon HTTP + Drizzle); uncached.
 */
import { z } from "zod";

import { resolveOwnerRef } from "@/lib/auth/ownerRef";
import {
  getConversation,
  sendDirectMessage,
} from "@/lib/services/messageService";
import { serializeMessage } from "@/components/a2ui/messages/thread-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The typed body the composer sends: a non-empty message, trimmed and bounded.
 * A direct thread is low-volume operational chatter, not long-form — the cap
 * keeps a single message well within one prompt/one view. */
const sendBodySchema = z.object({
  content: z.string().trim().min(1).max(4000),
});

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ conversationId: string }> },
): Promise<Response> {
  const ownerRef = await resolveOwnerRef();
  if (!ownerRef) {
    return json({ error: "owner session required" }, 401);
  }

  const { conversationId } = await ctx.params;
  if (!z.uuid().safeParse(conversationId).success) {
    return json({ error: "invalid conversation id" }, 400);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "invalid JSON body" }, 400);
  }
  const parsed = sendBodySchema.safeParse(payload);
  if (!parsed.success) {
    return json({ error: "message content required" }, 422);
  }

  const conversation = await getConversation(conversationId);
  if (!conversation || conversation.kind !== "direct") {
    return json({ error: "thread not found" }, 404);
  }

  // The subject comes from the resolved conversation, never the client — the
  // existing thread is found (not recreated) by getOrCreateDirectConversation.
  const { message } = await sendDirectMessage({
    subjectType: conversation.subjectType,
    subjectRef: conversation.subjectRef,
    role: "owner",
    senderRef: ownerRef,
    content: parsed.data.content,
  });

  return json({ message: serializeMessage(message) }, 201);
}

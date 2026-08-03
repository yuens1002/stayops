/**
 * Owner thread history — poll endpoint (Iteration 3 / D5).
 *
 * `GET /api/messages/{conversationId}/history` → `{ messages, readState }` for a
 * `kind=direct` thread. The owner thread view re-fetches this on focus and a
 * light interval (owner-decided freshness: poll, NOT SSE) and re-derives read
 * receipts; there is no realtime transport here.
 *
 * Owner-only: the caller is resolved server-side ({@link resolveOwnerRef} —
 * Clerk session, with a dev fallback where keys are unprovisioned). An
 * unauthenticated production request is a 401, never a defaulted identity.
 * Only `kind=direct` threads are served — agent transcripts (`kind=agent_chat`)
 * are the agent pipe's, not the Messages inbox's, and resolve to 404.
 *
 * Node runtime (Neon HTTP + Drizzle); not cached (Route Handlers are uncached
 * by default) with `no-store` so a poll always reflects the latest write.
 */
import { z } from "zod";

import { resolveOwnerRef } from "@/lib/auth/ownerRef";
import {
  getConversation,
  getThreadHistory,
  listThreadReadState,
} from "@/lib/services/messageService";
import {
  serializeMessage,
  serializeReadState,
  type ThreadHistoryPayload,
} from "@/components/a2ui/messages/thread-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function GET(
  _request: Request,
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

  const conversation = await getConversation(conversationId);
  if (!conversation || conversation.kind !== "direct") {
    return json({ error: "thread not found" }, 404);
  }

  const [history, readState] = await Promise.all([
    getThreadHistory(conversationId),
    listThreadReadState(conversationId),
  ]);

  const payload: ThreadHistoryPayload = {
    messages: history.messages.map(serializeMessage),
    readState: readState.map(serializeReadState),
  };
  return json(payload);
}

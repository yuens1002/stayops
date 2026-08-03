/**
 * Tokenized thread send — guest/contractor composer endpoint (Iteration 3 / D9,
 * AC-UI-5).
 *
 * `POST /api/messages/link/{kind}/{token}` appends the party's typed message to
 * its OWN `kind=direct` thread and returns the created message (serialized) so
 * the shared composer can swap its optimistic bubble for the confirmed record
 * without a refetch — the same `OwnerThreadComposer`, pointed at the token base.
 *
 * Authorship: the token is the credential (there is NO owner session here). It
 * resolves to the party's own subject ({@link resolvePublicSendTarget} — booking
 * id for a guest, contact id for a contractor), and that ref is stamped as BOTH
 * the thread subject and the message's `sender_ref` — so a party can only ever
 * author into, and as, itself; a malformed/unknown/expired/revoked token is a
 * 401. The subject is never taken from the client, so a send cannot be
 * redirected into another thread.
 *
 * Node runtime (Neon HTTP + Drizzle); uncached.
 */
import { z } from "zod";

import { resolvePublicSendTarget } from "@/lib/messaging/publicThread";
import { sendDirectMessage } from "@/lib/services/messageService";
import { serializeMessage } from "@/components/a2ui/messages/thread-model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const kindSchema = z.enum(["guest", "contractor"]);

/** The typed body the composer sends: a non-empty message, trimmed and bounded —
 * the same cap the owner send route uses (a direct thread stays within one view). */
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
  ctx: { params: Promise<{ kind: string; token: string }> },
): Promise<Response> {
  const { kind, token } = await ctx.params;
  const parsedKind = kindSchema.safeParse(kind);
  if (!parsedKind.success) {
    return json({ error: "unknown surface" }, 404);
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

  const target = await resolvePublicSendTarget(parsedKind.data, token);
  if (!target) {
    return json({ error: "invalid or expired link" }, 401);
  }

  const { message } = await sendDirectMessage({
    subjectType: target.subjectType,
    subjectRef: target.participantRef,
    // Transport-level role for a human counterparty reply (the seed and agent
    // pipe use "user" for the non-owner side).
    role: "user",
    // Authorship stamp — only this party may later act on its own message.
    senderRef: target.participantRef,
    content: parsed.data.content,
  });

  return json({ message: serializeMessage(message) }, 201);
}

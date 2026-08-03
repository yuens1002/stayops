/**
 * Tokenized thread history — guest/contractor poll endpoint (Iteration 3 / D9).
 *
 * `GET /api/messages/link/{kind}/{token}/history` → `{ messages, readState }`
 * for the party's OWN `kind=direct` thread. The public single-thread view
 * (`<PublicThread />`) re-fetches this on focus + a light interval (owner-decided
 * freshness: poll, NOT SSE) — the same `ThreadView` the owner uses, pointed at
 * the token-keyed base instead of a conversation id.
 *
 * Tokenized isolation is the whole gate: {@link getPublicThreadPayload} resolves
 * the token to ITS OWN thread only ({@link import("@/lib/services/messageService").getGuestThreadByToken}
 * / `getContactThreadByToken`) — a malformed/unknown/expired/revoked token
 * resolves to nothing and answers 401, never another party's history. There is
 * no owner session here; the token IS the credential.
 *
 * Node runtime (Neon HTTP + Drizzle); uncached so a poll always reflects the
 * latest write.
 */
import { z } from "zod";

import { getPublicThreadPayload } from "@/lib/messaging/publicThread";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const kindSchema = z.enum(["guest", "contractor"]);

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
  ctx: { params: Promise<{ kind: string; token: string }> },
): Promise<Response> {
  const { kind, token } = await ctx.params;
  const parsedKind = kindSchema.safeParse(kind);
  if (!parsedKind.success) {
    return json({ error: "unknown surface" }, 404);
  }

  const payload = await getPublicThreadPayload(parsedKind.data, token);
  if (!payload) {
    return json({ error: "invalid or expired link" }, 401);
  }
  return json(payload);
}

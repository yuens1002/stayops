/**
 * Agent stream endpoint — Track B / D9 (AC-FN-10).
 *
 * `POST /api/agent/{owner|guest|contractor}` → an SSE stream of A2UI protocol
 * envelopes for one turn. The surface segment selects the toolset SERVER-SIDE
 * (`lib/agent/pipe.ts`) and the caller is resolved from the Clerk session
 * (owner) or the D5 token in `Authorization: Bearer` (guest/contractor) — the
 * body never carries identity or scope.
 *
 * POST rather than GET/EventSource: a turn carries the message list, and the
 * `(public)`/`(app)` shells read the stream with fetch.
 *
 * Node runtime (Neon HTTP + Drizzle via the pipe's transcript writes) and
 * force-dynamic so nothing is prerendered or cached.
 */
import {
  agentErrorResponse,
  agentTurnRequestSchema,
  formatIssues,
  readJsonBody,
  streamAgentTurn,
} from "@/lib/agent/transport";
import { isAgentSurface, resolveAgentCaller } from "@/lib/agent/caller";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(
  request: Request,
  ctx: { params: Promise<{ surface: string }> },
): Promise<Response> {
  const { surface } = await ctx.params;
  if (!isAgentSurface(surface)) {
    return agentErrorResponse(
      404,
      "unknown_surface",
      `Unknown agent surface ${JSON.stringify(surface)}.`,
    );
  }

  const caller = await resolveAgentCaller(request, surface);
  if (!caller.ok) {
    return agentErrorResponse(caller.status, caller.code, caller.message);
  }

  const parsed = agentTurnRequestSchema.safeParse(await readJsonBody(request));
  if (!parsed.success) {
    return agentErrorResponse(400, "invalid_request", formatIssues(parsed.error));
  }

  return streamAgentTurn({
    scope: caller.scope,
    messages: parsed.data.messages,
    confirmations: parsed.data.confirmations,
  });
}

/**
 * ClientAction endpoint — Track B / D9 (AC-FN-10).
 *
 * `POST /api/agent/action` — a tap on a rendered A2UI surface (confirm a gated
 * tool, complete a checklist step, …). The body's `action` is validated against
 * the frozen `clientActionSchema`; the interaction is then ROUTED INTO THE PIPE
 * as a user turn rather than dispatching a tool directly, so the surface's
 * server-side toolset scoping, the confirm gate, and the `tool_invocations`
 * audit write all still apply. The response is the same SSE envelope stream the
 * chat endpoint returns.
 *
 * The caller's surface is resolved from the Clerk session (owner) or the D5
 * token in `Authorization: Bearer` (guest/contractor) — there is no surface
 * segment to spoof. This static segment wins over the sibling `[surface]`
 * dynamic route, so `action` is never mistaken for a surface name.
 */
import {
  actionConfirmationKey,
  agentActionRequestSchema,
  agentErrorResponse,
  clientActionPrompt,
  formatIssues,
  readJsonBody,
  streamAgentTurn,
} from "@/lib/agent/transport";
import { resolveAnyCaller } from "@/lib/agent/caller";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request): Promise<Response> {
  const caller = await resolveAnyCaller(request);
  if (!caller.ok) {
    return agentErrorResponse(caller.status, caller.code, caller.message);
  }

  const parsed = agentActionRequestSchema.safeParse(await readJsonBody(request));
  if (!parsed.success) {
    return agentErrorResponse(400, "invalid_request", formatIssues(parsed.error));
  }

  const { action, messages, confirmations } = parsed.data;
  const key = actionConfirmationKey(action);

  return streamAgentTurn({
    scope: caller.scope,
    messages: [
      ...messages,
      { role: "user", content: clientActionPrompt(action) },
    ],
    confirmations: key ? [...(confirmations ?? []), key] : confirmations,
  });
}

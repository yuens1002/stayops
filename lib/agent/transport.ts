/**
 * Agent HTTP transport (Track B / D9, AC-FN-10) — the seam between the pipe
 * (D8) and the A2UI protocol (frozen T1 contract).
 *
 * One turn in, one SSE stream of protocol envelopes out. Both endpoints
 * (`/api/agent/{surface}` and `/api/agent/action`) run through
 * {@link streamAgentTurn} so request validation, caller scoping, and envelope
 * mapping exist exactly once.
 *
 * ENVELOPE MAPPING (`lib/a2ui/protocol.ts` is the authority — nothing else may
 * reach the wire, and every envelope is `serverEnvelopeSchema`-validated at the
 * single emit choke point before it is encoded):
 *
 *  - tool result, executed        → `receipt`  (view into `tool_invocations`)
 *  - tool result, needs_confirm   → `surface`  (a persisted `ConfirmCard`;
 *                                   its confirm tap comes back as a ClientAction)
 *  - tool result, error / SDK
 *    tool-error / stream error    → `error`    (never silent)
 *  - assistant text               → `message`  ONE envelope per turn, emitted
 *                                   after the row persists
 *
 * Why text is not streamed token-by-token: the frozen envelope union has no
 * delta type, and `message.messageId` is documented as "`messages.id` of the
 * persisted row" — which does not exist until the turn ends. Streaming partial
 * text would require a contract PR, not a transport workaround.
 */
import { z } from "zod";
import type { ModelMessage } from "ai";

import { parseComponent } from "@/lib/a2ui/catalog";
import {
  serverEnvelopeSchema,
  sseEventName,
  clientActionSchema,
  type ClientAction,
  type ServerEnvelope,
} from "@/lib/a2ui/protocol";
import { db } from "@/lib/db";
import { a2uiSurfaces } from "@/lib/db/schema";

import { runAgentPipe, type RunAgentPipeResult } from "./pipe";
import type { AgentCallerScope } from "./caller";
import type { ToolConfirmationData, ToolOutput } from "./tools/shared";

// ---------------------------------------------------------------------------
// Request shapes (client → server)
// ---------------------------------------------------------------------------

/**
 * Transcript cap per request. There are no session features (B4a deferred), so
 * the client supplies the context; this bounds what one request may replay.
 */
export const MAX_TURN_MESSAGES = 50;

/** Cap on confirmation keys echoed back in one turn. */
export const MAX_TURN_CONFIRMATIONS = 8;

/**
 * The client may only supply `user`/`assistant` turns — never `system` or
 * `tool`, which would let a caller forge instructions or tool results. The
 * system prompt and the toolset are the pipe's, server-side.
 */
const turnMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1),
});

const confirmationsSchema = z
  .array(z.string().min(1))
  .max(MAX_TURN_CONFIRMATIONS)
  .optional();

/** `POST /api/agent/{surface}` body. */
export const agentTurnRequestSchema = z.object({
  messages: z.array(turnMessageSchema).min(1).max(MAX_TURN_MESSAGES),
  confirmations: confirmationsSchema,
});

export type AgentTurnRequest = z.infer<typeof agentTurnRequestSchema>;

/** `POST /api/agent/action` body: the ClientAction plus its chat context. */
export const agentActionRequestSchema = z.object({
  action: clientActionSchema,
  messages: z.array(turnMessageSchema).max(MAX_TURN_MESSAGES).default([]),
  confirmations: confirmationsSchema,
});

export type AgentActionRequest = z.infer<typeof agentActionRequestSchema>;

// ---------------------------------------------------------------------------
// ClientAction → pipe turn
// ---------------------------------------------------------------------------

/** The `ConfirmCard` confirm tap — the only action with gating semantics. */
export const CONFIRM_ACTION = "confirm" as const;

/** Payload field carrying the key a gated tool refused on (`shared.ts`). */
export const CONFIRMATION_KEY_FIELD = "confirmationKey" as const;

/**
 * The confirmation key a confirm action authorizes, if any. A key only ever
 * ARRIVES from a `needs_confirmation` result the server itself produced, and
 * the gated tool re-derives it from the tool name + args — an attacker-supplied
 * key authorizes nothing but the exact call it names.
 */
export function actionConfirmationKey(action: ClientAction): string | null {
  if (action.action !== CONFIRM_ACTION) return null;
  const key = action.payload[CONFIRMATION_KEY_FIELD];
  return typeof key === "string" && key.length > 0 ? key : null;
}

/**
 * A surface interaction rendered as a user turn — the pipe is the only thing
 * that executes tools, so a tap routes into it as an instruction rather than
 * dispatching a tool directly (which would bypass the surface's toolset
 * scoping and the audit wrapper).
 */
export function clientActionPrompt(action: ClientAction): string {
  return [
    `[surface action] surface=${action.surfaceId} component=${action.componentId}`,
    `action=${action.action}`,
    `payload=${JSON.stringify(action.payload)}`,
    action.action === CONFIRM_ACTION
      ? "The user confirmed the pending action — re-issue the same tool call with the same arguments now."
      : "Handle this interaction with the appropriate tool.",
  ].join(" ");
}

function toModelMessages(
  turns: readonly z.infer<typeof turnMessageSchema>[],
): ModelMessage[] {
  return turns.map((turn) =>
    turn.role === "user"
      ? { role: "user", content: turn.content }
      : { role: "assistant", content: turn.content },
  );
}

// ---------------------------------------------------------------------------
// SSE encoding
// ---------------------------------------------------------------------------

export const SSE_RESPONSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-store, no-transform",
  Connection: "keep-alive",
  // Disable proxy buffering so receipts reach the renderer as they happen.
  "X-Accel-Buffering": "no",
};

/** One SSE event: `event: a2ui.<type>` + the JSON-encoded envelope. */
export function encodeSseEvent(envelope: ServerEnvelope): string {
  return `event: ${sseEventName(envelope.type)}\ndata: ${JSON.stringify(envelope)}\n\n`;
}

// ---------------------------------------------------------------------------
// Envelope stream
// ---------------------------------------------------------------------------

/** Component id of the confirm card inside a generated confirmation surface. */
export const CONFIRM_COMPONENT_ID = "confirm" as const;

const ENVELOPE_ERROR_CODE = "invalid_envelope";
const STREAM_ERROR_CODE = "stream_failed";
const TOOL_ERROR_CODE = "tool_failed";
const ABORT_ERROR_CODE = "aborted";

/** Narrows a tool's return value to the `runTool` output union. */
function asToolOutput(value: unknown): ToolOutput | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<ToolOutput>;
  if (candidate.ok === true) {
    return typeof (candidate as { toolInvocationId?: unknown })
      .toolInvocationId === "string"
      ? (candidate as ToolOutput)
      : null;
  }
  if (candidate.ok === false) {
    const status = (candidate as { status?: unknown }).status;
    return status === "needs_confirmation" || status === "error"
      ? (candidate as ToolOutput)
      : null;
  }
  return null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Persists the `ConfirmCard` surface a gated tool asked for and returns its
 * `a2ui_surfaces.id` — token surfaces rehydrate from Postgres, so a confirm
 * card outlives the request that produced it. The card is validated against
 * the catalog before it is stored or emitted.
 */
async function persistConfirmSurface(
  conversationId: string,
  output: ToolConfirmationData,
): Promise<{ surfaceId: string; component: ReturnType<typeof parseComponent> }> {
  const component = parseComponent({
    id: CONFIRM_COMPONENT_ID,
    type: "ConfirmCard",
    props: output.confirm,
  });
  const dataModel = {
    confirmationKey: output.confirmationKey,
    toolName: output.confirm.toolName,
  };
  const [row] = await db
    .insert(a2uiSurfaces)
    .values({ conversationId, components: [component], dataModel })
    .returning({ id: a2uiSurfaces.id });
  return { surfaceId: row.id, component };
}

/**
 * Maps one pipe result onto the protocol's envelope stream. Every candidate
 * envelope is parsed with `serverEnvelopeSchema` before it is written, so an
 * off-contract shape can never reach a renderer (AC-FN-10).
 */
export function agentEnvelopeStream(
  pipe: RunAgentPipeResult,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  // Flipped when the stream is done for — a client disconnect (the response
  // body is cancelled) or a normal close. The mapping loop stops and no write
  // is attempted on a dead controller.
  let stopped = false;

  return new ReadableStream<Uint8Array>({
    cancel() {
      stopped = true;
    },

    async start(controller) {
      const write = (envelope: ServerEnvelope) => {
        if (stopped) return;
        try {
          controller.enqueue(encoder.encode(encodeSseEvent(envelope)));
        } catch (error) {
          stopped = true;
          console.error("[agent transport] enqueue failed", error);
        }
      };

      const close = () => {
        if (stopped) return;
        stopped = true;
        try {
          controller.close();
        } catch {
          // Already closed by a client disconnect — nothing to do.
        }
      };

      const emit = (candidate: unknown) => {
        const parsed = serverEnvelopeSchema.safeParse(candidate);
        if (!parsed.success) {
          console.error("[agent transport] off-contract envelope", candidate);
          write({
            type: "error",
            code: ENVELOPE_ERROR_CODE,
            message: "The server produced an envelope outside the A2UI contract.",
          });
          return;
        }
        write(parsed.data);
      };

      let assistantText = "";

      try {
        for await (const part of pipe.result.stream) {
          if (stopped) break;
          switch (part.type) {
            case "text-delta":
              assistantText += part.text;
              break;

            case "tool-result": {
              if (part.preliminary) break;
              const output = asToolOutput(part.output);
              if (!output) break;

              if (output.ok) {
                emit({
                  type: "receipt",
                  toolInvocationId: output.toolInvocationId,
                  toolName: output.toolName,
                  status: "done",
                  outcome: output.outcome,
                  ...(output.href ? { href: output.href } : {}),
                });
                break;
              }

              if (output.status === "needs_confirmation") {
                const { surfaceId, component } = await persistConfirmSurface(
                  pipe.conversationId,
                  output,
                );
                emit({
                  type: "surface",
                  surfaceId,
                  components: [component],
                  dataModel: {
                    confirmationKey: output.confirmationKey,
                    toolName: output.confirm.toolName,
                  },
                });
                break;
              }

              // A tool body threw: the audit row exists but carries no id on
              // this result, so it surfaces as an error, never a fake receipt.
              emit({
                type: "error",
                code: output.code,
                message: output.message,
              });
              break;
            }

            case "tool-error":
              emit({
                type: "error",
                code: TOOL_ERROR_CODE,
                message: `${part.toolName}: ${errorMessage(part.error)}`,
              });
              break;

            case "error":
              emit({
                type: "error",
                code: STREAM_ERROR_CODE,
                message: errorMessage(part.error),
              });
              break;

            case "abort":
              emit({
                type: "error",
                code: ABORT_ERROR_CODE,
                message: part.reason ?? "The agent run was aborted.",
              });
              break;

            default:
              break;
          }
        }
      } catch (error) {
        console.error("[agent transport] stream failed", error);
        emit({
          type: "error",
          code: STREAM_ERROR_CODE,
          message: errorMessage(error),
        });
        close();
        return;
      }

      // An abandoned turn never settles the transcript promise (the pipe's
      // callbacks fire on consumption), so don't wait on it.
      if (!stopped) {
        const messageId = await pipe.assistantMessageId;
        if (messageId && assistantText) {
          emit({
            type: "message",
            messageId,
            role: "assistant",
            content: assistantText,
          });
        }
      }

      close();
    },
  });
}

// ---------------------------------------------------------------------------
// Error responses (both endpoints; mirrors the upload contract's error shape)
// ---------------------------------------------------------------------------

export interface AgentErrorBody {
  error: { code: string; message: string };
}

/** A non-2xx transport response — JSON, never a partial SSE stream. */
export function agentErrorResponse(
  status: number,
  code: string,
  message: string,
): Response {
  const body: AgentErrorBody = { error: { code, message } };
  return Response.json(body, { status });
}

/** Parses a JSON body, returning null on absent/malformed input. */
export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/** Flattens a ZodError into one line for the `invalid_request` message. */
export function formatIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

// ---------------------------------------------------------------------------
// Turn entry point (both endpoints)
// ---------------------------------------------------------------------------

export interface StreamAgentTurnInput {
  scope: AgentCallerScope;
  messages: readonly z.infer<typeof turnMessageSchema>[];
  confirmations?: readonly string[];
  /** Clock injection for the surfaces' time gates — tests pass a fixed date. */
  now?: Date;
}

/**
 * Runs one turn for an already-resolved caller and returns the SSE response.
 * The scope comes from {@link import("./caller").resolveAgentCaller}, so the
 * surface's toolset is picked server-side and cannot be widened by the client.
 */
export async function streamAgentTurn(
  input: StreamAgentTurnInput,
): Promise<Response> {
  const messages = toModelMessages(input.messages);
  const confirmations = input.confirmations;
  const now = input.now;

  const pipe = await runAgentPipe(
    input.scope.surface === "owner"
      ? {
          surface: "owner",
          ownerRef: input.scope.ownerRef,
          messages,
          confirmations,
          now,
        }
      : input.scope.surface === "guest"
        ? {
            surface: "guest",
            bookingId: input.scope.bookingId,
            messages,
            confirmations,
            now,
          }
        : {
            surface: "contractor",
            contactId: input.scope.contactId,
            messages,
            confirmations,
            now,
          },
  );

  return new Response(agentEnvelopeStream(pipe), {
    status: 200,
    headers: SSE_RESPONSE_HEADERS,
  });
}

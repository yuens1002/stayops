/**
 * Agent pipe (Track B / D8) — the one `streamText` entry point all three
 * surfaces share (owner/guest/contractor).
 *
 * Responsibilities:
 *  - Resolve the model from a `"provider/model"` string via the AI Gateway
 *    (the AI SDK global provider defaults to the gateway — no provider package
 *    is installed). The id comes from `AGENT_MODEL_ID` with a sensible default.
 *  - Scope the toolset per surface, SERVER-SIDE: the caller's surface picks the
 *    factory (ownerTools/guestTools/contractorTools); the model can never see
 *    another surface's tools.
 *  - Persist the transcript as a `kind=agent_chat` conversation (the incoming
 *    user turn before streaming; the assistant reply on completion). NO session
 *    features — context is the caller-supplied message list (B4a deferred).
 *
 * Every executed tool writes its own `tool_invocations` audit row inside the
 * tool body (see `tools/shared.ts`); the pipe does not audit — it orchestrates.
 */
import {
  isStepCount,
  streamText,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
} from "ai";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  conversations,
  messages,
  type conversationSubjectTypeEnum,
} from "@/lib/db/schema";

import { contractorTools } from "./tools/contractor";
import { guestTools } from "./tools/guest";
import { ownerTools } from "./tools/owner";

// ---------------------------------------------------------------------------
// Model resolution — AI Gateway "provider/model" string
// ---------------------------------------------------------------------------

/** Default model id (Gateway routes it); override with `AGENT_MODEL_ID`. */
export const DEFAULT_AGENT_MODEL_ID = "anthropic/claude-sonnet-5";

/** The `"provider/model"` string streamText resolves through the AI Gateway. */
export function agentModelId(): string {
  return process.env.AGENT_MODEL_ID?.trim() || DEFAULT_AGENT_MODEL_ID;
}

/** Cap on agent loop steps (tool-call rounds) per request. */
export const DEFAULT_MAX_STEPS = 8;

// ---------------------------------------------------------------------------
// Per-surface system prompts
// ---------------------------------------------------------------------------

type SubjectType = (typeof conversationSubjectTypeEnum.enumValues)[number];

export type AgentSurface = "owner" | "guest" | "contractor";

const SYSTEM_PROMPTS: Record<AgentSurface, string> = {
  owner:
    "You are the StayOps owner assistant. You help the owner manage properties, " +
    "units, the synced calendar (manual bookings/leases/blocks), work orders, " +
    "contacts, reporting, guest links, and messages. " +
    "Money and destructive actions — approving a work order, requesting changes, " +
    "and cancelling a manual booking — require an explicit confirm step: when a " +
    "tool returns needs_confirmation, present the confirmation card and only " +
    "proceed after the owner confirms.",
  guest:
    "You are the StayOps guest concierge. You help the guest with their own stay " +
    "only: booking details, space/access info (Wi-Fi and door code unlock 24 " +
    "hours before check-in — never reveal them earlier), reporting problems, " +
    "requesting a late checkout, and messaging the host.",
  contractor:
    "You are the StayOps contractor assistant. You help the contractor with their " +
    "assigned jobs: viewing checklists, accepting and starting jobs, completing " +
    "checklist steps with required evidence, submitting for review, logging " +
    "routine visits, and messaging the owner. A job cannot be submitted until " +
    "every required step is complete.",
};

// ---------------------------------------------------------------------------
// Pipe input (discriminated by surface so scoping fields are required)
// ---------------------------------------------------------------------------

interface CommonPipeInput {
  /** Conversation so far, including the new user turn (last message). */
  messages: ModelMessage[];
  /** Confirmation keys the client has granted this turn (gated tools). */
  confirmations?: readonly string[];
  /** Clock injection for time gates/expiry — tests pass a fixed date. */
  now?: Date;
  /** Model override — tests inject a mock; production uses the gateway string. */
  model?: LanguageModel;
  /** Max agent loop steps (default {@link DEFAULT_MAX_STEPS}). */
  maxSteps?: number;
}

export type RunAgentPipeInput =
  | ({ surface: "owner"; ownerRef: string } & CommonPipeInput)
  | ({ surface: "guest"; bookingId: string } & CommonPipeInput)
  | ({ surface: "contractor"; contactId: string } & CommonPipeInput);

/** The streamText result type (generics defaulted) — D9 consumes this. */
export type AgentStreamResult = ReturnType<typeof streamText>;

export interface RunAgentPipeResult {
  /** The streamText result — D9 turns this into the SSE envelope stream. */
  result: AgentStreamResult;
  /** The `kind=agent_chat` conversation the transcript persists to. */
  conversationId: string;
  /**
   * Resolves with the persisted assistant `messages.id` once the turn ends —
   * `null` when the turn produced no text or the stream errored/aborted.
   *
   * The frozen protocol's `message` envelope carries `messages.id`, so the
   * transport (D9) must wait for the row before it can emit the assistant
   * turn. Settles exactly once and never rejects; it only settles after the
   * stream is consumed (streamText callbacks fire on consumption).
   */
  assistantMessageId: Promise<string | null>;
}

// ---------------------------------------------------------------------------
// Transcript persistence (kind=agent_chat)
// ---------------------------------------------------------------------------

/** Finds (or creates on first turn) the agent_chat thread for a subject. */
async function getOrCreateAgentConversation(
  subjectType: SubjectType,
  subjectRef: string,
): Promise<string> {
  const existing = await db.query.conversations.findFirst({
    where: and(
      eq(conversations.kind, "agent_chat"),
      eq(conversations.subjectType, subjectType),
      eq(conversations.subjectRef, subjectRef),
    ),
  });
  if (existing) return existing.id;
  const [row] = await db
    .insert(conversations)
    .values({ subjectType, subjectRef, kind: "agent_chat" })
    .returning({ id: conversations.id });
  return row.id;
}

async function persistMessage(
  conversationId: string,
  role: "user" | "assistant",
  content: string,
): Promise<string> {
  const [row] = await db
    .insert(messages)
    .values({ conversationId, role, content })
    .returning({ id: messages.id });
  return row.id;
}

/** Text of the last user turn (string content or joined text parts). */
function lastUserText(modelMessages: ModelMessage[]): string | null {
  for (let i = modelMessages.length - 1; i >= 0; i -= 1) {
    const message = modelMessages[i];
    if (message.role !== "user") continue;
    if (typeof message.content === "string") return message.content || null;
    if (Array.isArray(message.content)) {
      const text = message.content
        .filter((part): part is { type: "text"; text: string } => part.type === "text")
        .map((part) => part.text)
        .join("");
      return text || null;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Surface wiring
// ---------------------------------------------------------------------------

interface SurfaceWiring {
  subjectType: SubjectType;
  subjectRef: string;
  tools: ToolSet;
}

function wireSurface(
  input: RunAgentPipeInput,
  now: Date,
  confirmations: readonly string[],
): SurfaceWiring {
  switch (input.surface) {
    case "owner":
      return {
        subjectType: "owner",
        subjectRef: input.ownerRef,
        tools: ownerTools({
          actor: "owner_via_agent",
          now,
          confirmations,
          ownerRef: input.ownerRef,
        }),
      };
    case "guest":
      return {
        subjectType: "guest",
        subjectRef: input.bookingId,
        tools: guestTools({
          actor: "guest",
          now,
          confirmations,
          bookingId: input.bookingId,
        }),
      };
    case "contractor":
      return {
        subjectType: "contractor",
        subjectRef: input.contactId,
        tools: contractorTools({
          actor: "contractor",
          now,
          confirmations,
          contactId: input.contactId,
        }),
      };
  }
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Runs one agent turn for a surface: persists the incoming user message,
 * streams the model with the surface's scoped toolset, and persists the
 * assistant reply on completion. Returns the streamText result for the
 * transport (D9) plus the transcript conversation id.
 */
export async function runAgentPipe(
  input: RunAgentPipeInput,
): Promise<RunAgentPipeResult> {
  const now = input.now ?? new Date();
  const confirmations = input.confirmations ?? [];
  const { subjectType, subjectRef, tools } = wireSurface(
    input,
    now,
    confirmations,
  );

  const conversationId = await getOrCreateAgentConversation(
    subjectType,
    subjectRef,
  );

  const userText = lastUserText(input.messages);
  if (userText) {
    await persistMessage(conversationId, "user", userText);
  }

  // Settled from the streamText callbacks below; `null` on any path that
  // produces no assistant row so the transport never waits forever.
  let settleAssistantMessageId: (id: string | null) => void = () => {};
  const assistantMessageId = new Promise<string | null>((resolve) => {
    settleAssistantMessageId = resolve;
  });

  const result = streamText({
    model: input.model ?? agentModelId(),
    instructions: SYSTEM_PROMPTS[input.surface],
    messages: input.messages,
    tools,
    stopWhen: isStepCount(input.maxSteps ?? DEFAULT_MAX_STEPS),
    onError({ error }) {
      // streamText suppresses errors to protect the server — log them.
      console.error("[agent pipe] stream error", error);
      settleAssistantMessageId(null);
    },
    onAbort() {
      settleAssistantMessageId(null);
    },
    onEnd({ text }) {
      if (!text) {
        settleAssistantMessageId(null);
        return;
      }
      void persistMessage(conversationId, "assistant", text).then(
        settleAssistantMessageId,
        (error: unknown) => {
          console.error("[agent pipe] assistant persist failed", error);
          settleAssistantMessageId(null);
        },
      );
    },
  });

  return { result, conversationId, assistantMessageId };
}

/**
 * M1 / D5 — cold-start rehydration resolver (`lib/agent/rehydrate.ts`).
 *
 * The M1 golden-path claim: "state rehydrates from Postgres". On sheet reload the
 * owner surface must restore its persisted `agent_chat` transcript AND any
 * pending confirm card, seeded into the transport before the first live turn.
 *
 * Proven THROUGH THE REAL WRITE PATH, not hand-inserted rows: `runAgentPipe`
 * over the owner surface with a mock model that calls a gated tool (no confirm)
 * persists — exactly as production does — a user turn, an assistant turn, and a
 * pending `ConfirmCard` surface (the same recipe as tests/agent-pipe.test.ts
 * test 2). The resolver must then return all three as transport-ready envelopes.
 *
 * DB HYGIENE (same contract as tests/agent-pipe.test.ts): loads `.env.local` via
 * `@next/env` in development mode, self-skips when DATABASE_URL is absent, and
 * every row a test creates is removed by the conversation cascade in cleanup —
 * the gated tool never executes, so there is no tool_invocations row to reap.
 */
import { loadEnvConfig } from "@next/env";
import { convertArrayToReadableStream } from "@ai-sdk/provider-utils/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV4 } from "ai/test";
import { beforeAll, describe, expect, it } from "vitest";

// Load env the way the app/seed do (development), then restore NODE_ENV — this
// suite must hit the same dev Neon branch. (Mirrors tests/agent-pipe.test.ts.)
{
  const env = process.env as Record<string, string | undefined>;
  const previousNodeEnv = env.NODE_ENV;
  env.NODE_ENV = "development";
  loadEnvConfig(process.cwd());
  if (previousNodeEnv === undefined) {
    delete env.NODE_ENV;
  } else {
    env.NODE_ENV = previousNodeEnv;
  }
}

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.warn(
    "[tests/agent-rehydrate.test.ts] DATABASE_URL is not set (expected in " +
      ".env.local) — skipping cold-start rehydration tests (D5). Point " +
      "DATABASE_URL at the seeded dev Neon branch and re-run `npm test`.",
  );
}

const describeDb = databaseUrl ? describe : describe.skip;

// Neon HTTP round-trips per query; give DB tests headroom over the default 5s.
const DB_TEST_TIMEOUT_MS = 30_000;

// A UUID that no seeded row uses — safe for a gated-tool arg that never executes.
const UNUSED_UUID = "00000000-0000-4000-8000-000000000abc";

// ---------------------------------------------------------------------------
// Deterministic mock provider (AI SDK v6/v7 LanguageModelV4 spec) — the minimal
// "call one tool, then say `finalText`" model, same shape as agent-pipe.test.ts.
// ---------------------------------------------------------------------------

const MOCK_USAGE = {
  inputTokens: {
    total: 1,
    noCache: undefined,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
} as const;

function streamResult(parts: LanguageModelV4StreamPart[]) {
  return { stream: convertArrayToReadableStream(parts) };
}

function mockToolCallModel(
  toolName: string,
  input: unknown,
  finalText: string,
): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doStream: [
      streamResult([
        { type: "stream-start", warnings: [] },
        {
          type: "tool-call",
          toolCallId: `call_${toolName}`,
          toolName,
          input: JSON.stringify(input),
        },
        {
          type: "finish",
          finishReason: { unified: "tool-calls", raw: undefined },
          usage: MOCK_USAGE,
        },
      ]),
      streamResult([
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: finalText },
        { type: "text-end", id: "t1" },
        {
          type: "finish",
          finishReason: { unified: "stop", raw: undefined },
          usage: MOCK_USAGE,
        },
      ]),
    ],
  });
}

// ---------------------------------------------------------------------------
// Lazy-loaded deps (constructed only once env is in place — the db driver is
// built at import time, so every db-touching module loads dynamically).
// ---------------------------------------------------------------------------

type Deps = Awaited<ReturnType<typeof loadDeps>>;

async function loadDeps() {
  const [dbMod, schema, drizzle, pipe, transport, rehydrate] = await Promise.all([
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("drizzle-orm"),
    import("@/lib/agent/pipe"),
    import("@/lib/agent/transport"),
    import("@/lib/agent/rehydrate"),
  ]);
  return {
    db: dbMod.db,
    schema,
    eq: drizzle.eq,
    runAgentPipe: pipe.runAgentPipe,
    agentEnvelopeStream: transport.agentEnvelopeStream,
    loadOwnerAgentRehydration: rehydrate.loadOwnerAgentRehydration,
  };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describeDb("cold-start rehydration (D5)", () => {
  let deps: Deps;

  beforeAll(async () => {
    deps = await loadDeps();
  });

  it(
    "rehydrates the persisted transcript + pending confirm surface for an owner",
    { timeout: DB_TEST_TIMEOUT_MS },
    async () => {
      const { db, schema, eq, runAgentPipe, agentEnvelopeStream, loadOwnerAgentRehydration } =
        deps;
      const ownerRef = `test-d5-rehydrate-${crypto.randomUUID()}`;
      const userText = "Cancel that booking.";
      const assistantText = "Here is the confirmation.";

      try {
        // Real write path: a gated tool with no confirm persists a user turn, an
        // assistant turn, and a pending ConfirmCard surface.
        const pipe = await runAgentPipe({
          surface: "owner",
          ownerRef,
          messages: [{ role: "user", content: userText }],
          model: mockToolCallModel(
            "cancel_manual_booking",
            { bookingId: UNUSED_UUID },
            assistantText,
          ),
        });
        // Consume the stream so the confirm surface + assistant row persist.
        await new Response(agentEnvelopeStream(pipe)).text();

        // The cold-start read.
        const rehydration = await loadOwnerAgentRehydration(ownerRef);

        expect(
          rehydration.conversationId,
          "rehydration must resolve the same agent_chat conversation the pipe wrote to",
        ).toBe(pipe.conversationId);

        const messageEnvelopes = rehydration.envelopes.filter(
          (e) => e.type === "message",
        );
        const surfaceEnvelopes = rehydration.envelopes.filter(
          (e) => e.type === "surface",
        );

        // The transcript: the user turn AND the assistant turn came back.
        const user = messageEnvelopes.find(
          (e) => e.type === "message" && e.role === "user",
        );
        const assistant = messageEnvelopes.find(
          (e) => e.type === "message" && e.role === "assistant",
        );
        expect(user, "rehydration must include the persisted user turn").toBeDefined();
        expect(
          assistant,
          "rehydration must include the persisted assistant turn",
        ).toBeDefined();
        if (user?.type !== "message" || assistant?.type !== "message") {
          throw new Error("unreachable");
        }
        expect(user.content).toBe(userText);
        expect(assistant.content).toBe(assistantText);
        // Every message envelope carries its persisted messages.id (contract).
        expect(user.messageId).toMatch(/[0-9a-f-]{36}/);

        // Chronological wire order: the user asked before the agent answered.
        const userIndex = rehydration.envelopes.indexOf(user);
        const assistantIndex = rehydration.envelopes.indexOf(assistant);
        expect(
          userIndex,
          "the seeded transcript must be chronological (user before assistant)",
        ).toBeLessThan(assistantIndex);

        // The pending confirm gate: exactly one ConfirmCard surface, naming the
        // tool it gates and carrying the confirmation key the client echoes back.
        expect(
          surfaceEnvelopes.length,
          "rehydration must restore the one pending confirm surface",
        ).toBe(1);
        const surface = surfaceEnvelopes[0];
        if (surface.type !== "surface") throw new Error("unreachable");
        expect(surface.components[0]?.type).toBe("ConfirmCard");
        expect(
          surface.dataModel.toolName,
          "the rehydrated confirm surface must name the tool it gates",
        ).toBe("cancel_manual_booking");
        expect(
          surface.dataModel.confirmationKey,
          "the rehydrated confirm surface must carry its confirmation key",
        ).toEqual(expect.any(String));

        // The surfaceId is the real a2ui_surfaces row id (tap-able as a ClientAction).
        const [surfaceRow] = await db
          .select({ id: schema.a2uiSurfaces.id })
          .from(schema.a2uiSurfaces)
          .where(eq(schema.a2uiSurfaces.conversationId, pipe.conversationId));
        expect(
          surface.surfaceId,
          "the rehydrated surfaceId must be the persisted a2ui_surfaces row id",
        ).toBe(surfaceRow.id);
      } finally {
        // Deleting the conversation cascades its messages + a2ui_surfaces; the
        // gated tool never executed, so there is no tool_invocations row.
        await db
          .delete(deps.schema.conversations)
          .where(deps.eq(deps.schema.conversations.subjectRef, ownerRef));
      }
    },
  );

  it(
    "returns an empty rehydration for an owner with no history (find-only, no row minted)",
    { timeout: DB_TEST_TIMEOUT_MS },
    async () => {
      const { db, schema, eq, loadOwnerAgentRehydration } = deps;
      const ownerRef = `test-d5-cold-${crypto.randomUUID()}`;

      const rehydration = await loadOwnerAgentRehydration(ownerRef);

      expect(
        rehydration.conversationId,
        "a cold owner has no agent conversation",
      ).toBeNull();
      expect(
        rehydration.envelopes,
        "a cold owner rehydrates to an empty feed",
      ).toEqual([]);

      // Find-only: the read must NOT have minted an empty conversation row.
      const rows = await db
        .select({ id: schema.conversations.id })
        .from(schema.conversations)
        .where(eq(schema.conversations.subjectRef, ownerRef));
      expect(
        rows.length,
        "rehydration must never create a conversation on sheet open",
      ).toBe(0);
    },
  );
});

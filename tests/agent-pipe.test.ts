/**
 * Track B / D12 — deterministic agent-pipe tests (AC-FN-9, AC-TST-3).
 *
 * The invariants named in docs/features/track-b/acs.md AC-FN-9 ("Per-surface
 * toolsets + audit"), driven with the AI SDK mock provider (no AI Gateway key,
 * fully deterministic):
 *
 *  1. RECEIPT CHAIN — an executed tool produces a `receipt` envelope on the
 *     transport, backed by a real `tool_invocations` row (actor + entity refs).
 *  2. CONFIRM GATING (surface) — a gated owner tool with no prior confirm emits
 *     a `surface` (ConfirmCard) envelope and writes NO `tool_invocations` row:
 *     the action never executed.
 *  3. SURFACE SCOPING — each surface exposes ONLY its plan-listed tools; the
 *     guest toolset contains none of the owner-only management tools.
 *  4. GUEST ACCESS GATE — `get_space_info` refuses (locks credentials) more
 *     than 24h before check-in and unlocks within the window.
 *  5. CONTRACTOR REQUIREMENT GATE — `complete_step` refuses a required-photo
 *     step with no photo (same server-side gate as the UI) and accepts it once
 *     the evidence is present.
 *
 * DB HYGIENE (same contract as tests/seed.test.ts): loads `.env.local` via
 * `@next/env` in development mode, self-skips when DATABASE_URL is absent, and
 * every row a test creates is deleted in its own cleanup — the seeded world is
 * intact when the suite ends. Every module that transitively imports
 * `@/lib/db` (which constructs the Neon driver at import time) is loaded
 * dynamically, AFTER env is in place — the established lazy-import pattern.
 */
import { loadEnvConfig } from "@next/env";
import { convertArrayToReadableStream } from "@ai-sdk/provider-utils/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// vitest sets NODE_ENV=test, and @next/env skips `.env.local` in test mode —
// but this suite must hit the same dev Neon branch the app uses, so load env
// the way the app/seed do (development), then restore NODE_ENV.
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
    "[tests/agent-pipe.test.ts] DATABASE_URL is not set (expected in " +
      ".env.local) — skipping agent-pipe tests (AC-FN-9 / AC-TST-3). Point " +
      "DATABASE_URL at the seeded dev Neon branch and re-run `npm test`.",
  );
}

const describeDb = databaseUrl ? describe : describe.skip;

// Neon HTTP round-trips per query; give DB tests headroom over the default 5s.
const DB_TEST_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------
// Deterministic mock provider (AI SDK v6/v7 LanguageModelV4 spec)
// ---------------------------------------------------------------------------

/** Minimal-but-valid V4 usage — every token field may be undefined. */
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

/**
 * A mock model that, on its first turn, calls exactly one tool with `input`,
 * then on the follow-up turn returns `finalText`. This is all the pipe needs to
 * exercise the tool → receipt/surface → transcript path deterministically.
 */
function mockToolCallModel(
  toolName: string,
  input: unknown,
  finalText = "Done.",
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
// SSE decode (the transport's wire format — `event:`/`data:` pairs)
// ---------------------------------------------------------------------------

interface SseEvent {
  event: string;
  data: unknown;
}

function parseSse(raw: string): SseEvent[] {
  return raw
    .split("\n\n")
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      const eventLine = block.split("\n").find((l) => l.startsWith("event:"));
      const dataLine = block.split("\n").find((l) => l.startsWith("data:"));
      return {
        event: eventLine ? eventLine.slice("event:".length).trim() : "",
        data: dataLine ? JSON.parse(dataLine.slice("data:".length).trim()) : null,
      };
    });
}

// ---------------------------------------------------------------------------
// Lazy-loaded deps (constructed only once env is in place)
// ---------------------------------------------------------------------------

type Deps = Awaited<ReturnType<typeof loadDeps>>;

async function loadDeps() {
  const [
    dbMod,
    schema,
    drizzle,
    pipe,
    transport,
    ownerTools,
    guestTools,
    contractorTools,
    propertyService,
    bookingService,
    contactService,
    workOrderService,
  ] = await Promise.all([
    import("@/lib/db"),
    import("@/lib/db/schema"),
    import("drizzle-orm"),
    import("@/lib/agent/pipe"),
    import("@/lib/agent/transport"),
    import("@/lib/agent/tools/owner"),
    import("@/lib/agent/tools/guest"),
    import("@/lib/agent/tools/contractor"),
    import("@/lib/services/propertyService"),
    import("@/lib/services/bookingService"),
    import("@/lib/services/contactService"),
    import("@/lib/services/workOrderService"),
  ]);
  return {
    db: dbMod.db,
    schema,
    eq: drizzle.eq,
    sql: drizzle.sql,
    runAgentPipe: pipe.runAgentPipe,
    agentEnvelopeStream: transport.agentEnvelopeStream,
    ownerTools: ownerTools.ownerTools,
    guestTools: guestTools.guestTools,
    contractorTools: contractorTools.contractorTools,
    propertyService,
    bookingService,
    contactService,
    workOrderService,
  };
}

/** Invoke a tool body directly (bypassing the model) and get its ToolOutput. */
interface ExecutableTool {
  execute: (input: unknown, options: unknown) => Promise<unknown>;
}

async function callTool(
  toolset: Record<string, unknown>,
  name: string,
  input: unknown,
): Promise<import("@/lib/agent/tools/shared").ToolOutput> {
  const tool = toolset[name] as ExecutableTool;
  const output = await tool.execute(input, {
    toolCallId: `test_${name}`,
    messages: [],
  });
  return output as import("@/lib/agent/tools/shared").ToolOutput;
}

// A UUID that no seeded row uses — safe for a gated-tool arg that never executes.
const UNUSED_UUID = "00000000-0000-4000-8000-000000000abc";

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describeDb("agent pipe (D12, AC-FN-9 / AC-TST-3)", () => {
  let deps: Deps;

  beforeAll(async () => {
    deps = await loadDeps();
  });

  // -------------------------------------------------------------------------
  // 1. Receipt chain: executed tool → receipt envelope → tool_invocations row
  // -------------------------------------------------------------------------
  it(
    "executed tool → receipt envelope → tool_invocations row (actor + entity refs)",
    { timeout: DB_TEST_TIMEOUT_MS },
    async () => {
      const { db, schema, eq, runAgentPipe, agentEnvelopeStream } = deps;
      const ownerRef = `test-b12-receipt-${crypto.randomUUID()}`;
      const propertyName = `B12 Receipt ${crypto.randomUUID()}`;
      let toolInvocationId: string | null = null;
      let propertyId: string | null = null;

      try {
        const pipe = await runAgentPipe({
          surface: "owner",
          ownerRef,
          messages: [{ role: "user", content: "Create a property." }],
          model: mockToolCallModel("create_property", {
            name: propertyName,
            address: "1 Test Way",
          }),
        });

        const sse = await new Response(agentEnvelopeStream(pipe)).text();
        const events = parseSse(sse);

        const receipt = events.find((e) => e.event === "a2ui.receipt");
        expect(
          receipt,
          "the transport must emit an a2ui.receipt envelope for the executed create_property tool",
        ).toBeDefined();

        const data = receipt!.data as {
          type: string;
          toolInvocationId: string;
          toolName: string;
          status: string;
          outcome: string;
        };
        expect(data.type, "receipt envelope type").toBe("receipt");
        expect(data.toolName, "receipt must name the executed tool").toBe(
          "create_property",
        );
        expect(data.status, "an executed tool's receipt status is 'done'").toBe(
          "done",
        );
        expect(
          data.toolInvocationId,
          "receipt must reference a tool_invocations row id",
        ).toMatch(/[0-9a-f-]{36}/);
        toolInvocationId = data.toolInvocationId;

        // The audit row backing the receipt: actor + entity refs (AC-FN-9).
        const [row] = await db
          .select()
          .from(schema.toolInvocations)
          .where(eq(schema.toolInvocations.id, toolInvocationId));
        expect(
          row,
          "the receipt's toolInvocationId must resolve to a real tool_invocations row",
        ).toBeDefined();
        expect(
          row.actor,
          "the owner agent writes its audit rows as actor 'owner_via_agent'",
        ).toBe("owner_via_agent");
        expect(row.toolName, "audit row tool name").toBe("create_property");
        const entityRefs = row.entityRefs as { propertyId?: string } | null;
        expect(
          entityRefs?.propertyId,
          "the audit row must record the entity the tool touched (propertyId)",
        ).toMatch(/[0-9a-f-]{36}/);
        propertyId = entityRefs!.propertyId!;

        // The receipt is a faithful view of a real side effect.
        const [property] = await db
          .select()
          .from(schema.properties)
          .where(eq(schema.properties.id, propertyId));
        expect(
          property?.name,
          "the tool actually created the property the receipt points to",
        ).toBe(propertyName);

        // Transcript persisted the assistant turn as a message envelope.
        const message = events.find((e) => e.event === "a2ui.message");
        expect(
          message,
          "the pipe must persist + emit the assistant turn as an a2ui.message envelope",
        ).toBeDefined();
      } finally {
        if (propertyId) {
          await db
            .delete(deps.schema.properties)
            .where(deps.eq(deps.schema.properties.id, propertyId));
        }
        if (toolInvocationId) {
          await db
            .delete(deps.schema.toolInvocations)
            .where(deps.eq(deps.schema.toolInvocations.id, toolInvocationId));
        }
        await db
          .delete(deps.schema.conversations)
          .where(deps.eq(deps.schema.conversations.subjectRef, ownerRef));
      }
    },
  );

  // -------------------------------------------------------------------------
  // 2. Confirm gating at the transport: gated tool → surface (ConfirmCard),
  //    NO tool_invocations row (the action never executed).
  // -------------------------------------------------------------------------
  it(
    "unconfirmed gated tool → ConfirmCard surface envelope + NO audit row",
    { timeout: DB_TEST_TIMEOUT_MS },
    async () => {
      const { db, schema, eq, sql, runAgentPipe, agentEnvelopeStream } = deps;
      const ownerRef = `test-b12-gate-${crypto.randomUUID()}`;

      try {
        const pipe = await runAgentPipe({
          surface: "owner",
          ownerRef,
          messages: [{ role: "user", content: "Cancel that booking." }],
          // No confirmations supplied — the gate must short-circuit.
          model: mockToolCallModel("cancel_manual_booking", {
            bookingId: UNUSED_UUID,
          }),
        });

        const sse = await new Response(agentEnvelopeStream(pipe)).text();
        const events = parseSse(sse);

        const surface = events.find((e) => e.event === "a2ui.surface");
        expect(
          surface,
          "an unconfirmed gated tool must emit an a2ui.surface (ConfirmCard) envelope",
        ).toBeDefined();
        const data = surface!.data as {
          type: string;
          components: { type: string }[];
          dataModel: { toolName?: string; confirmationKey?: string };
        };
        expect(data.type).toBe("surface");
        expect(
          data.components[0]?.type,
          "the gated tool's surface must carry a ConfirmCard",
        ).toBe("ConfirmCard");
        expect(
          data.dataModel.toolName,
          "the confirm surface must name the tool it gates",
        ).toBe("cancel_manual_booking");
        expect(
          data.dataModel.confirmationKey,
          "the confirm surface must carry the key the client echoes back to authorize",
        ).toEqual(expect.any(String));

        // The invariant: a gated tool with no confirm writes NO audit row.
        const rows = await db
          .select({ id: schema.toolInvocations.id })
          .from(schema.toolInvocations)
          .where(
            sql`${schema.toolInvocations.args}->>'bookingId' = ${UNUSED_UUID}`,
          );
        expect(
          rows.length,
          "cancel_manual_booking must NOT execute (no tool_invocations row) before a confirm",
        ).toBe(0);
      } finally {
        // No property/booking/audit rows created — only the transcript +
        // confirm surface, both removed by the conversation cascade.
        await db
          .delete(schema.conversations)
          .where(eq(schema.conversations.subjectRef, ownerRef));
      }
    },
  );

  // -------------------------------------------------------------------------
  // 3. Surface scoping — each surface exposes ONLY its plan-listed tools.
  // -------------------------------------------------------------------------
  it("guest/contractor toolsets contain none of the owner-only tools", () => {
    const now = new Date();
    const ownerKeys = Object.keys(
      deps.ownerTools({
        actor: "owner_via_agent",
        now,
        confirmations: [],
        ownerRef: "owner-scope-probe",
      }),
    );
    const guestKeys = Object.keys(
      deps.guestTools({
        actor: "guest",
        now,
        confirmations: [],
        bookingId: UNUSED_UUID,
      }),
    );
    const contractorKeys = Object.keys(
      deps.contractorTools({
        actor: "contractor",
        now,
        confirmations: [],
        contactId: UNUSED_UUID,
      }),
    );

    // The guest surface is EXACTLY its plan-listed concierge tools.
    expect(
      [...guestKeys].sort(),
      "guest surface must expose exactly its plan-listed tools",
    ).toEqual(
      [
        "get_my_booking",
        "get_space_info",
        "message_host",
        "report_a_problem",
        "request_late_checkout",
      ].sort(),
    );

    // The contractor surface is EXACTLY its plan-listed checklist tools.
    expect(
      [...contractorKeys].sort(),
      "contractor surface must expose exactly its plan-listed tools",
    ).toEqual(
      [
        "accept_job",
        "complete_step",
        "get_checklist",
        "list_my_jobs",
        "log_visit",
        "message_owner",
        "start_job",
        "submit_for_review",
      ].sort(),
    );

    // The money/destructive owner tools must never leak to a token surface.
    const ownerOnlyDestructive = [
      "approve_work_order",
      "request_changes",
      "cancel_manual_booking",
      "create_manual_booking",
      "issue_guest_link",
    ];
    for (const name of ownerOnlyDestructive) {
      expect(
        ownerKeys,
        `owner surface must expose the management tool '${name}'`,
      ).toContain(name);
    }

    // The core scoping invariant: NO owner tool appears on the guest surface.
    const leaked = ownerKeys.filter((name) => guestKeys.includes(name));
    expect(
      leaked,
      `no owner tool may appear on the guest surface; leaked: ${leaked.join(", ")}`,
    ).toEqual([]);
    const leakedToContractor = ownerKeys.filter((name) =>
      contractorKeys.includes(name),
    );
    expect(
      leakedToContractor,
      `no owner tool may appear on the contractor surface; leaked: ${leakedToContractor.join(", ")}`,
    ).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // 4. Guest access gate — get_space_info locks credentials >24h out.
  // -------------------------------------------------------------------------
  it(
    "guest get_space_info refuses (locks credentials) more than 24h before check-in",
    { timeout: DB_TEST_TIMEOUT_MS },
    async () => {
      const { db, schema, eq, guestTools, propertyService, bookingService } =
        deps;

      const property = await propertyService.createProperty({
        name: `B12 Access ${crypto.randomUUID()}`,
        address: "2 Gate Ave",
      });
      const unit = await propertyService.createUnit({
        propertyId: property.id,
        label: "Unit A",
        unitType: "whole_property",
        rates: [{ rateType: "per_night", amountCents: 12_000 }],
        maxGuests: 4,
        wifiNetwork: "StayOps-Guest",
        wifiPassword: "s3cret-wifi",
        doorCode: "4821",
      });
      // Check-in a fixed 10 days out so both clocks are unambiguous.
      const checkIn = new Date("2026-09-01T15:00:00Z");
      const checkOut = new Date("2026-09-05T11:00:00Z");
      const booking = await bookingService.createManualBooking({
        kind: "booking",
        unitId: unit.id,
        checkIn,
        checkOut,
        guestName: "Test Guest",
      });

      const auditIds: string[] = [];
      try {
        // 48h before check-in — locked.
        const lockedNow = new Date(checkIn.getTime() - 48 * 3_600_000);
        const lockedOut = await callTool(
          guestTools({
            actor: "guest",
            now: lockedNow,
            confirmations: [],
            bookingId: booking.id,
          }),
          "get_space_info",
          {},
        );
        expect(lockedOut.ok, "get_space_info returns a receipt, not an error").toBe(
          true,
        );
        if (!lockedOut.ok) throw new Error("unreachable");
        auditIds.push(lockedOut.toolInvocationId);
        const lockedData = lockedOut.data as {
          locked: boolean;
          wifiPassword: string | null;
          doorCode: string | null;
        };
        expect(
          lockedData.locked,
          "access info must be LOCKED more than 24h before check-in",
        ).toBe(true);
        expect(
          lockedData.wifiPassword,
          "wifi password must be withheld (null) while locked",
        ).toBeNull();
        expect(
          lockedData.doorCode,
          "door code must be withheld (null) while locked",
        ).toBeNull();

        // 1h before check-in — unlocked.
        const openNow = new Date(checkIn.getTime() - 3_600_000);
        const openOut = await callTool(
          guestTools({
            actor: "guest",
            now: openNow,
            confirmations: [],
            bookingId: booking.id,
          }),
          "get_space_info",
          {},
        );
        expect(openOut.ok).toBe(true);
        if (!openOut.ok) throw new Error("unreachable");
        auditIds.push(openOut.toolInvocationId);
        const openData = openOut.data as {
          locked: boolean;
          wifiPassword: string | null;
          doorCode: string | null;
        };
        expect(
          openData.locked,
          "access info must UNLOCK within 24h of check-in",
        ).toBe(false);
        expect(
          openData.wifiPassword,
          "wifi password must be revealed once unlocked",
        ).toBe("s3cret-wifi");
        expect(openData.doorCode, "door code must be revealed once unlocked").toBe(
          "4821",
        );
      } finally {
        for (const id of auditIds) {
          await db
            .delete(schema.toolInvocations)
            .where(eq(schema.toolInvocations.id, id));
        }
        await db.delete(schema.bookings).where(eq(schema.bookings.id, booking.id));
        await db.delete(schema.units).where(eq(schema.units.id, unit.id));
        await db
          .delete(schema.properties)
          .where(eq(schema.properties.id, property.id));
      }
    },
  );

  // -------------------------------------------------------------------------
  // 5. Contractor requirement gate — complete_step enforces the UI gate.
  // -------------------------------------------------------------------------
  it(
    "contractor complete_step enforces the required-photo gate (rejects, then accepts with evidence)",
    { timeout: DB_TEST_TIMEOUT_MS },
    async () => {
      const {
        db,
        schema,
        eq,
        sql,
        contractorTools,
        propertyService,
        contactService,
        workOrderService,
      } = deps;

      const property = await propertyService.createProperty({
        name: `B12 Gate ${crypto.randomUUID()}`,
        address: "3 Checklist St",
      });
      const unit = await propertyService.createUnit({
        propertyId: property.id,
        label: "Unit G",
        unitType: "whole_property",
        rates: [{ rateType: "per_night", amountCents: 9_000 }],
        maxGuests: 2,
      });
      // A template with one prescribed step that REQUIRES a photo.
      const [template] = await db
        .insert(schema.workflowTemplates)
        .values({ name: `B12 Turnover ${crypto.randomUUID()}`, type: "cleaning" })
        .returning();
      const [step] = await db
        .insert(schema.workflowTemplateSteps)
        .values({
          templateId: template.id,
          order: 1,
          label: "Photograph the cleaned kitchen",
          requiresPhoto: true,
        })
        .returning();
      const contact = await contactService.createContact({
        name: `B12 Cleaner ${crypto.randomUUID()}`,
        type: "cleaner",
      });
      const wo = await workOrderService.createWorkOrder({
        unitId: unit.id,
        type: "cleaning",
        scope: "Turnover clean",
        workflowTemplateId: template.id,
      });
      await workOrderService.assignWorkOrder(wo.id, contact.id);
      await workOrderService.acceptWorkOrder(wo.id);
      await workOrderService.startWorkOrder(wo.id);

      const tools = contractorTools({
        actor: "contractor",
        now: new Date(),
        confirmations: [],
        contactId: contact.id,
      });

      try {
        // No photo on a requires_photo step → the gate rejects.
        const rejected = await callTool(tools, "complete_step", {
          workOrderId: wo.id,
          stepId: step.id,
          note: "kitchen done",
        });
        expect(
          rejected.ok,
          "complete_step must REFUSE a required-photo step with no photo",
        ).toBe(false);
        if (rejected.ok) throw new Error("unreachable");
        expect(rejected.status).toBe("error");
        if (rejected.status !== "error") throw new Error("unreachable");
        expect(
          rejected.code,
          "the refusal must be the server-side requirement-gate error",
        ).toBe("STEP_REQUIREMENTS_UNMET");

        // With the photo present → the same tool accepts.
        const accepted = await callTool(tools, "complete_step", {
          workOrderId: wo.id,
          stepId: step.id,
          photoUrls: ["https://blob.example/kitchen.jpg"],
        });
        expect(
          accepted.ok,
          "complete_step must ACCEPT once the required photo is supplied",
        ).toBe(true);
        if (!accepted.ok) throw new Error("unreachable");
        expect(accepted.toolName).toBe("complete_step");
      } finally {
        // Deleting the work order cascades its step completions; delete audit
        // rows keyed on the work order id (both the refusal and the success).
        await db
          .delete(schema.toolInvocations)
          .where(sql`${schema.toolInvocations.args}->>'workOrderId' = ${wo.id}`);
        await db.delete(schema.workOrders).where(eq(schema.workOrders.id, wo.id));
        await db
          .delete(schema.workflowTemplates)
          .where(eq(schema.workflowTemplates.id, template.id));
        await db
          .delete(schema.contacts)
          .where(eq(schema.contacts.id, contact.id));
        await db.delete(schema.units).where(eq(schema.units.id, unit.id));
        await db
          .delete(schema.properties)
          .where(eq(schema.properties.id, property.id));
      }
    },
  );

  afterAll(() => {
    // Nothing global to tear down — each test cleans the rows it created.
  });
});

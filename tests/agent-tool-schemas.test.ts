/**
 * M1 / D8 — every agent tool's `inputSchema` must be OBJECT-ROOTED.
 *
 * Named integration invariant (Anthropic tool contract, enforced by the AI
 * Gateway): a tool's `input_schema` must have root `type: "object"`. A Zod
 * `discriminatedUnion`/`union` at the tool boundary serializes to a root
 * `oneOf`/`anyOf` with NO `type`, which the gateway rejects with
 * `tools.N.custom.input_schema.type: Field required` — failing EVERY turn for
 * that surface before any tool runs. This regression surfaced live on the owner
 * surface (`create_manual_booking`) and would recur on guest/contractor (M2/M3)
 * the same way, so this sweep guards all three toolsets deterministically —
 * no model, no gateway key, no live turn.
 *
 * The check mirrors exactly what the SDK sends the gateway: `asSchema(tool
 * .inputSchema).jsonSchema` is the JSON Schema the request carries.
 *
 * DB hygiene: the toolset factories import the domain services, which
 * transitively construct the Neon driver at import (`lib/db`). Following the
 * established `tests/agent-pipe.test.ts` pattern, we load `.env.local` (dev)
 * first and self-skip with a clear message when DATABASE_URL is absent — the
 * test builds toolsets but issues NO query.
 */
import { loadEnvConfig } from "@next/env";
import { asSchema } from "@ai-sdk/provider-utils";
import { describe, expect, it } from "vitest";

// vitest sets NODE_ENV=test and @next/env skips `.env.local` in test mode; load
// it the way the app/seed do (development) so the lib/db import sees a URL, then
// restore NODE_ENV. (Same preamble as tests/agent-pipe.test.ts.)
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
    "[tests/agent-tool-schemas.test.ts] DATABASE_URL is not set (expected in " +
      ".env.local) — skipping the tool-schema sweep. The toolset factories " +
      "import lib/db at module load; point DATABASE_URL at the dev Neon branch " +
      "and re-run `npm test`.",
  );
}

const describeDb = databaseUrl ? describe : describe.skip;

/** Root JSON-Schema type the AI Gateway receives for a tool's inputSchema. */
function rootJsonSchemaType(inputSchema: unknown): {
  type: unknown;
  hasUnionRoot: boolean;
} {
  const jsonSchema = asSchema(inputSchema as never).jsonSchema as {
    type?: unknown;
    oneOf?: unknown;
    anyOf?: unknown;
  };
  return {
    type: jsonSchema.type,
    hasUnionRoot: Boolean(jsonSchema.oneOf ?? jsonSchema.anyOf),
  };
}

// Build the three toolsets ONCE at module load, only when a DB URL exists (the
// factories import lib/db at module load, and env is already in place from the
// preamble above). Module-scope top-level await keeps the `describe` callback
// SYNCHRONOUS — Vitest collects suites synchronously, so awaiting inside the
// callback before registering `it()` blocks would make registration fragile.
// When skipped (no URL), we build nothing and the suite iterates an empty map.
const toolsets = databaseUrl
  ? await (async () => {
      const [{ ownerTools }, { guestTools }, { contractorTools }] =
        await Promise.all([
          import("../lib/agent/tools/owner"),
          import("../lib/agent/tools/guest"),
          import("../lib/agent/tools/contractor"),
        ]);
      const now = new Date();
      return {
        owner: ownerTools({
          actor: "owner_via_agent",
          now,
          confirmations: [],
          ownerRef: "schema-test",
        }),
        guest: guestTools({
          actor: "guest",
          now,
          confirmations: [],
          bookingId: "schema-test",
        }),
        contractor: contractorTools({
          actor: "contractor",
          now,
          confirmations: [],
          contactId: "schema-test",
        }),
      } as const;
    })()
  : null;

describeDb("agent tool inputSchemas are object-rooted (Anthropic contract)", () => {
  for (const [surface, tools] of Object.entries(toolsets ?? {})) {
    for (const [toolName, toolDef] of Object.entries(tools)) {
      it(`${surface}.${toolName} serializes to root type "object"`, () => {
        const { type, hasUnionRoot } = rootJsonSchemaType(
          (toolDef as { inputSchema: unknown }).inputSchema,
        );
        expect(
          type,
          `${surface} tool '${toolName}' inputSchema must serialize to root ` +
            `type "object" — the AI Gateway rejects a union-rooted schema ` +
            `(oneOf/anyOf: ${hasUnionRoot}) with ` +
            `"tools.N.custom.input_schema.type: Field required", failing every ` +
            `${surface} turn. Flatten it to a z.object at the tool boundary.`,
        ).toBe("object");
      });
    }
  }
});

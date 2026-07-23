/**
 * Shared agent-tool infrastructure (Track B / D8).
 *
 * Every surface toolset (owner/guest/contractor) is built the same way: a
 * per-surface factory closes over a scoped {@link BaseToolContext} (the actor
 * identity + entity scoping + the confirmations already granted this turn) and
 * returns an AI SDK `ToolSet`. Tool bodies call the D1–D5 domain services —
 * never raw SQL — and every EXECUTED tool writes exactly one `tool_invocations`
 * audit row (AC-FN-9): actor + entity refs + redacted args + result.
 *
 * Two cross-cutting rules live here so the three toolsets stay DRY:
 *
 *  1. AUDIT: {@link runTool} wraps every tool body, writing the audit row after
 *     the body runs (success OR error) and shaping the result into a
 *     {@link ToolOutput} the transport (D9) maps onto `receipt`/`error`
 *     envelopes.
 *
 *  2. CONFIRM GATING (owner money/destructive tools — approve, request-changes,
 *     cancel-manual-booking): a gated tool NEVER touches its service without a
 *     preceding confirm action. Unconfirmed, it short-circuits to a
 *     `needs_confirmation` result carrying a `ConfirmCard` and the
 *     confirmation key the client echoes back — no service call, no audit row.
 *     Confirmed (the key is present in `ctx.confirmations`), it executes once.
 */
import { db } from "@/lib/db";
import { toolActorEnum, toolInvocations } from "@/lib/db/schema";
import type { ConfirmCardProps } from "@/lib/a2ui/catalog";
import type { JsonObject, JsonValue } from "@/lib/a2ui/protocol";

// ---------------------------------------------------------------------------
// Actor + context
// ---------------------------------------------------------------------------

export type ToolActor = (typeof toolActorEnum.enumValues)[number];

/** Scoped identity every tool factory closes over. */
export interface BaseToolContext {
  /** Audit actor written on every `tool_invocations` row. */
  actor: ToolActor;
  /** Clock injection point (time gates, expiry) — tests pass a fixed date. */
  now: Date;
  /**
   * Confirmation keys the client has already granted this turn. A gated tool
   * executes only when its computed key is present here (see module doc).
   */
  confirmations: readonly string[];
}

// ---------------------------------------------------------------------------
// Tool output shapes (transport maps these onto protocol envelopes in D9)
// ---------------------------------------------------------------------------

/** A tool that ran its effect: the audit row id backs a `receipt` envelope. */
export interface ToolReceiptData {
  ok: true;
  /** `tool_invocations.id` — the receipt envelope references this row. */
  toolInvocationId: string;
  toolName: string;
  /** One-line outcome for the receipt, e.g. "WO #483 approved". */
  outcome: string;
  /** Deep-link to the affected entity ("View"). */
  href?: string;
  /** Entities the tool touched (also persisted on the audit row). */
  entityRefs?: JsonObject;
  /** Extra payload for the model to reason over (never sensitive). */
  data?: JsonValue;
}

/** A gated tool refused execution pending a confirm action. */
export interface ToolConfirmationData {
  ok: false;
  status: "needs_confirmation";
  /** The key the client echoes in `ctx.confirmations` to authorize execution. */
  confirmationKey: string;
  /** Card the renderer shows; its confirm tap re-runs the tool with the key. */
  confirm: ConfirmCardProps;
}

/** A tool body threw (validation / rule violation / not found). */
export interface ToolErrorData {
  ok: false;
  status: "error";
  code: string;
  message: string;
}

export type ToolOutput = ToolReceiptData | ToolConfirmationData | ToolErrorData;

// ---------------------------------------------------------------------------
// Argument redaction (never persist secrets to the audit log)
// ---------------------------------------------------------------------------

/** Keys whose values are secrets — redacted before the audit write. */
const SENSITIVE_KEYS = new Set([
  "token",
  "tokenHash",
  "password",
  "wifiPassword",
  "doorCode",
  "secret",
  "refreshToken",
  "apiKey",
]);

const REDACTED = "[redacted]" as const;

/** Deep-copies `value`, replacing sensitive leaf values with a sentinel. */
export function redactArgs(value: unknown): JsonValue {
  if (Array.isArray(value)) {
    return value.map((item) => redactArgs(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, JsonValue> = {};
    for (const [key, val] of Object.entries(value)) {
      out[key] = SENSITIVE_KEYS.has(key) ? REDACTED : redactArgs(val);
    }
    return out;
  }
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  // Dates and other non-JSON leaves — stringify so the audit row stays JSON.
  return String(value);
}

// ---------------------------------------------------------------------------
// Audit write
// ---------------------------------------------------------------------------

/**
 * Writes one `tool_invocations` row and returns its id. Args are redacted;
 * `entityRefs` records which domain rows the tool touched (actor + entity
 * refs, AC-FN-9). The permanent audit log is independent of chat — receipts
 * and the owner activity feed are views into it (owner spec §3.3).
 */
export async function recordToolInvocation(input: {
  actor: ToolActor;
  toolName: string;
  args: unknown;
  result: JsonValue;
  entityRefs?: JsonObject | null;
}): Promise<string> {
  const [row] = await db
    .insert(toolInvocations)
    .values({
      actor: input.actor,
      toolName: input.toolName,
      args: redactArgs(input.args),
      result: input.result,
      entityRefs: input.entityRefs ?? null,
    })
    .returning({ id: toolInvocations.id });
  return row.id;
}

// ---------------------------------------------------------------------------
// Confirmation keys (deterministic so the client can echo them back)
// ---------------------------------------------------------------------------

/** Canonical JSON with sorted keys — a stable confirmation-key ingredient. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Stable key identifying a specific gated call (tool name + its args). */
export function confirmationKey(toolName: string, args: unknown): string {
  return `${toolName}:${stableStringify(args)}`;
}

// ---------------------------------------------------------------------------
// Error normalization
// ---------------------------------------------------------------------------

interface NormalizedError {
  code: string;
  message: string;
}

/**
 * Maps a thrown service error to a stable `{ code, message }`. Recognizes the
 * Zod boundary errors and the services' typed errors (their `.code` /
 * `.name`), falling back to a generic tool-error code.
 */
export function normalizeToolError(err: unknown): NormalizedError {
  if (err && typeof err === "object") {
    // ZodError — validation at a service boundary.
    if ("issues" in err && Array.isArray((err as { issues: unknown }).issues)) {
      const issues = (err as { issues: { path: unknown[]; message: string }[] })
        .issues;
      const message = issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ");
      return { code: "VALIDATION", message: message || "invalid input" };
    }
    // WorkOrderServiceError carries a domain `code`.
    if (
      "code" in err &&
      typeof (err as { code: unknown }).code === "string" &&
      "message" in err
    ) {
      return {
        code: (err as { code: string }).code,
        message: String((err as { message: unknown }).message),
      };
    }
    if (err instanceof Error) {
      return { code: err.name || "TOOL_ERROR", message: err.message };
    }
  }
  return { code: "TOOL_ERROR", message: String(err) };
}

// ---------------------------------------------------------------------------
// runTool — the audit + gating wrapper every tool body flows through
// ---------------------------------------------------------------------------

/** What a tool body returns on success; runTool turns it into a receipt. */
export interface ToolBodyResult {
  outcome: string;
  href?: string;
  entityRefs?: JsonObject;
  /** Extra non-sensitive payload the model may reason over. */
  data?: JsonValue;
}

export interface RunToolConfig {
  ctx: BaseToolContext;
  toolName: string;
  /** Parsed args — the audit args and the confirmation-key ingredient. */
  args: unknown;
  /**
   * Present ⇒ the tool is gated. Returns the `ConfirmCard` fields (minus
   * `toolName`, filled in here) shown when the call is not yet confirmed.
   */
  confirm?: Omit<ConfirmCardProps, "toolName" | "state">;
  /** The effect — calls a D1–D5 service. Runs only past the confirm gate. */
  body: () => Promise<ToolBodyResult>;
}

/**
 * Runs a tool body with confirm gating + audit. Unconfirmed gated calls return
 * `needs_confirmation` WITHOUT invoking `body` or writing an audit row (the
 * action never executed). Otherwise `body` runs, an audit row is written
 * (success or error), and a receipt/error result is returned.
 */
export async function runTool(config: RunToolConfig): Promise<ToolOutput> {
  const { ctx, toolName, args } = config;

  if (config.confirm) {
    const key = confirmationKey(toolName, args);
    if (!ctx.confirmations.includes(key)) {
      return {
        ok: false,
        status: "needs_confirmation",
        confirmationKey: key,
        confirm: { toolName, state: "pending", ...config.confirm },
      };
    }
  }

  try {
    const result = await config.body();
    const toolInvocationId = await recordToolInvocation({
      actor: ctx.actor,
      toolName,
      args,
      result: {
        ok: true,
        outcome: result.outcome,
        ...(result.href ? { href: result.href } : {}),
      },
      entityRefs: result.entityRefs ?? null,
    });
    return {
      ok: true,
      toolInvocationId,
      toolName,
      outcome: result.outcome,
      href: result.href,
      entityRefs: result.entityRefs,
      data: result.data,
    };
  } catch (err) {
    const { code, message } = normalizeToolError(err);
    await recordToolInvocation({
      actor: ctx.actor,
      toolName,
      args,
      result: { ok: false, code, message },
      entityRefs: null,
    });
    return { ok: false, status: "error", code, message };
  }
}

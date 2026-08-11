/**
 * Cold-start rehydration — M1 / D5. The READ counterpart of the pipe's transcript
 * write path.
 *
 * On sheet open the owner surface reloads its persisted `agent_chat` transcript
 * and any persisted pending confirm cards from Postgres, and seeds the transport
 * BEFORE the first live turn — so a reload restores the conversation and any
 * gate the owner still owes a decision on. This is the M1 golden-path claim
 * "state rehydrates from Postgres".
 *
 * It produces the SAME `ServerEnvelope[]` shape the live SSE transport streams
 * (`lib/agent/transport.ts`): persisted user/assistant messages become `message`
 * envelopes, pending confirm surfaces become `surface` envelopes. Every seeded
 * envelope is validated against the frozen `serverEnvelopeSchema` before it is
 * returned — the same choke-point guarantee the transport gives at emit — so
 * nothing off-contract can reach a renderer through the seed.
 *
 * Reuse, not duplication: the conversation identity lookup is the pipe's own
 * (`./conversation`), and the pending-confirm detection mirrors
 * `lib/services/triageService.ts` (a persisted `a2ui_surfaces` row whose
 * components contain a `ConfirmCard` in the `pending` state). No write path is
 * touched — this only reads.
 *
 * Known limitation (mirrors triageService): no write path transitions a confirm
 * card out of `pending`, so a confirm the owner already resolved rehydrates as
 * still-actionable. Fixing that means mutating the surface on the action route
 * (a write-path change, out of D5's scope); the behavior is consistent with the
 * NEEDS-YOU queue.
 *
 * Server-only (imports `@/lib/db`); never reaches the client bundle.
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";

import {
  serverEnvelopeSchema,
  type ServerEnvelope,
} from "@/lib/a2ui/protocol";
import type { CatalogComponentName, ConfirmCardState } from "@/lib/a2ui/catalog";
import { db } from "@/lib/db";
import { a2uiSurfaces, messages } from "@/lib/db/schema";

import {
  findAgentConversationId,
  type ConversationSubjectType,
} from "./conversation";

// ---------------------------------------------------------------------------
// Public shape
// ---------------------------------------------------------------------------

export interface AgentRehydration {
  /** The rehydrated agent-chat thread, or `null` for a subject with no history. */
  conversationId: string | null;
  /**
   * Seed envelopes in wire order (chronological, messages and pending confirm
   * surfaces interleaved) — assign straight into the transport's `TransportState`.
   */
  envelopes: ServerEnvelope[];
}

const EMPTY_REHYDRATION: AgentRehydration = {
  conversationId: null,
  envelopes: [],
};

// ---------------------------------------------------------------------------
// Data-driven constants (mirror triageService's pending-confirm detection)
// ---------------------------------------------------------------------------

const CONFIRM_CARD_TYPE: CatalogComponentName = "ConfirmCard";
const PENDING_CONFIRM_STATE: ConfirmCardState = "pending";

/**
 * JSONB containment probe: an `a2ui_surfaces.components` array containing a
 * `ConfirmCard` element in the `pending` state — a live, un-resolved gate. Same
 * predicate `triageService.pendingConfirmItems` uses, so the sheet's rehydrated
 * confirms and the NEEDS-YOU queue never disagree about what is still pending.
 */
const PENDING_CONFIRM_MATCH = JSON.stringify([
  { type: CONFIRM_CARD_TYPE, props: { state: PENDING_CONFIRM_STATE } },
]);

/**
 * Cap on messages rehydrated. Mirrors `MAX_TURN_MESSAGES` in
 * `lib/agent/transport.ts` (the per-request replay bound) — kept as a local
 * literal because importing that module pulls the pipe and all three toolsets
 * into what is only a read. The live transport replays at most this many turns
 * to the server, so seeding more history is dead weight the first send would
 * drop anyway; loading the newest window keeps sheet-open bounded on a
 * long-lived owner thread.
 */
const MAX_REHYDRATED_MESSAGES = 50;

// ---------------------------------------------------------------------------
// Envelope mapping
// ---------------------------------------------------------------------------

/** Roles the `message` envelope accepts (`messageEnvelopeSchema.role`). */
const MESSAGE_ROLES = new Set(["assistant", "user", "system"]);

/** A candidate envelope + its wire-order key (message/surface `created_at`). */
interface OrderedEnvelope {
  occurredAt: Date;
  /** Stable tiebreak within the same timestamp — the source row id. */
  id: string;
  candidate: unknown;
}

/**
 * The newest window of persisted, non-tombstoned messages as `message` envelope
 * candidates. Ordered oldest→newest so the seeded transcript reads top to bottom.
 */
async function messageEnvelopes(
  conversationId: string,
): Promise<OrderedEnvelope[]> {
  // Take the newest N by created_at (desc), then restore chronological order so
  // the seeded transcript reads oldest→newest top to bottom.
  const newestFirst = await db
    .select({
      id: messages.id,
      role: messages.role,
      content: messages.content,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(
      and(eq(messages.conversationId, conversationId), isNull(messages.deletedAt)),
    )
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(MAX_REHYDRATED_MESSAGES);

  const window = newestFirst.slice().reverse();

  const ordered: OrderedEnvelope[] = [];
  for (const row of window) {
    // The pipe persists plain-string content; a non-string body is off-contract
    // for a `message` envelope (its content is a string) — skip rather than coerce.
    if (typeof row.content !== "string") continue;
    if (!MESSAGE_ROLES.has(row.role)) continue;
    ordered.push({
      occurredAt: row.createdAt,
      id: row.id,
      candidate: {
        type: "message",
        messageId: row.id,
        role: row.role,
        content: row.content,
      },
    });
  }
  return ordered;
}

/**
 * Pending confirm surfaces for this conversation as `surface` envelope
 * candidates — one per persisted `a2ui_surfaces` row carrying a live confirm gate.
 */
async function pendingSurfaceEnvelopes(
  conversationId: string,
): Promise<OrderedEnvelope[]> {
  const rows = await db
    .select({
      id: a2uiSurfaces.id,
      components: a2uiSurfaces.components,
      dataModel: a2uiSurfaces.dataModel,
      createdAt: a2uiSurfaces.createdAt,
    })
    .from(a2uiSurfaces)
    .where(
      and(
        eq(a2uiSurfaces.conversationId, conversationId),
        sql`${a2uiSurfaces.components} @> ${PENDING_CONFIRM_MATCH}::jsonb`,
      ),
    );

  return rows.map((row) => ({
    occurredAt: row.createdAt,
    id: row.id,
    candidate: {
      type: "surface",
      surfaceId: row.id,
      components: row.components,
      dataModel: row.dataModel,
    },
  }));
}

// ---------------------------------------------------------------------------
// Resolver
// ---------------------------------------------------------------------------

/**
 * The persisted transcript + pending confirm surfaces for a subject's agent
 * thread, as transport-ready seed envelopes. FIND-ONLY: a subject with no
 * history rehydrates to `{ conversationId: null, envelopes: [] }`, never a
 * freshly-minted empty conversation.
 */
export async function loadAgentRehydration(
  subjectType: ConversationSubjectType,
  subjectRef: string,
): Promise<AgentRehydration> {
  const conversationId = await findAgentConversationId(subjectType, subjectRef);
  if (!conversationId) return EMPTY_REHYDRATION;

  const [msgs, surfaces] = await Promise.all([
    messageEnvelopes(conversationId),
    pendingSurfaceEnvelopes(conversationId),
  ]);

  const envelopes = [...msgs, ...surfaces]
    .sort((a, b) => {
      const delta = a.occurredAt.getTime() - b.occurredAt.getTime();
      return delta !== 0 ? delta : a.id.localeCompare(b.id);
    })
    .flatMap((entry) => {
      const parsed = serverEnvelopeSchema.safeParse(entry.candidate);
      if (!parsed.success) {
        // Same guarantee the transport gives at emit: nothing off-contract seeds
        // a renderer. A malformed persisted row is dropped, not surfaced.
        console.error(
          "[agent rehydrate] off-contract persisted envelope skipped",
          entry.id,
        );
        return [];
      }
      return [parsed.data];
    });

  return { conversationId, envelopes };
}

/**
 * The owner's agent-thread rehydration — the M1 owner-sheet cold-start read.
 * `ownerRef` is the Clerk user id (or the dev fallback) resolved by
 * `lib/auth/ownerRef.ts`.
 */
export function loadOwnerAgentRehydration(
  ownerRef: string,
): Promise<AgentRehydration> {
  return loadAgentRehydration("owner", ownerRef);
}

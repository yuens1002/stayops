/**
 * Iteration 3 / D10 — messaging lifecycle, isolation, and summary-cache
 * invariants against the seeded dev DB (AC-TST-1; AC-FN-1..8).
 *
 * DEDICATED FAILING-PATH assertions, server-side (never "hidden in the UI"):
 *   AC-FN-1  a non-author editing OR deleting another's message is REJECTED
 *            (`NOT_AUTHOR`); an agent/system message (null sender_ref) has no
 *            author, so every participant is rejected; the author's own edit +
 *            delete succeed.
 *   AC-FN-2  editing stamps `edited_at` (the message can never present as
 *            pristine) while preserving the original `created_at`.
 *   AC-FN-3  delete is a TOMBSTONE: `deleted_at` is set, the row is retained,
 *            its position in history is kept, the body is suppressed to the
 *            reader, and no code path hard-deletes it.
 *   AC-FN-4  read state is per participant + monotonic: it advances only, never
 *            regresses, and a repeat mark is idempotent.
 *   AC-FN-5  tokenized thread isolation: a guest/contact token resolves only to
 *            ITS OWN thread; a foreign or malformed token never returns another
 *            party's history.
 *   AC-FN-6  a summary cache HIT fires ZERO model calls (mock call count stays
 *            flat across repeated reads).
 *   AC-FN-7  appending a newer message forces EXACTLY ONE regeneration and an
 *            updated `covers_through`, then hits cache again.
 *   AC-FN-8  every claim carries a resolvable citation; a citation whose target
 *            has been tombstoned degrades to "message removed", never a throw.
 *
 * DB hygiene (same contract as tests/services.test.ts): load `.env.local` via
 * @next/env the way the app / seed do, self-skip cleanly when DATABASE_URL is
 * missing, and delete EVERY row created here in an afterAll (message_read_state,
 * thread_summaries, and messages all CASCADE from the conversations this file
 * inserts; bookings/contacts/units/properties are deleted child→parent). The
 * seeded world is intact when the suite ends.
 *
 * lib/db builds the Neon driver from process.env.DATABASE_URL at import time, so
 * — like services.test.ts — every db/service module is loaded via dynamic import
 * inside the guarded describe, AFTER the env block below has run. The summary
 * tests inject a MockLanguageModelV4 (ai/test) so the cache-hit/regenerate logic
 * is proven with zero live model calls; `doGenerateCalls.length` is the counter.
 */
import { randomUUID } from "node:crypto";

import type { LanguageModelV4CallOptions } from "@ai-sdk/provider";
import { loadEnvConfig } from "@next/env";
import { inArray } from "drizzle-orm";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// vitest sets NODE_ENV=test and @next/env skips `.env.local` in test mode, but
// this suite must hit the same dev Neon branch the app + seed use. Load env in
// development mode, then restore NODE_ENV. (Pattern from services.test.ts.)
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
    "[tests/messaging.test.ts] DATABASE_URL is not set (expected in .env.local) — " +
      "skipping messaging lifecycle/summary tests (AC-TST-1, AC-FN-1..8). Point " +
      "DATABASE_URL at the seeded dev Neon branch and re-run `npm test`.",
  );
}

const describeDb = databaseUrl ? describe : describe.skip;

// Neon HTTP round-trips per query and these tests chain many; give headroom.
const DB_TEST_TIMEOUT_MS = 30_000;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const daysFromNow = (n: number): Date => new Date(Date.now() + n * DAY_MS);

// ---------------------------------------------------------------------------
// Deterministic mock summary provider (AI SDK v7 LanguageModelV4 spec)
//
// generateText → doGenerate; MockLanguageModelV4 records every invocation in
// `doGenerateCalls`, so its length is the model-call counter AC-FN-6/7 assert.
// The mock reads the `[message <id> · …]` tags the summary service renders into
// the prompt and emits ONE claim per message, each citing that real id — so
// every claim carries a resolvable citation (AC-FN-8) and the claim set tracks
// the thread as it grows.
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

/** Pull every message-id tag the summary prompt rendered, in order. */
function idsFromPrompt(options: LanguageModelV4CallOptions): string[] {
  let text = "";
  for (const message of options.prompt) {
    const content = (message as { content: unknown }).content;
    if (typeof content === "string") {
      text += `\n${content}`;
    } else if (Array.isArray(content)) {
      for (const part of content) {
        if (part && typeof part === "object" && (part as { type?: string }).type === "text") {
          text += `\n${(part as { text: string }).text}`;
        }
      }
    }
  }
  const ids: string[] = [];
  const re = /\[message ([0-9a-fA-F-]{36}) · [^\]]*\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) ids.push(match[1]);
  return ids;
}

/** A mock that summarizes into one claim per prompt message id (each cited). */
function mockSummaryModel(): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doGenerate: async (options) => {
      const claims = idsFromPrompt(options).map((id) => ({
        text: `Point drawn from message ${id}.`,
        citations: [id],
      }));
      return {
        content: [{ type: "text", text: JSON.stringify({ claims }) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: MOCK_USAGE,
        warnings: [],
      };
    },
  });
}

// ---------------------------------------------------------------------------
// Module loading + cleanup registry
// ---------------------------------------------------------------------------

async function loadModules() {
  const [dbMod, schema, message, summary, property, booking, contact, tokens] =
    await Promise.all([
      import("@/lib/db"),
      import("@/lib/db/schema"),
      import("@/lib/services/messageService"),
      import("@/lib/services/threadSummaryService"),
      import("@/lib/services/propertyService"),
      import("@/lib/services/bookingService"),
      import("@/lib/services/contactService"),
      import("@/lib/tokens"),
    ]);
  return {
    db: dbMod.db,
    schema,
    message,
    summary,
    property,
    booking,
    contact,
    tokens,
  };
}

type Modules = Awaited<ReturnType<typeof loadModules>>;

/** Ids created by the tests, deleted in afterAll child→parent. Messages,
 * message_read_state, and thread_summaries CASCADE from conversations. */
type Registry = {
  conversations: string[];
  bookings: string[];
  contacts: string[];
  units: string[];
  properties: string[];
};

function newRegistry(): Registry {
  return {
    conversations: [],
    bookings: [],
    contacts: [],
    units: [],
    properties: [],
  };
}

async function cleanupRegistry(M: Modules, reg: Registry): Promise<void> {
  const s = M.schema;
  const steps: [string[], { id: unknown }][] = [
    [reg.conversations, s.conversations],
    [reg.bookings, s.bookings],
    [reg.contacts, s.contacts],
    [reg.units, s.units],
    [reg.properties, s.properties],
  ];
  for (const [ids, table] of steps) {
    if (ids.length === 0) continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await M.db.delete(table as any).where(inArray((table as any).id, ids));
  }
}

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------

/** A fresh `kind=direct` conversation keyed by a random subject_ref (no FK on
 * subject_ref, so no booking is needed for lifecycle/summary tests). */
async function freshConversation(
  M: Modules,
  reg: Registry,
  subjectType: "owner" | "guest" | "contractor" = "owner",
): Promise<string> {
  const conversation = await M.message.getOrCreateDirectConversation(
    subjectType,
    `d10-${randomUUID()}`,
  );
  reg.conversations.push(conversation.id);
  return conversation.id;
}

/**
 * Insert one message directly with an EXPLICIT `created_at`, so send order is
 * deterministic (Neon `now()` can tie to the ms across rapid inserts, which
 * would make "newest message" and the monotonic watermark non-deterministic).
 * The lifecycle/summary services under test operate on the row regardless of
 * how it was written.
 */
async function seedMessage(
  M: Modules,
  conversationId: string,
  opts: {
    senderRef: string | null;
    content: string;
    minute: number;
    role?: string;
    editedAt?: Date;
    deletedAt?: Date;
  },
): Promise<string> {
  const base = daysFromNow(-1).getTime();
  const [row] = await M.db
    .insert(M.schema.messages)
    .values({
      conversationId,
      role: opts.role ?? (opts.senderRef === null ? "assistant" : "user"),
      senderRef: opts.senderRef,
      content: opts.content,
      createdAt: new Date(base + opts.minute * MINUTE_MS),
      editedAt: opts.editedAt,
      deletedAt: opts.deletedAt,
    })
    .returning();
  return row.id;
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describeDb("Messaging lifecycle, isolation, and summary caching (D10)", () => {
  let M: Modules;
  const reg = newRegistry();

  beforeAll(async () => {
    M = await loadModules();
  }, DB_TEST_TIMEOUT_MS);

  afterAll(async () => {
    if (M) await cleanupRegistry(M, reg);
  }, DB_TEST_TIMEOUT_MS);

  // -------------------------------------------------------------------------
  // AC-FN-1 — authorship is enforced server-side (FAILING paths)
  // -------------------------------------------------------------------------
  describe("authorship enforcement (AC-FN-1)", () => {
    it(
      "REJECTS a non-author editing another participant's message",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const cid = await freshConversation(M, reg);
        const author = `author-${randomUUID().slice(0, 8)}`;
        const intruder = `intruder-${randomUUID().slice(0, 8)}`;
        const messageId = await seedMessage(M, cid, {
          senderRef: author,
          content: "the original message",
          minute: 1,
        });

        // FAILING PATH: a participant who is not the author cannot edit.
        await expect(
          M.message.editMessage({
            messageId,
            actingParticipantRef: intruder,
            content: "hijacked",
          }),
          "a non-author edit must be REJECTED server-side with NOT_AUTHOR",
        ).rejects.toMatchObject({
          name: "MessageServiceError",
          code: "NOT_AUTHOR",
        });

        // The record is untouched by the rejected edit (not merely UI-hidden).
        const [row] = await M.message.listMessages(cid);
        expect(row.content, "a rejected edit must not mutate the body").toBe(
          "the original message",
        );
        expect(row.editedAt, "a rejected edit must not stamp edited_at").toBeNull();
      },
    );

    it(
      "REJECTS a non-author deleting another participant's message, and rejects any edit/delete of an authorless (agent/system) message",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const cid = await freshConversation(M, reg);
        const author = `author-${randomUUID().slice(0, 8)}`;
        const intruder = `intruder-${randomUUID().slice(0, 8)}`;
        const humanId = await seedMessage(M, cid, {
          senderRef: author,
          content: "human message",
          minute: 1,
        });
        const systemId = await seedMessage(M, cid, {
          senderRef: null,
          content: "system notice",
          minute: 2,
          role: "assistant",
        });

        // FAILING PATH: a non-author cannot delete.
        await expect(
          M.message.deleteMessage({
            messageId: humanId,
            actingParticipantRef: intruder,
          }),
          "a non-author delete must be REJECTED server-side with NOT_AUTHOR",
        ).rejects.toMatchObject({ name: "MessageServiceError", code: "NOT_AUTHOR" });

        // FAILING PATH: an authorless message has no author — nobody may edit it.
        await expect(
          M.message.editMessage({
            messageId: systemId,
            actingParticipantRef: author,
            content: "tampered",
          }),
          "an authorless (null sender_ref) message can never be edited",
        ).rejects.toMatchObject({ name: "MessageServiceError", code: "NOT_AUTHOR" });
        await expect(
          M.message.deleteMessage({
            messageId: systemId,
            actingParticipantRef: author,
          }),
          "an authorless (null sender_ref) message can never be deleted",
        ).rejects.toMatchObject({ name: "MessageServiceError", code: "NOT_AUTHOR" });

        // The author's OWN delete succeeds (the gate admits the author).
        const tombstone = await M.message.deleteMessage({
          messageId: humanId,
          actingParticipantRef: author,
        });
        expect(
          tombstone.deletedAt,
          "the author's own delete must succeed and set deleted_at",
        ).not.toBeNull();
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-2 — an edit is never invisible
  // -------------------------------------------------------------------------
  describe("edited-marker (AC-FN-2)", () => {
    it(
      "stamps edited_at and preserves the original created_at, so a message can never present as pristine",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const cid = await freshConversation(M, reg);
        const author = `author-${randomUUID().slice(0, 8)}`;
        // Use the real send path here to prove edit works on a sent message.
        const { message } = await M.message.sendDirectMessage({
          subjectType: "owner",
          subjectRef: (await M.message.getConversation(cid))!.subjectRef,
          role: "owner",
          senderRef: author,
          content: "first draft",
        });
        expect(message.editedAt, "a freshly sent message is pristine").toBeNull();
        const originalCreatedAt = message.createdAt.getTime();

        const edited = await M.message.editMessage({
          messageId: message.id,
          actingParticipantRef: author,
          content: "corrected wording",
        });

        expect(edited.content, "the edit updates the body").toBe("corrected wording");
        expect(
          edited.editedAt,
          "editing must stamp edited_at — an edited message can never present as pristine",
        ).not.toBeNull();
        expect(
          edited.createdAt.getTime(),
          "the original send time must be preserved across an edit",
        ).toBe(originalCreatedAt);

        // The stamp survives a re-read (persisted, not just returned).
        const reread = (await M.message.listMessages(cid)).find(
          (m) => m.id === message.id,
        )!;
        expect(reread.editedAt, "edited_at must persist").not.toBeNull();
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-3 — delete is a tombstone, not erasure
  // -------------------------------------------------------------------------
  describe("delete-as-tombstone (AC-FN-3)", () => {
    it(
      "retains the row, keeps its position in history, and suppresses the body to a reader — no hard delete",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const cid = await freshConversation(M, reg);
        const author = `author-${randomUUID().slice(0, 8)}`;
        const firstId = await seedMessage(M, cid, {
          senderRef: author,
          content: "first",
          minute: 1,
        });
        const middleId = await seedMessage(M, cid, {
          senderRef: author,
          content: "secret middle message",
          minute: 2,
        });
        const lastId = await seedMessage(M, cid, {
          senderRef: author,
          content: "third",
          minute: 3,
        });

        await M.message.deleteMessage({
          messageId: middleId,
          actingParticipantRef: author,
        });

        // The row is RETAINED (no hard delete): listMessages still returns all 3.
        const all = await M.message.listMessages(cid);
        expect(
          all.map((m) => m.id),
          "a soft delete must retain the row and its position in send order",
        ).toEqual([firstId, middleId, lastId]);
        const rawMiddle = all.find((m) => m.id === middleId)!;
        expect(rawMiddle.deletedAt, "the tombstone stamps deleted_at").not.toBeNull();

        // To a READER the body is suppressed but the slot is kept in place.
        const history = await M.message.getThreadHistory(cid);
        expect(
          history.messages.map((m) => m.id),
          "the tombstone keeps its position in the reader's history",
        ).toEqual([firstId, middleId, lastId]);
        const readerMiddle = history.messages.find((m) => m.id === middleId)!;
        expect(
          readerMiddle.content,
          "a tombstoned body must never cross to a reader",
        ).toBeNull();
        expect(
          readerMiddle.deletedAt,
          "the reader still sees the tombstone marker",
        ).not.toBeNull();
        expect(history.total, "total counts the tombstone — history is continuous").toBe(3);
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-4 — read state is per participant and monotonic
  // -------------------------------------------------------------------------
  describe("read-state monotonicity (AC-FN-4)", () => {
    it(
      "advances only, never regresses, and a repeat mark is idempotent",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const cid = await freshConversation(M, reg);
        const other = `other-${randomUUID().slice(0, 8)}`;
        const owner = `owner-${randomUUID().slice(0, 8)}`;
        const m1 = await seedMessage(M, cid, { senderRef: other, content: "one", minute: 1 });
        const m2 = await seedMessage(M, cid, { senderRef: other, content: "two", minute: 2 });
        const m3 = await seedMessage(M, cid, { senderRef: other, content: "three", minute: 3 });

        // First mark creates the watermark.
        const at2 = await M.message.markRead({
          conversationId: cid,
          participantRef: owner,
          messageId: m2,
        });
        expect(at2.lastReadMessageId, "the first mark sets the watermark").toBe(m2);

        // Marking an OLDER message must NOT regress the watermark.
        const regress = await M.message.markRead({
          conversationId: cid,
          participantRef: owner,
          messageId: m1,
        });
        expect(
          regress.lastReadMessageId,
          "marking an older message must never regress the watermark",
        ).toBe(m2);

        // Re-marking the SAME message is idempotent.
        const same = await M.message.markRead({
          conversationId: cid,
          participantRef: owner,
          messageId: m2,
        });
        expect(same.lastReadMessageId, "re-marking the same message is idempotent").toBe(m2);

        // Marking a NEWER message advances it.
        const advanced = await M.message.markRead({
          conversationId: cid,
          participantRef: owner,
          messageId: m3,
        });
        expect(advanced.lastReadMessageId, "marking a newer message advances the watermark").toBe(m3);

        // The advance touched only THIS participant — a second participant is
        // independent (per-participant, unique on (conversation, participant)).
        const otherState = await M.message.markRead({
          conversationId: cid,
          participantRef: other,
          messageId: m1,
        });
        expect(otherState.lastReadMessageId, "a second participant's watermark is independent").toBe(m1);
        const rows = await M.message.listThreadReadState(cid);
        expect(rows.length, "read state is one row per participant").toBe(2);
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-5 — tokenized thread isolation
  // -------------------------------------------------------------------------
  describe("tokenized thread isolation (AC-FN-5)", () => {
    it(
      "a guest token resolves only to its OWN thread; a foreign or malformed token never returns another booking's history",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        // Two bookings on the same unit — each is its own thread subject.
        const tag = randomUUID().slice(0, 8);
        const property = await M.property.createProperty({
          name: `D10 Property ${tag}`,
          address: `${tag} Isolation Way`,
        });
        reg.properties.push(property.id);
        const unit = await M.property.createUnit({
          propertyId: property.id,
          label: `D10 Unit ${tag}`,
          unitType: "whole_property",
          rates: [{ rateType: "per_night", amountCents: 10_000 }],
          maxGuests: 2,
        });
        reg.units.push(unit.id);
        const dates = { checkIn: daysFromNow(5), checkOut: daysFromNow(8) };
        const bookingA = await M.booking.createManualBooking({
          kind: "booking",
          unitId: unit.id,
          guestName: "Guest A",
          ...dates,
        });
        reg.bookings.push(bookingA.id);
        const bookingB = await M.booking.createManualBooking({
          kind: "booking",
          unitId: unit.id,
          guestName: "Guest B",
          ...dates,
        });
        reg.bookings.push(bookingB.id);

        // Thread A carries a private message; thread B has none.
        const convA = await M.message.getOrCreateDirectConversation("guest", bookingA.id);
        reg.conversations.push(convA.id);
        await seedMessage(M, convA.id, {
          senderRef: bookingA.id,
          content: "private to booking A",
          minute: 1,
        });

        const { token: tokenA } = await M.tokens.issueGuestToken(bookingA.id);
        const { token: tokenB } = await M.tokens.issueGuestToken(bookingB.id);

        // Token A reads its own thread + message.
        const ownThread = await M.message.getGuestThreadByToken(tokenA);
        expect(ownThread, "guest token A resolves to a thread").not.toBeNull();
        expect(
          ownThread!.messages.map((m) => m.content),
          "token A sees its own message",
        ).toEqual(["private to booking A"]);

        // FAILING PATH: token B must NOT see booking A's history. Its own thread
        // has no messages (and its subject_ref differs), so it can never carry
        // another booking's message.
        const foreignThread = await M.message.getGuestThreadByToken(tokenB);
        expect(
          foreignThread!.messages,
          "a different booking's token must never return another party's history",
        ).toEqual([]);
        expect(foreignThread!.participantRef, "token B resolves to its OWN subject_ref").toBe(
          bookingB.id,
        );

        // A malformed / unknown token fails closed to null (never a thread).
        expect(
          await M.message.getGuestThreadByToken("gs_not-a-real-token"),
          "a malformed guest token fails closed",
        ).toBeNull();
      },
    );

    it(
      "a contact token resolves only to its own contractor thread",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const tag = randomUUID().slice(0, 8);
        const contactA = await M.contact.createContact({
          name: `D10 Cleaner A ${tag}`,
          type: "cleaner",
        });
        reg.contacts.push(contactA.id);
        const contactB = await M.contact.createContact({
          name: `D10 Cleaner B ${tag}`,
          type: "cleaner",
        });
        reg.contacts.push(contactB.id);

        const convA = await M.message.getOrCreateDirectConversation("contractor", contactA.id);
        reg.conversations.push(convA.id);
        await seedMessage(M, convA.id, {
          senderRef: contactA.id,
          content: "private to contact A",
          minute: 1,
        });

        const { token: tokenA } = await M.tokens.issueContactToken(contactA.id);
        const { token: tokenB } = await M.tokens.issueContactToken(contactB.id);

        const ownThread = await M.message.getContactThreadByToken(tokenA);
        expect(
          ownThread!.messages.map((m) => m.content),
          "contact token A sees its own message",
        ).toEqual(["private to contact A"]);

        const foreignThread = await M.message.getContactThreadByToken(tokenB);
        expect(
          foreignThread!.messages,
          "contact token B must never return contact A's history",
        ).toEqual([]);

        // A revoked token fails closed — no thread at all.
        const { token: tokenToRevoke, contactToken } =
          await M.tokens.issueContactToken(contactA.id);
        await M.tokens.revokeContactToken(contactToken.id);
        expect(
          await M.message.getContactThreadByToken(tokenToRevoke),
          "a revoked contact token fails closed",
        ).toBeNull();
      },
    );
  });

  // -------------------------------------------------------------------------
  // AC-FN-6/7/8 — summary cache invariants with a mock provider
  // -------------------------------------------------------------------------
  describe("summary cache with a mock provider (AC-FN-6, AC-FN-7, AC-FN-8)", () => {
    it(
      "a cache hit fires ZERO model calls across repeated reads; a new message forces exactly one regeneration with an updated covers_through",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const cid = await freshConversation(M, reg);
        const author = `author-${randomUUID().slice(0, 8)}`;
        await seedMessage(M, cid, { senderRef: author, content: "AC not cooling", minute: 1 });
        const secondId = await seedMessage(M, cid, {
          senderRef: author,
          content: "sending someone over",
          minute: 2,
        });

        const model = mockSummaryModel();

        // First read → MISS → exactly one regeneration.
        const first = await M.summary.getThreadSummary(cid, { model });
        expect(first.cached, "the first summary of a thread is a regeneration").toBe(false);
        expect(model.doGenerateCalls.length, "the first read makes exactly one model call").toBe(1);
        expect(first.coversThrough, "covers_through pins the newest covered message").toBe(secondId);

        // Repeated reads with no newer message → HIT → the call count stays FLAT.
        const hit1 = await M.summary.getThreadSummary(cid, { model });
        const hit2 = await M.summary.getThreadSummary(cid, { model });
        expect(hit1.cached && hit2.cached, "repeated reads of a quiet thread are cache hits").toBe(true);
        expect(
          model.doGenerateCalls.length,
          "a cache hit fires ZERO model calls — the count must not move across repeated reads",
        ).toBe(1);

        // Append a NEWER message → the cache key mismatches → one regeneration.
        const thirdId = await seedMessage(M, cid, {
          senderRef: author,
          content: "confirmed late checkout",
          minute: 3,
        });
        const regen = await M.summary.getThreadSummary(cid, { model });
        expect(regen.cached, "a newer message forces a regeneration").toBe(false);
        expect(
          model.doGenerateCalls.length,
          "appending one message forces EXACTLY one more model call",
        ).toBe(2);
        expect(regen.coversThrough, "covers_through advances to the new newest message").toBe(thirdId);

        // ...and the thread is quiet again → back to cache hits, count flat at 2.
        const afterRegen = await M.summary.getThreadSummary(cid, { model });
        expect(afterRegen.cached, "after regeneration the thread hits cache again").toBe(true);
        expect(model.doGenerateCalls.length, "no extra call once quiet again").toBe(2);
      },
    );

    it(
      "every claim carries a resolvable citation; a citation to a tombstoned message degrades to 'message removed' rather than dangling or throwing",
      { timeout: DB_TEST_TIMEOUT_MS },
      async () => {
        const cid = await freshConversation(M, reg);
        const author = `author-${randomUUID().slice(0, 8)}`;
        const openId = await seedMessage(M, cid, {
          senderRef: author,
          content: "opening question",
          minute: 1,
        });
        await seedMessage(M, cid, { senderRef: author, content: "a follow-up", minute: 2 });

        const model = mockSummaryModel();
        const summary = await M.summary.getThreadSummary(cid, { model });

        // Every claim cites at least one source (an unciteable claim is a bug).
        expect(summary.claims.length, "the mock produced claims").toBeGreaterThan(0);
        for (const claim of summary.claims) {
          expect(
            claim.citations.length,
            `claim "${claim.text}" must carry at least one citation`,
          ).toBeGreaterThan(0);
        }

        // Resolve against the live thread — every citation resolves to a message.
        const live = await M.message.listMessages(cid);
        const resolvedLive = M.summary.resolveClaimCitations(summary.claims, live);
        for (const claim of resolvedLive) {
          for (const citation of claim.citations) {
            expect(
              citation.status,
              `citation ${citation.messageId} must resolve against the live thread`,
            ).toBe("resolved");
          }
        }

        // Tombstone a CITED message. The summary is unchanged (delete doesn't
        // change the newest id → still a cache hit), so its claim still cites the
        // now-removed message — which must DEGRADE, not dangle.
        await M.message.deleteMessage({ messageId: openId, actingParticipantRef: author });
        const afterDelete = await M.message.listMessages(cid);
        const resolvedAfter = M.summary.resolveClaimCitations(summary.claims, afterDelete);
        const openCitation = resolvedAfter
          .flatMap((c) => c.citations)
          .find((c) => c.messageId === openId);
        expect(openCitation, "the tombstoned message is still cited by the cached summary").toBeDefined();
        expect(
          openCitation!.status,
          "a citation to a tombstoned message must degrade to 'removed', never dangle",
        ).toBe("removed");

        // A citation to a message id that is not in the thread at all also
        // degrades to 'removed' — resolveCitation never throws on a bad ref.
        const byId = new Map(afterDelete.map((m) => [m.id, m]));
        const missing = M.summary.resolveCitation(randomUUID(), byId);
        expect(missing.status, "a dangling ref degrades to 'removed', never throws").toBe("removed");
      },
    );
  });
});

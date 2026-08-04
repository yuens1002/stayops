import {
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// docs/PLAN.md "Data model" — conversations / messages / a2ui_surfaces.
// Postgres-backed since Vercel Functions are stateless between requests.

// public_inquiry = pre-booking inquiry threads in the owner's Messages inbox.
export const conversationSubjectTypeEnum = pgEnum("conversation_subject_type", [
  "owner",
  "guest",
  "contractor",
  "public_inquiry",
]);

// kind distinguishes agent conversations from direct human threads (the
// owner's Messages inbox, owner spec §5.4; guest/contractor "message the
// host" threads).
export const conversationKindEnum = pgEnum("conversation_kind", [
  "agent_chat",
  "direct",
]);

// channel/external_ref/audio_url serve the Google Voice channel: sms/voicemail
// messages ingested from Gmail carry the Gmail message id in external_ref
// (idempotency) and the voicemail audio link in audio_url.
export const messageChannelEnum = pgEnum("message_channel", [
  "app",
  "sms",
  "voicemail",
]);

export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey().defaultRandom(),
  subjectType: conversationSubjectTypeEnum("subject_type").notNull(),
  // Who/what the thread is about: Clerk user id (owner), guest_sessions /
  // bookings ref (guest), contacts ref (contractor), or an E.164 number for
  // unmatched public inquiries.
  subjectRef: text("subject_ref").notNull(),
  kind: conversationKindEnum("kind").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    // Chat role (user/assistant/system/tool) — transport-level, kept as text
    // so the agent pipe (track B4) owns the vocabulary.
    role: text("role").notNull(),
    // Iteration 3: who sent this message, for authorship enforcement on a
    // `kind=direct` thread (only the author may edit/delete). The owner's Clerk
    // id, or the guest/contact participant ref; null for agent/system messages.
    senderRef: text("sender_ref"),
    channel: messageChannelEnum("channel").notNull().default("app"),
    externalRef: text("external_ref"),
    audioUrl: text("audio_url"),
    content: jsonb("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    // Iteration 3 message lifecycle: `edited_at` stamps an edit (the original
    // `created_at` is preserved, so an edited message can never present as
    // pristine); `deleted_at` is a SOFT delete — a tombstone that keeps the row
    // and its position in history, never a hard delete (threads are the
    // operational record of what was agreed).
    editedAt: timestamp("edited_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    // Gmail message id idempotency key for the Google Voice ingestion cron.
    uniqueIndex("messages_external_ref_idx").on(t.externalRef),
  ],
);

// Iteration 3 — per-participant read state on a direct thread. One row per
// (conversation, participant); `last_read_message_id` is a monotonic watermark
// (only ever advances to a newer message). "Read by <name>" is derived: a
// message is read by a participant when their watermark is at or past it.
export const messageReadState = pgTable(
  "message_read_state",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    // The participant whose read position this is (owner Clerk id, or the
    // guest/contact participant ref).
    participantRef: text("participant_ref").notNull(),
    // Newest message this participant has read (watermark). Not an FK — messages
    // are never hard-deleted (tombstones), so the pointer never dangles.
    lastReadMessageId: uuid("last_read_message_id"),
    lastReadAt: timestamp("last_read_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("message_read_state_participant_idx").on(
      t.conversationId,
      t.participantRef,
    ),
  ],
);

// Iteration 3 — cache-keyed AI thread summary. One row per conversation.
// `covers_through` is the id of the newest message the summary was computed
// over: on read, if the thread's newest message id matches it, serve cached
// (zero model calls); otherwise regenerate. `claims` are the summarized points,
// each carrying the message id(s) it cites so the UI can tap through to source.
export const threadSummaries = pgTable("thread_summaries", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id")
    .notNull()
    .unique()
    .references(() => conversations.id, { onDelete: "cascade" }),
  claims: jsonb("claims")
    .$type<{ text: string; citations: string[] }[]>()
    .notNull()
    .default([]),
  // Watermark: the newest message id this summary was computed over. Not an FK
  // (cache key over never-hard-deleted messages).
  coversThrough: uuid("covers_through"),
  generatedAt: timestamp("generated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// Persisted A2UI surface state so token surfaces rehydrate from Postgres.
export const a2uiSurfaces = pgTable("a2ui_surfaces", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  components: jsonb("components").notNull(),
  // Non-null to stay consistent with the frozen protocol's surfaceEnvelopeSchema
  // (dataModel required) — persist {} when there are no keys.
  dataModel: jsonb("data_model").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

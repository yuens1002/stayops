# Iteration 3 — Messaging

Source: the owner's design review (2026-07-24) — `/messages` on the owner surface is missing its thread entirely and must behave like a real messaging app, not a read-only log.
Branch: `feat/messaging`
Depends on: Iterations 2A and 2B landing first (typography, layout shell, and the activity-feed patterns this reuses).

## Why this is its own iteration

The iteration-1 pivot (recorded in `docs/PLAN.md`) deferred **all agent chat-history and session features to a separate planning pass**, on the grounds that human Messages threads were unaffected and could wait. The owner's review reopened exactly that: owner Messages now needs composing, editing, deleting, and read state. **This iteration is that deferred planning pass.** It is the first work since T1a to require a **schema amendment**, which is why it is separated from the presentational design pass rather than folded into it.

## Contract amendment (T1a-style)

`lib/db/schema/conversations.ts` gains message lifecycle state. Treat this exactly like the T1a amendment: schema change, re-freeze, migration pushed to the dev DB, seed updated, contract tests extended — in its own first wave, before any UI work.

New state on messages: edited-at, soft-deleted-at, and per-recipient read state. **Soft delete only** — a deleted message leaves a tombstone rather than vanishing from history, because these threads are the operational record of what was agreed with a guest or contractor, and silent erasure of that record is a liability, not a feature.

## Settled design decisions (owner, 2026-07-27)

- **AI summary of the thread, with actions.** The owner wanted the agent to summarize what's in a thread and let them act on it — but never at the cost of the record. Resolution: the summary is an **index into the thread, not a replacement.** Every summary claim is a **citation** that taps through to the source message; a summary claim that can't cite its source is a bug, tested as one (D6/AC).
- **Landing view:** open a thread to the **summary card expanded with the full thread visible underneath** — the record is never hidden behind a tap. (Volume is low; there is nothing to gain by hiding a ~20-message thread.)
- **Reply path: both.** Type directly into the thread (the fast path — messaging a human is not the state change the lock-chip rule protects), and stage agent-drafted replies from the summary's actions (where the agent earns its place).
- **Summary actions stage into the agent**, they do not mutate inline — the same launcher rule as the dashboard tiles ([[surface-features]] AC-FN-1).

## Summary generation — cache-keyed, lazy regenerate-on-read

Do **not** regenerate on every page load (pays per open even when nothing changed) and do **not** regenerate on every inbound message (pays to summarize unread threads nobody opens). Instead:

- A summary is a cached row storing the generated text, the citation offsets, and **`covers_through` = the id of the newest message it was computed over.**
- On thread open, one cheap SQL check: does a message newer than `covers_through` exist?
  - **No** → serve the cached summary, **zero model calls.**
  - **Yes** → regenerate over the full thread (the whole thread fits a prompt — ~20 messages, so **no RAG**), update `covers_through`, serve.
- The model call is therefore lazy, on read, and **once per burst of new messages** — not per load, not per message. Ten opens of a quiet thread cost one generation; three overnight inbound messages cost one generation, and only if the thread is actually opened.
- Citations point at stable message ids; a tombstoned (deleted) cited message resolves to "message removed", never a broken link.

## Deferred until usage justifies it (NOT in scope)

These are the pieces that make "messaging done right" *sound* like a cliff. At single-owner, low-message-volume scale none is warranted yet; each is a clean add later if real usage demands it. Listed explicitly so the plan matches the actual cost, not the scary version:

- **RAG / retrieval.** A thread fits a prompt; there is no corpus to retrieve over. Revisit only if threads ever grow past what a single prompt can hold.
- **Push notifications.** The dashboard's NEEDS YOU queue ([[surface-features]]) is the notification surface — an unread thread is a triage row. No push tokens/service workers this iteration.
- **Realtime delivery (SSE/websockets).** Poll on focus/interval (see the open question below). A dedicated realtime thread channel waits until the M1 agent-SSE work has settled.

## Deliberately NOT in scope (platform-mock features)

The reference mock the owner shared is an Airbnb thread and carries several of *their* platform features. Unless the owner asks for them explicitly, these are out:

- Translation toggle.
- Message reactions.
- Scheduled/quick replies and the "quick reply scheduled · Review" banner.
- Cross-platform message delivery (sending back out to Airbnb) — StayOps threads are `kind=direct`, its own channel. The Google Voice/Gmail channel decision is tracked separately and is not this iteration.

## Execution notes (for the orchestrating session)

- Run via `/agentic-orca`. All four role agents exist under `.claude/agents/`.
- Waves: **W1** D1 (schema amendment + re-freeze, alone) → **W2** D2–D4 (lifecycle service, queries, summary service) → **W3** D5–D8 (owner thread UI: view, summary card, composer, edit/delete) → **W4** D9 (guest/contractor single-thread) → **W5** D10 (tests).
- Effort: D1/D2/D4 high (schema, lifecycle rules, and the summary cache invariant are the risky parts); D3/D5–D9 medium-high; verify agents Opus/high.
- **D1 is a checkpoint**: stop after the schema amendment and confirm the shape with the owner before building on it, same discipline as T1a.
- The summary model call routes through the AI Gateway with the same `AGENT_MODEL_ID` default as the agent pipe; D10's summary tests use a mock provider so the cache-hit/regenerate logic is proven without a live call.

## Deliverables (with spec-role assignment)

| ID | Deliverable | Kind | Owning role |
|----|-------------|------|-------------|
| D1 | **Schema amendment + re-freeze.** Message lifecycle state on `conversations`/`messages`: `edited_at`, `deleted_at` (soft), and read state per participant. **Plus a thread-summary cache** (its own table or columns): the generated summary text, citation offsets, and `covers_through` (the newest message id the summary was computed over). Migration pushed to the dev DB, seed updated, `tests/contracts.test.ts` extended, contract counts re-frozen and recorded in `docs/PLAN.md` | contract | `/backend-architect` |
| D2 | **`messageService` lifecycle extension.** Send, edit, soft-delete, and mark-read on `kind=direct` threads. Rules enforced server-side: only the author may edit or delete their own message; editing stamps `edited_at` (a message that has been edited can never present as pristine); deleting is a tombstone, never a hard delete; read state is per participant and monotonic | resolver | `/backend-architect` |
| D3 | **Thread queries.** Owner thread list (participant, last message, unread count) and paginated thread history, with tokenized-participant resolution so a guest or contractor can only ever read their own thread | resolver | `/backend-architect` |
| D4 | **`threadSummaryService` — cache-keyed lazy summary.** On request for a thread's summary: compare the thread's newest message id to the cache's `covers_through`; on a **hit, return the cached summary with no model call**; on a **miss, regenerate over the full thread** (whole thread in the prompt — no RAG), persist text + citations + new `covers_through`, and return it. Citations are `{message_id, span}` refs the UI resolves to positions; a cited tombstoned message resolves to "message removed". Editing/deleting a message invalidates nothing eagerly — the next read sees a newer `covers_through` mismatch and regenerates | resolver | `/backend-architect` |
| D5 | **Owner thread view.** Header with participant, stay date range, and unit; day-grouped bubbles with sender avatar, `Sender · Role  10:12 AM` attribution, and read receipts. Serif message bodies per the typography rule. Opens to the **summary card expanded with the full thread visible underneath** (D6 supplies the card) — the record is never hidden | component | `/frontend-dev` |
| D6 | **Thread summary card.** Renders D4's summary at the top of the thread: each claim is a **tappable citation that scrolls/jumps to its source message** and briefly highlights it; below the claims, **staged action affordances** that open the agent sheet with the request pre-loaded (never mutate inline — [[surface-features]] launcher rule). Collapsible, but expanded by default | component | `/frontend-dev` |
| D7 | **Composer.** Write, send, and optimistic append with a clear failure path if the send does not land. Attach affordance may be stubbed if uploads are deferred — but must not present as working when it is not | component | `/frontend-dev` |
| D8 | **Edit + delete affordances.** Per-message overflow menu offering edit and delete to the author only; an edited message renders an explicit "edited" marker; a deleted message renders a tombstone in place, preserving thread continuity | component | `/frontend-dev` |
| D9 | **Guest + contractor single-thread history.** One conversation, not a thread list, reachable from the Messages nav chip on each landing page; same bubble and composer components as the owner view. (No summary card on the guest/contractor side — the summary is an owner triage tool.) | page | `/frontend-dev` |
| D10 | `tests/messaging.test.ts(x)` — authorship enforcement (a non-author cannot edit or delete), the edited marker, delete-as-tombstone, read-state monotonicity, tokenized thread isolation (a guest token cannot read another thread), thread render coverage, **and the summary invariants: a cache hit fires zero model calls, a new message forces regeneration, every summary claim carries a resolvable citation, and a citation to a tombstoned message degrades to "message removed" rather than breaking** | test | `/test-engineer` |

## Open question for the owner

- **Realtime or refresh?** ~~A true messaging feel implies live delivery…~~ **RESOLVED 2026-08-03 (owner): (a) poll on focus + a light interval.** No new transport, no coupling to the agent SSE channel; a dedicated realtime channel stays a later add if volume ever demands it.

## D1 landed — schema shape (owner-confirmed 2026-08-03, re-frozen at 22 tables)

- `messages` += `sender_ref` (authorship: only the author may edit/delete), `edited_at` (edit stamp; original `created_at` preserved), `deleted_at` (SOFT delete tombstone).
- `message_read_state` (new table) — one row per (conversation, participant); `last_read_message_id` is a monotonic watermark. "Read by X" is derived, not stored per-message.
- `thread_summaries` (new table) — the cache: `claims` (each with `citations` = message ids), `covers_through` (newest-covered message id = the cache key), `generated_at`.
- Table count 20 → **22**; migration pushed to the dev DB; `tests/contracts.test.ts` pins the new columns + tables (47 tests). Seed population of a demo direct thread is done by the thread-query/UI deliverables.

## Commit schedule

1. `docs: add plan + ACs for messaging`
2. `feat(contracts): message lifecycle + summary-cache schema amendment + re-freeze` (D1, after owner checkpoint)
3. `feat(services): message lifecycle, thread queries, cache-keyed thread summary` (D2–D4)
4. `feat(messages): owner thread view, summary card, composer, edit/delete` (D5–D8)
5. `feat(messages): guest + contractor single-thread history` (D9)
6. `test(messaging): lifecycle, authorship, isolation, summary caching` (D10)
7. `chore: update verification status`

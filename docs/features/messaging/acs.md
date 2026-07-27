# Iteration 3 — Messaging — Acceptance Criteria

Branch: `feat/messaging` · Plan: [plan.md](plan.md)

## Contract Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-CON-1 | D1 | `/backend-architect` | Message lifecycle + summary-cache schema | Test run: `npm test` (contract suite) + `npm run db:push` | `messages` carries `edited_at`, `deleted_at`, and per-participant read state; a thread-summary cache stores summary text, citation offsets, and `covers_through` (newest covered message id); migration applies cleanly to the dev DB; seed produces valid rows; contract counts are re-frozen and recorded in `docs/PLAN.md` | | | |

## Functional Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-FN-1 | D2 | `/backend-architect` | Authorship is enforced server-side | Test run: `npm test` | A participant editing or deleting a message they did not author is REJECTED by the service, not merely hidden in the UI; the author's own edit and delete succeed | | | |
| AC-FN-2 | D2 | `/backend-architect` | Edits are never invisible | Test run: `npm test` | Editing stamps `edited_at` and the message can never subsequently present as pristine; the original send timestamp is preserved alongside it | | | |
| AC-FN-3 | D2 | `/backend-architect` | Delete is a tombstone, not erasure | Test run: `npm test` | Deleting sets `deleted_at` and retains the row; the message is absent from rendered body content but still occupies its position in history. No code path hard-deletes a message | | | |
| AC-FN-4 | D2 | `/backend-architect` | Read state is per participant and monotonic | Test run: `npm test` | Marking read advances only the acting participant's state and never regresses; a second mark is idempotent | | | |
| AC-FN-5 | D3 | `/backend-architect` | Tokenized thread isolation | Test run: `npm test` | A guest or contractor token resolves only to its own thread; a token from another booking or contact returns nothing rather than another party's history. Owner thread list returns participant, last message, and unread count | | | |
| AC-FN-6 | D4 | `/backend-architect` | Summary cache hits fire no model call | Test run: `npm test` (mock provider) | With a summary cached and no message newer than `covers_through`, requesting the summary returns the cached text and invokes the model **zero** times; asserted by a mock provider whose call count stays flat across repeated reads | | | |
| AC-FN-7 | D4 | `/backend-architect` | New messages force regeneration | Test run: `npm test` (mock provider) | Appending, editing, or deleting a message so the newest id exceeds `covers_through` causes the next summary request to regenerate (one model call), persist the new text + citations + `covers_through`, and thereafter hit cache again | | | |
| AC-FN-8 | D4 | `/backend-architect` | Every claim cites a resolvable source | Test run: `npm test` | Each summary claim carries a `{message_id, span}` citation resolving to a real message in the thread; a citation whose target has been tombstoned resolves to a "message removed" placeholder rather than a dangling ref or throw | | | |

## UI Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-UI-1 | D5 | `/frontend-dev` | Owner thread renders, summary on top | Browser: `/messages`, capture `ac-ui-1.png` | Thread is present (currently missing entirely): the summary card renders expanded at the top **with the full thread visible underneath** (record never hidden); header with participant, stay dates and unit; day-grouped bubbles with avatar, `Sender · Role  time` attribution, and read receipts; message bodies render serif per the typography rule | | | |
| AC-UI-2 | D6 | `/frontend-dev` | Summary claims jump to source | Browser: tap a summary claim, capture GIF `ac-ui-2.gif` | Tapping a summary claim scrolls to its cited source message and highlights it; the summary's action affordances open the agent sheet with the request staged and mutate nothing inline | | | |
| AC-UI-3 | D7 | `/frontend-dev` | Composing and sending works | Browser: send a message, capture GIF `ac-ui-3.gif` | A typed message sends and appears in the thread; a failed send surfaces an explicit failure state rather than silently dropping. Any stubbed attach affordance does not present as functional | | | |
| AC-UI-4 | D8 | `/frontend-dev` | Edit and delete, author-only | Browser: capture GIF `ac-ui-4.gif` | The overflow menu offers edit and delete on the author's own messages and not on others'; an edited message shows an explicit "edited" marker; a deleted message leaves a tombstone in place | | | |
| AC-UI-5 | D9 | `/frontend-dev` | Guest + contractor single thread | Browser: Messages chip on `/g/<token>` and `/wo/<token>` at 390px, capture `ac-ui-5.png` | Each opens one conversation — not a thread list — using the same bubble and composer components as the owner view, with no horizontal scroll, and no summary card (owner-only tool) | | | |

## Test Coverage Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-TST-1 | D10 | `/test-engineer` | Lifecycle, isolation, and summary caching under test | Test run: `npm test` | Dedicated failing-path assertions for non-author edit, non-author delete, and cross-token thread access; edited-marker, tombstone-retention, and read-monotonicity cases; **and summary caching: a mock-provider assertion that a cache hit fires zero calls, a new message forces one regeneration, and a citation to a tombstoned message degrades gracefully.** DB-touching tests clean up every row they create | | | |

## Regression Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-REG-1 | — | `/devops` | Types stay clean | Test run: `npx tsc --noEmit` | 0 errors | | | |
| AC-REG-2 | — | `/devops` | Lint stays clean | Test run: `npm run lint` | 0 errors, 0 warnings in repo code | | | |
| AC-REG-3 | — | `/devops` | Build + prior suites stay green | Test run: `npm run build && npm test` | Build completes; the schema amendment does not break Track B's service, ingest, or pipe suites, nor the agent-chat transcript path (`kind=agent_chat` is unaffected by `kind=direct` lifecycle changes) | | | |

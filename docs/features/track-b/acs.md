# Track B — Acceptance Criteria

Branch: `feat/track-b` (worktree `../stayops-track-b`) · Plan: [plan.md](plan.md)

> **Status 2026-07-23 — D1–D9 implemented, NOT runtime-verified.** The orca run
> was cut short by a monthly spend limit after W3, so D10–D12 (the service,
> ingest, and pipe suites plus the eval harness) were never written and the
> regression agent never ran.
>
> Every AC-FN row below carries a **CODE-LEVEL ONLY** verdict: an Opus verifier
> traced the invariant through the implementation and confirmed it is enforced
> server-side, but no test executes it. Treat these as "implemented and reviewed",
> **not** as verified. The W4 suites are what turn them green — resume there.

## Functional Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-FN-1 | D1 | `/backend-architect` | Property/unit service + token rotation | Test run: `npm test` (services suite) | CRUD round-trips; `rotateIcalExportToken()` changes the token and old value no longer matches | CODE-LEVEL ONLY — CRUD round-trips present; `rotateIcalExportToken()` overwrites the unique `ical_export_token`, so lookup by the old value returns null (rotation IS revocation). | | |
| AC-FN-2 | D2 | `/backend-architect` | Booking service authority rules | Test run: `npm test` (services suite) | Manual create works for all three kinds (lease requires `monthly_rent_cents`, block forbids guest fields); mutating a `source!=manual` booking's dates/status throws; annotation fields (guest contact, payout) ARE writable on synced rows | CODE-LEVEL ONLY — a Zod discriminated union makes `monthlyRentCents` required on lease and forbids guest fields on block; both mutation paths guard on `source == manual` in a pre-read AND in the UPDATE's WHERE clause; `annotateBooking` deliberately skips that guard so synced rows stay annotatable. | | |
| AC-FN-3 | D3 | `/backend-architect` | Work-order status machine + submit gate | Test run: `npm test` (services suite) | `submitted_for_review` REJECTED while any required step lacks its completion (photo/note/stock per template); accept stamps `accepted_at`; `needs_revision` requires a non-empty note and reopens completions; approve writes the mirrored `expenses` row | CODE-LEVEL ONLY — `submitForReview()` computes requirement gaps and throws before the only write; accept stamps `accepted_at`; `requestChanges()` rejects empty notes and reopens completions; approve inserts the mirrored expenses row. Transitions use status-guarded UPDATEs, so a double transition is impossible. | | |
| AC-FN-4 | D4 | `/backend-architect` | Supporting services | Test run: `npm test` (services suite) | Routine visit logging never creates a work order; maintenance due-computation returns items due within the turnover window; direct-message send creates/appends a `kind=direct` conversation | CODE-LEVEL ONLY — routine visit logging writes no work order; maintenance due-computation filters to the turnover window; direct-message send creates-or-appends a `kind=direct` conversation. | | |
| AC-FN-5 | D5 | `/backend-architect` | Token issue/verify/revoke | Test run: `npm test` (services suite) | Guest token verifies to its booking and fails after expiry; contact token resolves to the contact's own entities only; revoked token fails closed | CODE-LEVEL ONLY — guest and contact tokens verify signature, expiry, and revocation, failing closed on each; contact tokens resolve only to the contact-owned entity set. | | |
| AC-FN-6 | D6 | `/backend-architect` | Calendar sync engine | Test run: `npm test` (ingest suite, fixture .ics) | New event → booking + system turnover (checkout day); removed/cancelled event → booking cancelled + unstarted turnover cancelled, in-progress flagged not cancelled; date change reschedules the unstarted turnover; unchanged feed hash short-circuits; re-run is idempotent | CODE-LEVEL ONLY — UID upsert, `last_hash` short-circuit, idempotent re-run, and all four turnover side-effects are present: create on checkout day, cancel when unstarted, FLAG (not cancel) when in-progress, reschedule on date change. | | |
| AC-FN-7 | D7 | `/backend-architect` | Export feed | Test run: `npm test` (ingest suite) + `curl` the route in dev | Feed is valid iCal containing the unit's confirmed bookings, lease, and block (cancelled excluded); unknown or rotated token → 404 | CODE-LEVEL ONLY — export builds iCal over confirmed bookings, leases, and blocks while excluding cancelled; unknown or rotated tokens 404. The round-trip re-parse assertion is a D11 test that was never written, and no `curl` round trip was performed. | | |
| AC-FN-8 | D7 | `/backend-architect` | Enrichment parser | Test run: `npm test` (ingest suite, email fixtures) | Confirmation email matched via confirmation code/dates/unit attaches guest name/contact + payout; cancellation email flags the booking; same Gmail message id twice → one effect; unmatched email lands in the review bucket, not silently dropped | CODE-LEVEL ONLY — confirmation match attaches guest contact and payout, cancellation flags the booking, a per-Gmail-message-id ledger enforces idempotency, and unmatched mail routes to a review bucket. The parser takes message content as input; live Gmail wiring is M1. | | |
| AC-FN-9 | D8 | `/backend-architect` | Per-surface toolsets + audit | Test run: `npm test` (pipe suite, mock provider) | Each surface exposes ONLY its plan-listed tools; guest access-info tool refuses >24h before check-in; contractor `complete_step` enforces the same requirement gate as the UI; every executed tool produces a `tool_invocations` row with actor + entity refs | CODE-LEVEL ONLY — each surface factory exposes only its plan-listed tools and the surface is chosen server-side, so the model cannot reach another surface's tools; guest access-info enforces the 24h gate; contractor step completion reuses D3's requirement gate; every executed tool writes `tool_invocations`. | | |
| AC-FN-10 | D9 | `/backend-architect` | Transport endpoints | Test run: `npm test` (pipe suite) + dev-server round trip | SSE stream emits protocol-valid envelopes (parse against `serverEnvelopeSchema`); ClientAction validates and routes; upload endpoint enforces `lib/uploads/contract.ts` mime/size and returns `{uploadId,url}` | CODE-LEVEL ONLY — the SSE route builds envelopes against `serverEnvelopeSchema`, ClientAction validates before routing, and the upload endpoint enforces the mime/size contract. No dev-server round trip was performed. | | |

## Test Coverage Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-TST-1 | D10 | `/test-engineer` | Service invariants under test | Test run: `npm test` | The submit-gate rejection, needs_revision note requirement, expense mirror, and synced-immutability cases each have a dedicated failing-path assertion | NOT RUN — D10 never executed (spend limit). `tests/services.test.ts` does not exist. | | |
| AC-TST-2 | D11 | `/test-engineer` | Ingestion invariants under test | Test run: `npm test` | Fixture-driven create/cancel/change/idempotency cases pass; export feed output re-parses as iCal in the test itself | NOT RUN — D11 never executed (spend limit). `tests/ingest.test.ts` and the `.ics` / email fixtures do not exist. | | |
| AC-TST-3 | D12 | `/test-engineer` | Deterministic pipe tests + eval harness | Test run: `npm test`; `npm run evals -- --dry-run` | Mock-provider pipe tests green in CI; `npm run evals` exists, loads the ~12-scenario owner suite, and enforces the confirm-gating invariant scenario class; dry-run validates scenario schemas without model calls | NOT RUN — D12 never executed (spend limit). No pipe suite, no `evals/` directory, no `npm run evals` script, so the confirm-gating invariant is unasserted. | | |

## Regression Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-REG-1 | — | `/devops` | Types stay clean | Test run: `npx tsc --noEmit` | 0 errors | PASS — main thread ran `npx tsc --noEmit` in the worktree, exit 0. | | |
| AC-REG-2 | — | `/devops` | Lint stays clean | Test run: `npm run lint` | 0 errors, 0 warnings in repo code | PASS — `npm run lint` exit 0. | | |
| AC-REG-3 | — | `/devops` | Build + existing suite stay green | Test run: `npm run build && npm test` | Build completes; all pre-existing tests still pass | PARTIAL — `npx vitest run` green (36/36 pre-existing contract + seed tests). `npm run build` was NOT run, and no Track B tests exist yet to add to the suite. | | |

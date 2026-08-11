# /review report — M1 (Owner Surface Live)

**Branch:** `feat/m1-owner-live` (merged `main` via PR #12, `98512c7`)
**Generated:** 2026-08-11 (holistic pre-merge review, general-purpose subagent) + Copilot PR review
**Iterations to reach verified:** M1a + M1b (orca `wf_b51b7a64-add`, D4 re-run standalone) + 3 ad-hoc amendments (rate-types, photos, owner-detail); reviewed once pre-merge.

> **Retrospective note.** M1 ran from a plan-mode file, not the committed Plan→ACs flow, so this report was produced at merge time, not through the normal Phase-4.5 gate. It records the holistic review's verdict + findings and Copilot's inline comments, each with the **outcome** (fixed pre-merge / deferred), so `/retro` can consume it.

## Verdict

**Minor issues** — code and tests are clean; the frozen A2UI catalog (`lib/a2ui/catalog.ts`) is untouched (0 diff); no vacuous/literal-pinning tests. Findings are docs drift (fixed pre-merge) plus one under-documented rehydration risk (deferred, tracked). Merged on headless gates + the D8 live-eval; the human browser walkthrough was not performed (see acs.md).

## Deliverables ↔ Code

| Deliverable | Implementation | Status |
|-------------|----------------|--------|
| D1 — Clerk auth + route protection | `proxy.ts` (`createRouteMatcher` + `auth().protect()`), `app/sign-in/**` | ✓ shipped |
| D2 — portfolio import tool | `lib/portfolio/{schema,importPortfolio}.ts`, `scripts/import-portfolio.ts`, `data/portfolio.example.json` | ✓ shipped |
| D3 — SSE client transport | `components/a2ui/transport/*` | ✓ shipped |
| D4 — owner agent sheet live | `AgentSheetContent.tsx`, `OwnerAgentMount`, `OwnerChrome` (live receipt state) | ✓ shipped |
| D5 — cold-start rehydration | `lib/agent/rehydrate.ts`, `lib/agent/conversation.ts` | ✓ shipped |
| D6 — owner pages off fixtures | `app/(app)/{properties,calendar,jobs}/page.tsx` | ✓ shipped |
| D7 — live calendar-sync golden path | `scripts/calendar-sync-golden-path.ts`, `public/fixtures/calendar/*` | ✓ shipped |
| D8 — live-eval merge gate | `evals/mergeGate.ts`, `evals/run.ts`; guard `tests/agent-tool-schemas.test.ts` | ✓ shipped |
| D9 — verification + docs | `README.md`, `docs/FEATURES.md`, `.env.example`, `docs/PLAN.md` | ✓ shipped |
| D10 — rate-type amendment | `lib/db/schema/properties.ts` (`rateTypeEnum`, `rates` JSONB), `lib/format.ts` | ✓ shipped |
| D11 — listing-photo rehost + dedup | `lib/portfolio/rehostPhotos.ts` (`rehostPhotos` + `rehostLocalPhotos`), `importPortfolio.ts` | ✓ shipped |
| D12 — owner property detail route | `app/(app)/properties/[propertyId]/page.tsx`, `OwnerPropertyCard`/`OwnerUnitCard`, shared `PhotoGrid` | ✓ shipped |

### Code changes not tied to any deliverable

- `lib/agent/conversation.ts` (new) — conversation-identity lookup shared by the pipe's write path and D5's rehydrate read. Justified DRY, not scope creep.
- `components/a2ui/guest/PhotoGrid.tsx` — pure extraction from `ReservationDetailCard` so D12's `OwnerUnitCard` can reuse it; zero behavior change.

## ACs ↔ Tests (spot-check)

No vacuous tests found. `tests/agent-tool-schemas.test.ts` guards the exact regression fixed in `lib/agent/tools/owner.ts` (union→object root schema). `tests/agent-rehydrate.test.ts` runs the real write→read path. `tests/rehostPhotos.test.ts` asserts genuine content-dedup invariants (in-folder + cross-unit). The `owner.ts` flat-schema cast is safe: `bookingService.createManualBooking` re-parses through a `discriminatedUnion` of `strictObject`s.

## Findings (with outcomes)

| # | Severity | Finding | Outcome |
|---|----------|---------|---------|
| 1 | MEDIUM | **Rehydration re-arms a resolved confirm gate.** `lib/agent/rehydrate.ts` seeds any `pending` `a2ui_surfaces` confirm; no write path marks a confirm consumed, so after a reload a re-tap of `create_manual_booking` has no idempotency guard → possible duplicate booking. Documented in-file; mirrors the pre-M1 triageService/NEEDS-YOU behavior. | **DEFERRED (tracked).** Top M1 follow-up: mark the surface consumed on `/api/agent/action` after execution (write-path change, was out of D5 scope). Bounded by single-operator + deliberate re-tap. |
| 2 | LOW | **README/FEATURES drift** — status block still claimed "pre-integration / renders from fixture," which M1 falsified; test count stale (180+). | **FIXED pre-merge** (`939aad9`): README "owner surface live (M1)", 257 tests; FEATURES.md `→ M1` arrows resolved/corrected. |
| 3 | LOW | **README provisioning section** listed owner live-wiring as still deferred. | **FIXED pre-merge** (`939aad9`): owner wiring shipped in M1; guest/contractor → M2/M3, Gmail → M1.1. |
| 4 | LOW | **Seed-invariant suite skips in the default run** (real-only DB), so `npm test` green no longer implies those invariants ran. | **Accepted STOPGAP** (`df63219`, disclosed in CHANGELOG + commit). Durable fix (self-contained seed+assert+teardown) deferred. |

### Copilot inline comments (with outcomes)

| File | Comment | Outcome |
|------|---------|---------|
| `tests/agent-tool-schemas.test.ts` | Async `describe` callback awaits imports before registering `it()` — fragile under Vitest's sync collection. | **FIXED** (`5bb48a6`): toolsets precomputed at module scope via top-level await; `describe` callback now sync. 32 tests still register. |
| `app/(app)/properties/page.tsx` | `listWorkOrders({ scheduledFrom })` unbounded upward while bookings are 1-year-bounded. | **FIXED** (`5bb48a6`): bounded to the same 1-year window (half-open `[scheduledFrom, scheduledTo)`). |

## Inputs for /retro

- **Route:** `/project-manager` → process. **Draft principle:** *An integration milestone gets its committed `docs/features/{feature}/{plan,acs}.md` up front, same as every track/iteration — running from a plan-mode file leaves no ACs paper trail and defers the coverage check. (M1 needed a post-merge retrofit.)*
- **Route:** workflow → `/review` timing. **Draft principle:** *Run `/review` before opening the PR (Phase 4.5 precedes human review), not after. (M1 opened the PR first, then reviewed.)*
- **Route:** `/backend-architect` → `.claude/agents/backend-architect.md`. **Draft principle:** *When a persisted surface can be replayed/rehydrated, a state that represents a completed one-shot action (a resolved confirm) needs a consumed-marker on its execution path, or the replay re-arms it. Ship the write-path transition with the read-path seed, not after.* **Triggered by:** finding 1.
- **Route:** `/test-engineer` → `.claude/agents/test-engineer.md`. **Draft principle:** *A DB-state-coupled invariant suite should self-gate on the specific fixture world it asserts (probe for a seed-only artifact), not just on `DATABASE_URL` — otherwise a legitimately cleaned/real-only DB flips it from "skipped" to "failed."* **Triggered by:** finding 4 / the seed skip-guard.

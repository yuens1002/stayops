# Iteration 2B — Surface Features (owner dashboard, calendar interaction, job detail)

Source: the owner's design review (2026-07-23/24), the items that need real queries, interaction state, or new mutations.
Branch: `feat/surface-features`
Depends on: `feat/design-pass` (Iteration 2A) landing first — this iteration builds on the retired-mono typography, the 1280px/docked-nav shell, and the contractor landing's Recent activity section.

**Scope boundary.** Everything here reads from data Track B already ships; the one new mutation is editing a submitted work order (D10). Messaging is explicitly excluded — see `docs/features/messaging/`. `lib/a2ui/catalog.ts` stays frozen: the dashboard and its tiles are page chrome, not agent-rendered catalog components.

## The load-bearing design rule

**Dashboard tiles are agent launchers, not controls.** Every actionable tile opens the agent sheet with the request staged (tapping "approve & pay $120.00" pre-loads that ask); no tile mutates inline. The moment a tile acts on its own, the product has two competing control surfaces and the "read-only · changes via agent" lock chip on every other page becomes a lie. This is an acceptance criterion (AC-FN-1), not a style preference.

## Execution notes (for the orchestrating session)

- Run via `/agentic-orca`. All four role agents exist under `.claude/agents/`.
- Waves: **W1** D2–D5 (read services, disjoint files) → **W2** D1 + D6 (dashboard shell + shared activity feed component) → **W3** D7–D9 (tiles-as-launchers, calendar interaction, job detail) → **W4** D10 (work-order edit, service + UI) → **W5** D11 (tests).
- Effort: D5/D7/D10 high (event unification, the launcher invariant, the edit window); D2/D8 medium-high; rest medium; verify agents Opus/high.
- Track B's services live in the merged trunk by the time this runs. If Track B is not yet merged to `main`, rebase this branch onto it first — do not re-implement its queries.
- The owner dashboard becomes the `/` route, replacing the T0 scaffold page.

## Deliverables (with spec-role assignment)

| ID | Deliverable | Kind | Owning role |
|----|-------------|------|-------------|
| D1 | **Owner landing route + dashboard shell.** `/` replaces the T0 scaffold. Triage-first order: greeting + portfolio line → **NEEDS YOU** → **TODAY** → **THIS MONTH** → **RECENT ACTIVITY** → nav → composer. Sections collapse gracefully when empty (an empty NEEDS YOU is the good-news state and must read as such, not as a broken tile) | page | `/frontend-dev` |
| D2 | **`lib/services/triageService.ts` — the NEEDS YOU queue.** One query returning everything blocked on the owner, each item carrying the entity ref and the agent request it should stage: work orders in `submitted_for_review`, pending (unexpired) confirm cards, turnovers flagged by sync as in-progress-at-cancellation, and unmatched mail in the enrichment review bucket | resolver | `/backend-architect` |
| D3 | **Today timeline query.** Check-ins, checkouts, and turnover `scheduledAt` for a given date across the portfolio, ordered by time, each linked to its unit and booking | resolver | `/backend-architect` |
| D4 | **Month money summary.** Payouts in (booking `amountCents`, as annotated from Airbnb confirmation emails) versus expenses out (the `expenses` rows mirrored on work-order approval), for a given month. Must state its own basis in the UI — this is recorded payout vs recorded expense, not accounting truth | resolver | `/backend-architect` |
| D5 | **`lib/services/activityService.ts` — unified activity feed.** Merges `tool_invocations` (every executed agent action, with actor + entity refs) with sync and enrichment system events into one reverse-chronological stream, grouped by day. Preserves the actor distinction so the feed can say **you did it / the agent did it for you / the system did it** — that attribution is the point, not decoration. Paginated | resolver | `/backend-architect` |
| D6 | **Activity feed component**, shared by the owner dashboard and the contractor landing (the contractor "Recent activity · <Month>" section shipped static in 2A/D8 — this swaps it to live data). Day-grouped rows with a status dot and actor-aware phrasing | component | `/frontend-dev` |
| D7 | **Tiles as agent launchers.** The mechanism by which a NEEDS YOU row (or any actionable tile) opens the agent sheet with its request pre-staged and its entity in context. One shared affordance, so a future tile cannot accidentally become a direct-mutation control | component | `/frontend-dev` |
| D8 | **Calendar interaction.** Month switcher across a rolling ~12-month window plus a **Today** control; bars and marker dots become **tap-to-reveal** detail (guest first name + last initial, status, guests · nights, total) — a popover, not a hover tooltip, because there is no mouseover on mobile. Dismissible by tap-away and Escape | component | `/frontend-dev` |
| D9 | **Read-only job details.** The work-order detail content currently missing from the jobs surface, on both owner and contractor views, consistent with the 2A row anatomy | component | `/frontend-dev` |
| D10 | **Edit a submitted work order within the due window.** Service rule + UI affordance: a contractor may reopen and revise a `submitted_for_review` work order while it is still before the job's due date/time and has not yet been approved or rejected; outside that window the edit path is refused server-side. Reuses D3's existing submit gate on resubmission — a revised order must still pass every requirement | resolver | `/backend-architect` |
| D11 | `tests/surface-features.test.ts(x)` — triage queue composition, today/month query correctness, activity attribution, the launcher invariant, calendar popover behaviour in jsdom, and the edit-window boundary (inside window allowed, outside refused) | test | `/test-engineer` |

## Explicitly out of scope

- All messaging behaviour → Iteration 3.
- Live guest/contractor chat transport (the M1 SSE swap) — the stub seam stays.
- Any write path other than D10's work-order edit. Approvals, cancellations, and bookings continue to run through the agent.

## Commit schedule

1. `docs: add plan + ACs for surface features`
2. `feat(services): triage queue, today, month summary, activity feed` (D2–D5)
3. `feat(owner): dashboard landing at /` (D1, D6)
4. `feat(surfaces): agent-launcher tiles, calendar interaction, job details` (D7–D9)
5. `feat(workorders): edit a submitted order within the due window` (D10)
6. `test(surface-features): services, launcher invariant, interaction` (D11)
7. `chore: update verification status`

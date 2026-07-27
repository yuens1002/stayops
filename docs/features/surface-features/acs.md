# Iteration 2B — Surface Features — Acceptance Criteria

Branch: `feat/surface-features` · Plan: [plan.md](plan.md)

## Functional Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-FN-1 | D7 | `/frontend-dev` | Tiles launch the agent, never mutate | Code review + test run: `npm test` | No dashboard tile calls a mutating service directly; every actionable tile routes through the shared launcher, which opens the agent sheet with the request staged and the entity in context. A test asserts that activating a NEEDS YOU row produces a staged agent request and **zero** service mutations | | | |
| AC-FN-2 | D2 | `/backend-architect` | Triage queue composition | Test run: `npm test` | The queue returns exactly: `submitted_for_review` work orders, pending non-expired confirms, sync-flagged turnovers, and unmatched enrichment mail. Approved/rejected work orders, expired confirms, and matched mail are absent. Each item carries its entity ref and the request it stages | | | |
| AC-FN-3 | D3 | `/backend-architect` | Today timeline | Test run: `npm test` | For a given date, returns that day's check-ins, checkouts, and scheduled turnovers across the portfolio in time order; a date with no activity returns empty rather than erroring | | | |
| AC-FN-4 | D4 | `/backend-architect` | Month money summary | Test run: `npm test` | In = booking payouts annotated for the month; out = `expenses` rows mirrored from approvals in the month; cancelled bookings are excluded. The rendered figure states its basis (recorded payout vs recorded expense) | | | |
| AC-FN-5 | D5 | `/backend-architect` | Activity feed attribution | Test run: `npm test` | The feed merges `tool_invocations` with sync/enrichment events in reverse-chronological order grouped by day, and each entry resolves to the correct actor class — owner-initiated, agent-executed, or system — with entity refs preserved. Pagination returns stable, non-overlapping pages | | | |
| AC-FN-6 | D10 | `/backend-architect` | Work-order edit window | Test run: `npm test` | A `submitted_for_review` order before its due date/time can be reopened and revised; the same order after the due date/time, or once approved, is refused **server-side**. A revised order must still clear the full submit gate on resubmission — an incomplete required step is rejected exactly as on first submit | | | |

## UI Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-UI-1 | D1 | `/frontend-dev` | Owner dashboard at `/` | Browser: navigate to `/`, capture `ac-ui-1.png` | `/` renders the triage-first dashboard (greeting, NEEDS YOU, TODAY, THIS MONTH, RECENT ACTIVITY, nav, composer) rather than the T0 scaffold, at both 390px and 1280px | | | |
| AC-UI-2 | D1 | `/frontend-dev` | Empty states read as good news | Browser: dashboard with an empty queue, capture `ac-ui-2.png` | With nothing blocked, NEEDS YOU renders a deliberate all-clear state — not a blank box, spinner, or error — and the page still reads as complete | | | |
| AC-UI-3 | D6 | `/frontend-dev` | Activity feed, shared and attributed | Browser: `/` and `/wo/<token>`, capture `ac-ui-3.png` | Both surfaces render the same feed component, day-grouped with status dots; entries visibly distinguish owner-initiated, agent-executed, and system events in their phrasing | | | |
| AC-UI-4 | D8 | `/frontend-dev` | Calendar month switching | Browser: `/calendar`, capture GIF `ac-ui-4.gif` | Month can be changed across a rolling ~12-month window and **Today** returns to the current month; the grid re-renders with the correct bars for each month | | | |
| AC-UI-5 | D8 | `/frontend-dev` | Tap-to-reveal detail | Browser: 390px, tap a booking bar and a marker dot, capture GIF `ac-ui-5.gif` | Both open a popover showing guest first name + last initial, status, guests · nights, and total — reachable by **tap**, with no hover dependency. Tap-away and Escape dismiss it | | | |
| AC-UI-6 | D9 | `/frontend-dev` | Job details visible | Browser: `/jobs` and `/wo/<token>`, capture `ac-ui-6.png` | Work-order detail content renders read-only on both surfaces, consistent with the 2A row anatomy | | | |
| AC-UI-7 | D10 | `/frontend-dev` | Edit affordance is window-aware | Browser: a submitted order inside and outside its window, capture `ac-ui-7.png` | The edit control appears only while the order is genuinely editable; outside the window it is absent or explicitly disabled with the reason — never present-but-failing | | | |

## Test Coverage Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-TST-1 | D11 | `/test-engineer` | Services and invariants under test | Test run: `npm test` | Triage composition, today/month queries, and activity attribution each have dedicated assertions against the seeded DB with full row cleanup; the edit window is tested at both boundaries; the launcher invariant has a failing-path test | | | |

## Regression Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-REG-1 | — | `/devops` | Types stay clean | Test run: `npx tsc --noEmit` | 0 errors | | | |
| AC-REG-2 | — | `/devops` | Lint stays clean | Test run: `npm run lint` | 0 errors, 0 warnings in repo code | | | |
| AC-REG-3 | — | `/devops` | Build + prior suites stay green | Test run: `npm run build && npm test` | Build completes with `/dev/*` still excluded; every Track B, Track F, and design-pass test passes unchanged | | | |

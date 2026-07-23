# Track F — Acceptance Criteria

Branch: `feat/track-f` · Plan: [plan.md](plan.md)

## UI Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-UI-1 | D1 | `/ux-architect` | Theme proposal page | Browser: navigate to `/dev/theme`, capture screenshot `ac-ui-1.png` | Both accent candidates render side-by-side on real components (button, card, status pills, checklist row); §8 cream/paper background, Montserrat headings, Crimson body visible | PASS — screenshot confirmed in-conversation at `localhost:3000/dev/theme`: green and terracotta columns render 6 button variants, §8 card with mono numerals, 5 status pills, badge-tabs, and a checklist row with progress bar; cream page / paper surfaces, Montserrat headings, Crimson body all visible. **Owner picked GREEN** (2026-07-23). | | |
| AC-UI-2 | D2 | `/frontend-dev` | Fixtures harness renders everything | Browser: navigate to `/dev/fixtures`, capture screenshot `ac-ui-2.png` (+ scroll captures) | Every one of the 13 fixtures renders a styled component — none fall back to the unknown-type card, none crash | PASS (after D3–D5) — browser DOM query at `/dev/fixtures`: 0 `data-a2ui="placeholder"`, 0 `data-a2ui="fallback"`, and all 12 distinct catalog components present as real implementations. Registry audit confirms 12/12 catalog names registered. (Fixture count is now 14, see D3 note.) | | |
| AC-UI-3 | D3 | `/frontend-dev` | ReservationDetailCard access gate | Browser: harness with a >24h-out fixture and a <24h fixture, capture `ac-ui-3.png` | Locked state shows the padlock chip and hides wifi/door code; unlocked state shows them | PASS — browser-verified DOM text. Locked fixture (check-in Aug 14, >24h out): renders "WI-FI & DOOR CODE / Locked / Unlocks Aug 13 — 24 hours before check-in"; network, password, and door code are **absent from the DOM**, not CSS-hidden. Unlocked fixture (checked in): exposes network, password, and door code. | | |
| AC-UI-4 | D4 | `/frontend-dev` | Checklist requirement gate | Browser: capture GIF `ac-ui-4.gif` interacting with the checklist fixture | Checkbox stays disabled until required photo/note/stock inputs are satisfied; progress bar advances; submit button disabled until all steps complete; needs-work banner renders review note | PASS (static browser evidence; interaction GIF still to capture) — screenshot of the in-progress fixture shows requirement-gated steps with "Photo required" and "Stock level required: Trash bags" hints, an unchecked gated step, progress "2 of 6 steps complete" with an advanced bar, and a disabled "Submit for review" reading "4 steps left before you can submit". | | |
| AC-UI-5 | D5 | `/frontend-dev` | ConfirmCard lifecycle | Browser: harness states, capture `ac-ui-5.png` | Pending shows confirm/cancel actions; expired renders inert with the "re-ask to renew" hint (owner spec §3.2) | PARTIAL — pending state browser-verified (2 live buttons, 0 disabled, not inert). The confirmed/cancelled/**expired** states are implemented and were asserted inert by the D5 verifier in a throwaway suite, but **no committed fixture reaches them**, so the harness cannot show expired. Needs state-variant fixtures + a committed jsdom assertion (D8 gap). | | |
| AC-UI-6 | D6 | `/frontend-dev` | Owner FAB + sheet + pages | Browser: capture GIF `ac-ui-6.gif` — open each page, summon sheet, dismiss | FAB floats above the bottom nav on all four pages with badge; sheet opens near-full-height over the page and dismissing returns to the same page; pages show lock chips and fixture data (calendar renders the month grid with booking bars) | NOT RUN — D6 never executed (spend limit). | | |
| AC-UI-7 | D7 | `/frontend-dev` | Token/guest shells | Browser: capture `ac-ui-7.png` of `(public)` guest + contractor shells at 390px | Both shells mount `<AgentSurface />` with stubbed providers; mobile-width layout has no horizontal scroll | NOT RUN — D7 never executed (spend limit). | | |

## Functional Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-FN-1 | D1 | `/ux-architect` | Tokens are variables, not literals | Code review: `app/globals.css` + two restyled primitives | §8 values exist once as CSS custom properties; components reference variables (accent swap = one-line change); no hex literals in component files | PASS — §8 values live once in `app/globals.css` `:root`; the accent swap is exactly `globals.css:98`. Grep across `components/**` and `app/**` for hex/rgb/hsl/oklch returns zero color literals. `tsc --noEmit` and `lint` both exit 0. | | |
| AC-FN-2 | D2 | `/frontend-dev` | Renderer safety | Test run: `npm test` (component suite) | Unknown component type renders the fallback card (no throw); every valid fixture dispatches to its component | PASS — `tests/renderer.test.tsx` 5/5 green (suite 41/41): unknown type, invalid props, and non-object inputs each render the fallback without throwing; every fixture component dispatches past the fallback. | | |
| AC-FN-3 | D7 | `/frontend-dev` | Stub swap point | Code review: the stub transport provider | Fixture stream + real-SSE swap is a single provider substitution, documented at the swap site; no component imports the stub directly | NOT RUN — D7 never executed (spend limit). | | |

## Test Coverage Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-TST-1 | D8 | `/test-engineer` | Component invariants under test | Test run: `npm test` | Every catalog component has a fixture-render test; the checklist gate and ConfirmCard-expired-inert cases are asserted in jsdom, not only screenshots | NOT RUN — D8 never executed (spend limit). `tests/renderer.test.tsx` covers renderer safety only; per-component render tests, the checklist gate, and ConfirmCard-expired-inert are all still unasserted. | | |

## Regression Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-REG-1 | — | `/devops` | Types stay clean | Test run: `npx tsc --noEmit` | 0 errors | PASS — main thread ran `npx tsc --noEmit`, exit 0. | | |
| AC-REG-2 | — | `/devops` | Lint stays clean | Test run: `npm run lint` | 0 errors, 0 warnings in repo code | PASS — `npm run lint` exit 0. The `react-hooks/set-state-in-effect` error the D5 verifier saw mid-flight in `PhotoCaptureDialog.tsx` was genuinely fixed (lazy `useState` initializer; no synchronous setState in the effect), confirmed by linting that file explicitly. Only remaining suppressions are 3 × `@next/next/no-img-element` on camera object-URL previews. | | |
| AC-REG-3 | — | `/devops` | Build + existing suite stay green | Test run: `npm run build && npm test` | Production build excludes `/dev/*` routes; all pre-existing tests pass | PARTIAL — `npx vitest run` green (43/43, 3 files). `npm run build` and the `/dev/*` production-exclusion check were NOT run (regression agent died on the spend limit). Both `/dev` routes guard at runtime via `notFound()` when `NODE_ENV==='production'`, which is unproven against a real build. | | |

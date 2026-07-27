# Iteration 2A — Design Pass — Acceptance Criteria

Branch: `feat/design-pass` · Plan: [plan.md](plan.md)

## UI Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-UI-1 | D1 | `/ux-architect` | Mono numerals retired | Browser: `/dev/fixtures` + `/properties`, capture `ac-ui-1.png` | Money (`$165.00`), dates (`7/14 · 4pm`), work-order refs (`WO #482`), and key/value rows all render sans-serif; mono survives only on system/code strings (URLs, tool names like `create_job`) | | | |
| AC-UI-2 | D2 | `/frontend-dev` | Layout at both breakpoints | Browser: capture `ac-ui-2.png` at 390px and 1440px | Mobile: page nav is docked and stays visible while the page scrolls. Desktop: nav sits at the top of the page, not the bottom; content column fills the viewport up to a 1280px cap and no further | | | |
| AC-UI-3 | D3 | `/frontend-dev` | Property card detail | Browser: `/properties`, capture `ac-ui-3.png` | Card shows description, features, amenities, and bed/bath-sleeps config from the schema; the lower-right value carries an explicit label so it cannot be misread as either last activity or next event | | | |
| AC-UI-4 | D4 | `/frontend-dev` | Calendar presentation | Browser: `/calendar`, capture `ac-ui-4.png` | Grid is borderless; unit name + `2BR/1BA` config render serif; guest names show as first name + last initial; bars show the stay period and, where data exists, the per-stay total and per-day rate | | | |
| AC-UI-5 | D5 | `/frontend-dev` | Jobs layout parity | Browser: `/jobs` + `/wo/<token>`, capture `ac-ui-5.png` | Both surfaces match the mock's row anatomy (title, pin+address, config+guests, clock+time, right-aligned badge) with Routines and Completed sections; every badge on the surface uses the same font weight | | | |
| AC-UI-6 | D6 | `/frontend-dev` | Guest card sections + tabs | Browser: harness the guest reservation fixture, capture `ac-ui-6.png` | Description with a working "More" expander, plus FEATURES and AMENITIES chip sections, all render; `Overview / Access / House rules` behave as real tabs — arrow-key navigable with correct `role="tab"`/`aria-selected`, not restyled pills | | | |
| AC-UI-7 | D7 | `/frontend-dev` | Work-order presentation | Browser: `/wo/<token>` checklist, capture `ac-ui-7.png` | Each checklist step shows instruction text beneath its label; stock dropdown chevrons have clearance from the right edge; no label reads "Turnover · cleaning"; property/name and address render as key/value pairs | | | |
| AC-UI-8 | D8 | `/frontend-dev` | Landing pages exist | Browser: `/g/<token>` and `/wo/<token>` at 390px, capture `ac-ui-8.png` | Neither surface drops straight into the chat stream. Guest shows hero, eyebrow, dotted title, serif subtitle, fine print, "My reservation" CTA, Messages chip, composer, footer. Contractor shows dotted title, serif work-hub subtitle, Recent activity, Messages/Calendar/Jobs chips, composer, footer | | | |
| AC-UI-9 | D9 | `/frontend-dev` | Breadcrumb + composer placement | Browser: navigate landing → work order, capture GIF `ac-ui-9.gif` | Drill-down replaces the landing header with `⌂ / Jobs ⌄ / WO #482 ⌄`; the Jobs and WO segments open dropdowns that switch siblings; the composer is present on the landing view and absent on the drill-down | | | |

## Functional Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-FN-1 | D1 | `/ux-architect` | Typography is declarative, not ad-hoc | Code review: `app/globals.css` + three components | Font-face usage is expressed through semantic tokens/utilities named for role (heading/prose/system), not per-component font-family declarations; a future rule change is a token edit, not another sweep. `docs/OWNER-SURFACE-SPEC.md` §8 records that mono-numerals are superseded | | | |
| AC-FN-2 | D2 | `/frontend-dev` | One nav, two placements | Code review: the nav component | Mobile-docked and desktop-top placements are driven by one component with responsive placement — not two duplicated nav implementations | | | |
| AC-FN-3 | D8 | `/frontend-dev` | Landing/stream routing | Code review: the `(public)` shells | Landing is the default view for both tokenized surfaces; entering the chat stream is an explicit transition. The M1 real-SSE swap seam established in Track F D7 still holds — no component imports the fixture stub directly | | | |
| AC-FN-4 | — | `/frontend-dev` | Contracts stay frozen | Code review: `git diff` against `feat/track-f` | Zero changes to `lib/db/schema/*` and `lib/a2ui/catalog.ts`; no color literals introduced in component files (AC-FN-1 of Track F must not regress) | | | |

## Test Coverage Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-TST-1 | D10 | `/test-engineer` | Revisions under test | Test run: `npm test` | Typography sweep asserted (money/date/ref nodes carry no mono treatment); tabs expose correct roles and respond to arrow keys; both landing pages render from fixtures; nav placement asserted at both breakpoints | | | |

## Regression Acceptance Criteria

| AC | Plan ref | Role | What | How | Pass | Agent | QC | Reviewer |
|----|----------|------|------|-----|------|-------|----|----------|
| AC-REG-1 | — | `/devops` | Types stay clean | Test run: `npx tsc --noEmit` | 0 errors | | | |
| AC-REG-2 | — | `/devops` | Lint stays clean | Test run: `npm run lint` | 0 errors, 0 warnings in repo code | | | |
| AC-REG-3 | — | `/devops` | Build + prior suites stay green | Test run: `npm run build && npm test` | Build completes and still excludes `/dev/*` from the production route list; every pre-existing Track F test passes unchanged | | | |

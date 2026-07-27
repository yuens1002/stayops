# Iteration 2A — Design Pass (UI/design revisions)

Source: the owner's design review of the delivered Track F surfaces (2026-07-23/24), walking `localhost:3000` against `docs/SPA chat interface design/` mocks.
Branch: `feat/design-pass`
Predecessor: `feat/track-f` (verified 14/14) — this iteration revises delivered surfaces, it does not reopen Track F's ACs.

**Scope boundary: presentation only.** Everything here renders from data that already exists (fixtures, or fields already on the schema). Anything needing a new query, new interaction state, or new mutation belongs to Iteration 2B (`docs/features/surface-features/`) or Iteration 3 (`docs/features/messaging/`). Contracts stay frozen: no `lib/db/schema/*` change, no `lib/a2ui/catalog.ts` change. Landing pages and dashboards are page chrome, **not** A2UI catalog components, so they need no catalog amendment.

## Execution notes (for the orchestrating session)

- Run via `/agentic-orca`. `.claude/agents/{ux-architect,frontend-dev,test-engineer}.md` all exist.
- **D1 must land before everything else.** Retiring mono numerals touches `app/globals.css` and most components; running it concurrently with D3–D9 guarantees conflicts. Treat it as a serialized wave of one.
- Waves: **W1** D1 (typography, alone) → **W2** D2 (layout shell) → **W3** D3–D7 (per-surface presentation, disjoint files) → **W4** D8–D9 (landing pages + breadcrumb) → **W5** D10 (tests + screenshots).
- Effort: D1/D8 high; D2/D4/D5/D6 medium-high; D3/D7/D9 medium; verify agents Opus/high.
- Screenshot ACs: verify agents capture, the orchestrator confirms images in-conversation.
- Mobile-first at 390px for guest/contractor; owner pages responsive to the new 1280px cap.

## Design decisions already settled (do not relitigate)

- **Accent is GREEN** (owner pick, F1 checkpoint). One line: `app/globals.css` `--accent`.
- **Mono numerals are RETIRED** (owner decision 2026-07-24). Owner spec §8's mono-numeral treatment is superseded. See D1.
- **Money renders with cents** across all surfaces (`$85.00`), via `lib/format.ts`.
- The mock's "Public / Guest / Contractor / Owner" pill switcher is demo chrome, **not** a product element.

## Deliverables (with spec-role assignment)

| ID | Deliverable | Kind | Owning role |
|----|-------------|------|-------------|
| D1 | **Typography rule rollout.** Authoritative usage: **sans-serif** = titles, headers, instructions, steps, badges, table key/value pairs; **serif** = subtitles, prose, body text, message body; **mono** = system output, function calls, code ONLY. Retire §8's mono numerals — money, dates, work-order refs, and key/value rows all become sans. Encode as semantic utilities/tokens in `app/globals.css` so usage is declarative, then sweep every component. Update `docs/OWNER-SURFACE-SPEC.md` §8 to record that mono-numerals are superseded, with the date and rationale | component | `/ux-architect` |
| D2 | **App layout shell.** Content column full-width up to a **1280px** cap (currently over-constrained). Page nav **docked and always visible on mobile** (the bottom nav currently scrolls away), and **relocated to the top of the page at desktop breakpoints**. One nav component driving both placements — not two copies | component | `/frontend-dev` |
| D3 | **Property card enrichment.** Surface the schema fields the card currently omits (description/prose, features, amenities, bed/bath config, sleeps). Replace the ambiguous lower-right status with an explicitly labelled value so it is unmistakably either last activity or the next upcoming event | component | `/frontend-dev` |
| D4 | **Calendar presentation.** Borderless grid (drop the card frame). Unit name + configuration (`2BR/1BA`) in serif. Guest names as first name + last initial (`Priya S.`). Render the stay/lease **period** and, where the data exists, the **per-stay total and per-day rate** on the bars. Static rendering only — month switching and tap-to-reveal detail are 2B | component | `/frontend-dev` |
| D5 | **Jobs surface parity (owner + contractor).** Match the mock's font usage and row layout: title, pin + address, `2BR/1BA` + guest count, clock + time, right-aligned status badge; then Routines with progress bars and status, then a Completed section. Apply a **consistent badge font weight** across the surface | component | `/frontend-dev` |
| D6 | **Guest reservation card.** Add the missing **description** (with a "More" expander), a **FEATURES** chip section, and an **AMENITIES** chip section per the mock. Convert the `Overview / Access / House rules` pill group into real **tabs** (semantics + keyboard behaviour, not just restyled pills) | component | `/frontend-dev` |
| D7 | **Contractor work-order presentation.** Add per-step **instruction text** beneath each checklist step label (this is what the owner's "missing instructions" note meant). Add right padding on the stock-level dropdowns so the chevron clears the edge. Drop the redundant word "cleaning" ("Turnover · cleaning" → "Turnover"). Render property/name and address as **key/value pairs** | component | `/frontend-dev` |
| D8 | **Guest + contractor landing pages.** Per `docs/SPA chat interface design/StayOps Chat (standalone).html`. Guest `/g/<token>`: hero photo, "STAYING, MADE CONVERSATIONAL" eyebrow, dotted sans title, accent rule, serif subtitle, tokenized-link fine print, **My reservation** CTA, Messages nav chip, composer, footer (About · Contact · Terms & privacy, © + RentRunner credit). Contractor `/wo/<token>`: dotted sans title, accent rule, serif italic work-hub subtitle, a **Recent activity** section (static/fixture-fed here; live data is 2B), **Messages · Calendar · Jobs** nav chips, composer, same footer. Both currently drop straight into a scripted chat stream with no landing and no nav | page | `/frontend-dev` |
| D9 | **Contractor drill-down nav.** Breadcrumb replacing the landing header on a work-order view — `⌂ / Jobs ⌄ / WO #482 ⌄` with the Jobs and WO segments as dropdowns for switching siblings. Move the composer so it appears on the **landing view only**, not on every drill-down | page | `/frontend-dev` |
| D10 | `tests/design-pass.test.tsx` + screenshot ACs — typography sweep assertion (no mono class on money/date/ref nodes), nav docking/placement at both breakpoints, tabs keyboard semantics, and fixture-render coverage for the new landing pages | test | `/test-engineer` |

## Open items carried forward (NOT in this iteration)

- Owner landing page/dashboard → 2B (needs live queries).
- Calendar month switcher, "Today", clickable bars/dots → 2B.
- Read-only job details, edit-submitted-work-order → 2B.
- All messaging behaviour → Iteration 3.

## Commit schedule

1. `docs: add plan + ACs for the design pass`
2. `refactor(design): retire mono numerals, encode typography rule` (D1)
3. `feat(layout): 1280px content cap, docked mobile nav, desktop top nav` (D2)
4. `feat(surfaces): property, calendar, jobs, guest card, work-order presentation` (D3–D7)
5. `feat(public): guest + contractor landing pages, nav, breadcrumb` (D8–D9)
6. `test(design-pass): typography, layout, and landing-page coverage` (D10)
7. `chore: update verification status`

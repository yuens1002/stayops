# M1 — Owner Surface Live

Source: `docs/PLAN.md` M-series integration milestones (M1 = owner surface live; "needs Clerk only"). Original working plan lived in a plan-mode file (`~/.claude/plans/iridescent-sleeping-pancake.md`); this is its committed retrofit.
Branch: `feat/m1-owner-live` — **merged to `main` via PR #12 (`98512c7`, 2026-08-11)**.
Depends on: all trunk + tracks + iterations 2A/2B/3 landing first (M1 wires their fixture-backed surfaces to live services).

## Context

Every planned iteration (T0 → messaging) is built, verified, and merged to `main` — but entirely against **fixtures, a seeded DB, and a mock model**. M1 is the first integration milestone: take the **owner surface live** end-to-end. Per `docs/PLAN.md`, M1 is scoped to the owner only; the contractor surface (photos → Blob) is M2 and the guest concierge is M3.

The server side was already production-ready — the `/api/agent/[surface]` SSE endpoint, the pipe (`streamText` over the AI Gateway), the per-surface toolsets calling real services, the audit trail, and confirm-surface persistence were all built and DB-wired. They were blocked only on **credentials** and on the **owner client being a stub**. M1 wires all of that live and gates on the owner golden path + a live-model eval.

**Decisions locked (this milestone):**
- **Start empty** under real auth, populated by a **CLI portfolio import tool** (JSON) — double-duty for real data *and* a test run. No fictional hardcoded seed for the portfolio.
- **Defer live Gmail enrichment** to a small M1.1 follow-on (M1's calendar goes live via test iCal feeds; enrichment isn't gated on Google OAuth).
- **Accept turn-end prose** for assistant text (receipts + confirm cards already stream live); token-by-token streaming is a later protocol amendment, out of M1.
- **Defer owner photo uploads/Blob** to M2 (the owner doesn't upload photos; the contractor does). NB: an owner-side *listing-photo rehost at import* was added ad-hoc under this branch — see D11 — which is a different concern from contractor photo capture.

## Provisioning prerequisite (owner's account work — gated M1)

1. **Clerk** dev-instance app → `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` + `CLERK_SECRET_KEY`.
2. **Neon** Postgres via the Vercel↔Neon integration → `DATABASE_URL`.
3. **AI Gateway** → `AI_GATEWAY_API_KEY` (optional `AGENT_MODEL_ID`, defaults to `anthropic/claude-sonnet-5`).

(Gmail OAuth → M1.1 · Blob → provisioned mid-M1 for D11 listing rehost, contractor uploads → M2 · xAI/Google Voice → later.) All three were provisioned + validated before the live work (a live `generateText` returned "ok" on `anthropic/claude-sonnet-5`).

## Deliverables (with spec-role assignment)

| ID | Deliverable | Kind | Owning role |
|----|-------------|------|-------------|
| D1 | **Clerk auth: sign-in + route protection.** `createRouteMatcher` for the `(app)` group + `auth().protect()` in `proxy.ts` (was `clerkMiddleware()` attach-only); a `/sign-in` route (Clerk `<SignIn/>`); `<ClerkProvider>` mounts once keys are set. | page + config | `/backend-architect` |
| D2 | **Portfolio import tool.** `lib/portfolio/importPortfolio.ts` — a reusable importer over a Zod schema (property → units[] with `ref`, config, rates, access info, house rules/manual, `icalImportUrl`; optional contacts[]), upserting **idempotently by natural key** via direct schema writes + service reads + one `calendar_feeds` row per unit. Thin CLI `scripts/import-portfolio.ts` (`npm run import`). Ships `data/portfolio.example.json` (committed test world w/ test `.ics` URLs); `data/portfolio.json` gitignored (real portfolio). | resolver + script | `/backend-architect` |
| D3 | **SSE client transport.** `SseTransportProvider` (`components/a2ui/transport/`) — POST a turn, parse `event: a2ui.*` SSE frames into the existing `TransportState`/`useTransport()` seam (drop-in shape of `FixtureStreamProvider`). Reusable: M1 wires it to the owner sheet; M2/M3 swap it in at `AgentSurface.tsx` for the public surfaces. | component | `/frontend-dev` |
| D4 | **Owner agent sheet live.** Refactor `AgentSheetContent.tsx` from presentational-fixture to a live client: a real composer that POSTs turns to `/api/agent/owner` via D3's transport and renders streamed envelopes (message bubbles + `ToolReceipt` + `ConfirmCard`); confirm actions POST `/api/agent/action`; a launched `stagedRequest` pre-fills + sends. Wire `OwnerChrome` FAB badge + receipt-peek to live receipt state. Paperclip stays disabled (Blob → M2). | component | `/frontend-dev` |
| D5 | **Cold-start rehydration.** On sheet open, load the owner's `agent_chat` transcript + persisted `a2ui_surfaces` (pending confirms) and seed `TransportState` before the first live turn (`lib/agent/rehydrate.ts` + `conversation.ts`). Proves "state rehydrates from Postgres" (M1 golden path). | resolver + component | `/backend-architect` |
| D6 | **Owner pages off fixtures → live services.** Repoint `app/(app)/{properties,calendar,jobs}/page.tsx` from `owner-chrome/fixtures.ts` to live reads: `propertyService`; calendar → `bookingService.listBookingsInRange`; jobs → `workOrderService` + `routineService`. | page | `/frontend-dev` |
| D7 | **Live calendar-sync golden path.** With a unit's `calendar_feeds` row imported (D2), the sync cron fetches a **test `.ics`** → bookings + auto-turnovers on the live calendar/jobs pages; the export feed serves the unit's events. Manual trigger/runbook (`npm run golden:calendar-sync`) for the demo. | job | `/backend-architect` |
| D8 | **Owner-surface live eval (merge gate).** A live-model mode in `evals/` (real AI Gateway, not the mock) running the golden owner suite; the **confirm-gating invariant** must hold and the suite must pass at threshold. M1's merge gate per PLAN.md. | test | `/test-engineer` |
| D9 | **Verification + docs.** E2E golden-path run + regression; update `.env.example` guidance, README status ("owner surface live"), FEATURES.md, and the M1 provisioning runbook. | test + docs | `/devops` |
| D10 | **Rate-type amendment (ad-hoc).** `units.base_nightly_rate_cents` → a typed JSONB `rates: UnitRate[]` collection (`{rateType: per_night\|per_month, amountCents}`, 0–2 per unit, ≤1 per type) — a unit can be priced nightly, monthly, or both. `rateTypeEnum`; `lib/format.ts` `formatRate`/`primaryRate`. Frozen A2UI catalog untouched. | contract | `/backend-architect` |
| D11 | **Listing-photo rehost (ad-hoc).** `units.photos: UnitPhoto[]` (StayOps-owned Blob URLs). Import-time rehost: `rehostPhotos` (remote source URLs) + `rehostLocalPhotos` (local `photoDir` folders, **SHA-256 content-addressed + deduped** so a shot shared across room folders uploads once). Guarded on `BLOB_READ_WRITE_TOKEN`; import still succeeds without it. | contract + resolver | `/backend-architect` |
| D12 | **Owner property detail route (ad-hoc).** `/properties/[propertyId]` — property header + one per-unit card (cover photo, config, own rate, full description, features/amenities chips, house rules, photo grid), list→detail mirroring the public booking surfaces. Reuses existing primitives; no frozen-catalog change. | page | `/frontend-dev` |

## Explicitly out of M1

Live Gmail enrichment (→ M1.1) · token-by-token assistant streaming (later protocol amendment) · contractor photo *capture* uploads / Blob (→ M2) · guest & contractor live transport (→ M2/M3, reuse D3's `SseTransportProvider`) · any backfill of the fictional demo seed.

## Notable reuse (didn't rebuild)

- SSE endpoint + pipe + tools + audit: `app/api/agent/[surface]/route.ts`, `app/api/agent/action/route.ts`, `lib/agent/{transport,pipe,caller}.ts`, `lib/agent/tools/*` — built, DB-wired, blocked only on credentials.
- Transport seam: `components/a2ui/transport/TransportContext.tsx` — D3 publishes into it; the owner sheet (D4) consumes it.
- Owner resolution: `lib/auth/ownerRef.ts` + `lib/agent/caller.ts` return the real Clerk id once middleware runs.
- Services for D6/D7: `lib/services/{property,booking,workOrder,routine}Service.ts`; sync: `lib/ingest/calendarSync.ts` + the cron route.

## Verification (end-to-end golden path)

1. **Provisioning smoke:** with the four env vars set, `next build` + boot; `proxy.ts` gates `(app)`, unauthenticated `/` → sign-in.
2. **Onboard:** sign in → `npm run import -- --file data/portfolio.example.json` → properties/units appear on the live (D6) pages, empty of bookings.
3. **Live agent turn:** open the sheet, send a real ask → a live-model response streams a `ToolReceipt` + a gated action → a `ConfirmCard`; approving POSTs `/api/agent/action` and executes; a `tool_invocations` row is written.
4. **Live calendar sync:** run the sync cron against the imported unit's test `.ics` → bookings + a system turnover appear on the live pages; the export feed re-parses.
5. **Cold start:** reload → the sheet rehydrates the transcript + any pending confirm from Postgres.
6. **Merge gate:** `npm run evals` (live mode) passes at threshold with the confirm-gating invariant holding.
7. **Regression:** `npx tsc --noEmit` 0, `npm run lint` 0, `npm run build`, `npx vitest run` green.

## What actually happened (post-hoc)

- Built as **M1a** (`8017d48`: D1/D2/D3/D6) + **M1b** (`67c10c0`: D5/D7/D8, via orca `wf_b51b7a64-add`; D4 re-run standalone after a one-off agent glitch). Ad-hoc amendments layered on: **D10** (`d28fda9`), **D11** (`f2f370b` remote + `7934862` local-dedup), **D12** (`24d3cf2`).
- **D8 caught a real latent bug**: `create_manual_booking` used a `z.discriminatedUnion` input schema the AI Gateway rejects (`input_schema.type: Field required`) — would have failed every live owner turn. Flattened to a root `z.object` + `tests/agent-tool-schemas.test.ts` guard.
- **Pre-merge (PR #12):** a seed-test skip-guard for the real-only DB, Copilot review (2 inline comments fixed, `5bb48a6`), a holistic review (`review.md`, verdict *minor issues*), and the D9 docs update (`939aad9`). Version `0.1.7 → 0.1.8`. Gates: tsc 0, lint 0, vitest 257 passed / 4 skipped, build green.
- **NOT done:** the human browser golden-path walkthrough (Verification steps 2/3/5 above need the owner's Clerk sign-in). M1 merged on the headless gates + the D8 live-eval instead; the walkthrough remains a deferred owner action. See `acs.md` for which ACs this leaves at code/headless proof only.

## Retrofit note

M1 ran from a plan-mode file, not this committed `docs/features/{feature}/{plan,acs}.md` structure the other iterations use. This dir is a **post-merge retrofit** so M1 carries the same paper trail; the `acs.md` verification header says so, and its Pass cells cite the evidence that actually exists. M2+ adopt this structure up front.

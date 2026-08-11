# Feature Index

The **feature lens** over our iteration-shaped plans. Each `docs/features/<name>/` dir is an **iteration** (a unit of work — a branch, one plan.md + acs.md, one Gate-1 coverage check), not a durable feature. This index is the other axis: each durable **feature** and every iteration (“session”) that built or revised it, with its ACs.

> **Read this to answer:** “What is feature X, which iterations carried it out, and where are its ACs?”
> **Maintenance:** hand-maintained. Every iteration updates the rows it touches when its ACs verify. The iteration plan/ACs stay the source of truth for *what* was built; this is the map.

## Iterations (“sessions”)

| Key | Iteration dir | Branch | Status |
|-----|---------------|--------|--------|
| T1 | `t1-contracts` | (merged) | verified |
| T1a | `t1a-contract-amendment` | (merged) | verified |
| B | `track-b` | (merged to main) | verified |
| F | `track-f` | (merged to main) | verified |
| 2A | `design-pass` | `feat/design-pass` | verified — **not yet merged** |
| 2B | `surface-features` | (merged pending) | verified |
| 3 | `messaging` | (merged pending) | verified |

Status vocabulary: **verified** (ACs pass) · **partial** (some ACs pass; rest deferred) · **planned** (plan + ACs written, not built).

## Contracts & data model

| Feature | Iterations (deliverables) | AC docs | Status |
|---------|---------------------------|---------|--------|
| Domain schema (Drizzle/Neon) | T1 (full schema) → T1a (ingestion rework, commerce dropped) → 2A (space-detail: units/properties += description/features/amenities/bed/bath) | t1-contracts, t1a-contract-amendment, design-pass | verified; frozen, amended twice — 20 tables |
| A2UI protocol + catalog | T1 (protocol + 16 components) → T1a (−4 components) → 2A (reservationDetailCardProps +5 fields) | t1-contracts, t1a-contract-amendment, design-pass | verified; frozen at **12 components** |
| Fixtures | T1 → T1a → F (renderer harness) → 2A (confirm-state + space fields) | t1-contracts, track-f, design-pass | verified; 17 fixtures |

## Backend (services, ingestion, agent) — Track B

| Feature | Iterations (deliverables) | AC docs | Status |
|---------|---------------------------|---------|--------|
| Domain services (property, booking, work-order, contact, routine, maintenance, expense, message) | B (D1–D4) | track-b | verified |
| Signed tokens (guest sessions, contact tokens) | B (D5) | track-b | verified |
| Two-way calendar sync (import + turnover side-effects) | B (D6) | track-b | verified |
| iCal export feed | B (D7) | track-b | verified |
| Airbnb email enrichment | B (D7) | track-b | verified (committed fixtures; **live Gmail → M1.1**) |
| Agent pipe + per-surface toolsets + audit | B (D8) | track-b | verified |
| Transport endpoints (SSE, ClientAction, uploads) | B (D9) | track-b | verified (**live via M1**: owner-sheet SSE round trip; public-surface swap → M2/M3) |
| Eval harness (golden owner suite, confirm-gating) | B (D12) | track-b | verified (dry-run + **live-model merge gate shipped in M1**) |

## Design system & rendering

| Feature | Iterations (deliverables) | AC docs | Status |
|---------|---------------------------|---------|--------|
| Theme / design tokens (green accent, §8 palette) | F (D1) → 2A (D1: typography rule, mono numerals retired) | track-f, design-pass | verified |
| Typography rule (sans/serif/mono roles) | 2A (D1) | design-pass | verified |
| A2UI renderer + `/dev/fixtures` harness | F (D2) | track-f | verified |
| Formatters (`lib/format.ts`) | F (D5 consolidation) → 2A (cleanup + `formatBedBath`, shared `ChipSection`) | track-f, design-pass | verified |

## Catalog components

| Feature | Iterations (deliverables) | AC docs | Status |
|---------|---------------------------|---------|--------|
| Guest components (BookingSummary, HouseRules, GuestSession, WorkOrderRequestConfirmation) | F (D3) | track-f | verified |
| Reservation card (guest) | F (D3) → 2A (D6 tabs + space-detail amendment: description/features/amenities) | track-f, design-pass | verified |
| Contractor components (WorkOrderCard, JobDetails, WorkOrderChecklist) | F (D4) → 2A (D5 card parity, D7 checklist instructions/dropdown/wording) | track-f, design-pass | verified |
| Owner/shared components (ToolReceipt, ConfirmCard, BookingCalendar, BookingsIndexList) | F (D5) | track-f | verified |

## Owner surface

| Feature | Iterations (deliverables) | AC docs | Status |
|---------|---------------------------|---------|--------|
| Owner chrome (FAB, agent sheet, nav) | F (D6) → 2A (D2: docked-mobile / top-desktop nav, 1280px cap) | track-f, design-pass | verified |
| Properties page | F (D6) → 2A (D3: enrichment + labeled status) → M1 (live reads + list→detail) | track-f, design-pass, m1-owner-live | verified (**M1: live db-backed reads**; list card → per-unit detail route) |
| Calendar surface | F (D6 timeline) → 2A (D4: borderless, rates, names) → 2B (D8: month switch + tap-to-reveal) | track-f, design-pass, surface-features | verified |
| Jobs surface | F (D6) → 2A (D5: row parity) → 2B (D9: read-only job details) | track-f, design-pass, surface-features | verified |
| Owner landing dashboard (triage-first) | 2B (D1–D7: NEEDS YOU / TODAY / THIS MONTH / RECENT ACTIVITY) | surface-features | verified (real seeded data; tiles are agent launchers) |
| Edit submitted work order (in due window) | 2B (D10) | surface-features | verified (server rule + window-aware affordance; live reopen → M1) |

## Public surfaces (token-gated)

| Feature | Iterations (deliverables) | AC docs | Status |
|---------|---------------------------|---------|--------|
| `(public)`/`(app)` shells + AgentSurface stub transport | F (D7) → 2A (D8: landing as default view) | track-f, design-pass | verified (owner sheet on live SSE via **M1**; public-surface swap reuses the M1/D3 transport → **M2/M3**) |
| Guest landing page | 2A (D8) | design-pass | verified |
| Contractor landing page + breadcrumb nav | 2A (D8–D9) | design-pass | verified |

## Domain features

| Feature | Iterations (deliverables) | AC docs | Status |
|---------|---------------------------|---------|--------|
| Contractor checklist (submit gate, photo evidence) | F (D4) → 2A (D7 instructions) [gate enforced in B/D3] | track-f, design-pass, track-b | verified |
| Guest concierge (24h access gate) | F (D3) [gate in B/D8] | track-f, track-b | verified |
| Messaging | B (`messageService` — append/read only) → 3 (schema amendment: edit/soft-delete/read-state + cache-keyed AI summary with citations) | track-b, messaging | verified — owner + guest/contractor threads, lifecycle, cache-keyed summary; live transport → M1 |

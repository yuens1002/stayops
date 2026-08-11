# Owner Surface — UI Punch List

**Status:** living backlog — *to be continued*. Captured for a dedicated UI iteration down the road, **not** being fixed inline.
**North star:** the owner surface should mirror the **public booking surfaces** as mocked, so the owner sees their listings the way guests will.
**Design references:** `docs/SPA chat interface design/` — `StayOps Chat.dc.html` (`PropertyListCard` :584, `PropertyGroupCard` :611, `PropertyCard` :430), `StayOps Public Pages.dc.html`, `OWNER-SURFACE-SPEC.md`.

---

## 1. Owner Properties surface — match the public mocks

Touch points: `app/(app)/properties/page.tsx`, `app/(app)/properties/[propertyId]/page.tsx`, `components/a2ui/owner-chrome/{OwnerPropertyCard,OwnerUnitCard}.tsx`, `components/a2ui/guest/{ExpandableDescription,PhotoGrid,CoverPhoto}.tsx`, `components/a2ui/ChipSection.tsx`.

- [ ] **Missing nav tabs.** Add the public `PropertyCard`'s nav pills (Photos / Location / House rules …) to the unit detail card. Today `OwnerUnitCard` renders flat stacked sections. (Reviews pill likely N/A for the owner — confirm.)
- [ ] **Group photos by space.** Photos should be grouped into distinct areas — kitchen, exterior, bath, bedroom, living, etc. — not one flat grid. ⚠️ **Data dependency:** photos are stored as flat `{url, alt?}` with no space/category; the scrape dropped Airbnb's photo-tour grouping. Needs a per-photo category (schema/import change) or a re-capture that preserves Airbnb's groups.
- [ ] **Description sub-headings.** Render the description's sections ("The space", "Guest access", "Other things to note") as sub-headings instead of one wall of prose. (Descriptions already contain these section labels as text — parse/format them.)
- [ ] **Missing city + state on the property list card.** Add a location eyebrow (e.g. `SEATTLE, WA`) to `OwnerPropertyCard`, matching the public `PropertyListCard` eyebrow. Currently only the full street address shows on the detail, nothing on the list card.
- [ ] **"More" toggle is broken.** The "More" CTA should not break awkwardly off the "…" ellipsis, and should be a proper **link button**. Fix in `ExpandableDescription`.
- [ ] **Amenities in sections.** Break the flat amenities list into categorized sections (Bathroom, Bedroom & laundry, Kitchen, Safety, etc.), like the Airbnb amenities modal. ⚠️ **Data dependency:** amenities were scraped flat (category headers dropped); needs categorization or a re-capture preserving Airbnb's groups.

## 2. Per-property management view (read-only) — spec §5.1

Spec §5.1: property detail should show "units, upcoming bookings, **linked checklist templates**, add-on catalog." Today `/properties/[propertyId]` shows units only, and `/jobs` lists work-orders/routines **globally**, not per property. The owner needs a single read-only visual of ALL management items for a given property.

Touch points: `app/(app)/properties/[propertyId]/page.tsx`, `app/(app)/jobs/page.tsx`, services `workOrderService` / `routineService` / workflow-template + maintenance-schedule reads.

- [ ] **Jobs / work orders per property** — turnovers (auto-created on checkout) + maintenance jobs, surfaced on the property detail (and/or a per-property filter on `/jobs`).
- [ ] **Turnover checklist / chores** — render the steps of the linked checklist template ("Standard Turnover Clean") so the owner can see the chores a turnover will contain. Templates are currently **global** (1 exists) with **no UI to view their steps**; spec wants them shown as linked-per-property.
- [ ] **Maintenance schedule per property** — the `maintenance_schedules` rows for the property's units.
- [ ] **Routines per property** — routine series (pool, landscaping…) with cadence + `n of m visits` progress + monthly cost (spec §5.3). `/jobs` shows routines globally; property detail shows none.
- [ ] **Add-on catalog per property** (spec §5.1) — if/when modeled.

⚠️ **Data vs. UI — both needed.** Most of this is EMPTY on the real portfolio today (0 bookings → 0 turnovers; 0 routines/maintenance). The **data** populates when the calendar sync runs against the imported Airbnb feeds (→ bookings → auto-turnovers) and when the owner creates routines/maintenance/templates via the agent. The **UI** (this per-property visual) is a separate build. "No jobs to see" right now is the empty-data case, not a broken page.

## 3. Global / cross-surface

- [ ] **Center top nav on desktop.** Nav items should be centered in desktop viewports (currently left/edge-aligned at desktop width).
- [ ] **Body text: larger + higher contrast.** Increase body font size and color contrast for readability (owner surface reads small/low-contrast).
- [ ] **Componentize the prompt input.** Extract a single shared prompt/composer input component used across ALL surfaces (owner agent sheet, guest concierge, contractor) instead of per-surface composers.

## 4. To be continued

_(Owner to append further items.)_

---

### Notes for the implementer

- The public `PropertyCard`/`GroupCard`/`ListCard` are **design mocks, not built catalog components** — this is a bespoke owner-page effort reusing primitives (`CoverPhoto`, `ExpandableDescription`, `ChipSection`, `PhotoGrid`), no frozen A2UI catalog change (same footing as the current owner Properties build, commit `24d3cf2`).
- Two items (photos-by-space, amenities-in-sections) carry a **data dependency** — decide the categorization source (re-scrape preserving Airbnb groups vs. a manual/derived taxonomy) before the UI work, since both need structured input the current flat data lacks.
- Owner surface is **mobile-first**; validate every change at ~430px, then desktop.

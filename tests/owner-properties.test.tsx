/**
 * Owner Properties list→detail flow (M1 enhancement 2026-08-10; owner spec §5.1).
 *
 * The three gaps this enhancement closed, asserted in jsdom against the REAL
 * components (no restyled markup):
 *
 *   1. The list card is a LINK into the property detail — the whole card is the
 *      tap target `a[href="/properties/<id>"]` — and renders the property hero
 *      photo (its first unit's first photo, since `properties` has no photos).
 *   2. The detail route renders EACH rentable unit as its own card carrying the
 *      unit's OWN photo (url present in the output), its FULL "About this space"
 *      description (not the short property summary), and its OWN per-unit rate —
 *      a monthly-only unit exercises `primaryRate`'s per_month fallback.
 *
 * The detail page is an async server component; it's awaited to a React element
 * and rendered, with `propertyService` / `next/link` / `next/navigation` mocked
 * (the design-pass suite's pattern) so no DB or App Router provider is needed.
 *
 * @vitest-environment jsdom
 */
import type { ReactNode } from "react";

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: ReactNode;
    href: string | { toString(): string };
  } & Record<string, unknown>) => (
    <a href={typeof href === "string" ? href : String(href)} {...rest}>
      {children}
    </a>
  ),
}));

const { getPropertyMock, listUnitsMock } = vi.hoisted(() => ({
  getPropertyMock: vi.fn(),
  listUnitsMock: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("notFound() was called");
  }),
}));
vi.mock("@/lib/services/propertyService", () => ({
  getProperty: getPropertyMock,
  listUnits: listUnitsMock,
}));

import PropertyDetailPage from "@/app/(app)/properties/[propertyId]/page";
import { OwnerPropertyCard } from "@/components/a2ui/owner-chrome/OwnerPropertyCard";
import type { OwnerProperty } from "@/components/a2ui/owner-chrome/fixtures";
import type { Unit } from "@/lib/services/propertyService";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// A valid uuid so the page's uuid guard passes and it reaches the service reads.
const PROPERTY_ID = "5eed0000-0000-4000-8000-000000000042";
const UNIT_ID = "5eed0000-0000-4000-8000-000000000512";
const HERO_URL = "https://blob.stayops.app/unit-photos/sofi/hero-1.jpg";
const SECOND_URL = "https://blob.stayops.app/unit-photos/sofi/detail-2.jpg";
const FULL_DESCRIPTION =
  "A light-filled corner unit with restored oak floors, a walk-out garden, and a reading nook under the bay window — steps from the Metro.";

/** A fully-typed unit row (schema `units.$inferSelect`), overridable per test. */
function makeUnit(overrides: Partial<Unit> = {}): Unit {
  return {
    id: UNIT_ID,
    propertyId: PROPERTY_ID,
    label: "Sofi",
    unitType: "private_room",
    // Monthly-only — exercises primaryRate's per_month fallback ("$4,200.00/month").
    rates: [{ rateType: "per_month", amountCents: 420000 }],
    photos: [
      { url: HERO_URL, alt: "Sofi living room" },
      { url: SECOND_URL },
    ],
    maxGuests: 2,
    description: FULL_DESCRIPTION,
    features: ["Garden access", "Bay window"],
    amenities: ["Fast wifi", "Full kitchen"],
    bedrooms: 1,
    bathrooms: 1,
    houseRules: "No smoking. Quiet hours 10pm-8am.",
    status: "active",
    wifiNetwork: null,
    wifiPassword: null,
    doorCode: null,
    houseManual: null,
    cancellationPolicy: null,
    icalExportToken: "5eed0000-0000-4000-8000-0000000009ab",
    createdAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. The list card links into the property detail + renders the hero photo
// ---------------------------------------------------------------------------

describe("OwnerPropertyCard: the list card is a link into /properties/<id>", () => {
  const property: OwnerProperty = {
    id: PROPERTY_ID,
    name: "Silver Spring",
    status: "active",
    address: "812 Fenton St, Silver Spring, MD 20910",
    typeSummary: "2 units",
    config: { bedrooms: 2, bathrooms: 2, sleeps: 4 },
    heroPhoto: { url: HERO_URL, alt: "Silver Spring hero" },
    fromRate: { rateType: "per_month", amountCents: 420000 },
  };

  it("wraps the whole card in an anchor to the property detail route", () => {
    const { container } = render(<OwnerPropertyCard property={property} />);
    const link = container.querySelector(`a[href="/properties/${PROPERTY_ID}"]`);
    expect(
      link,
      "the property card must be a link into /properties/<id>",
    ).not.toBeNull();
    // The card body lives inside the link (the whole card is the tap target).
    expect(
      link!.querySelector(`[data-owner-property="${PROPERTY_ID}"]`),
      "the card is the link's content, not a sibling",
    ).not.toBeNull();
  });

  it("renders the property hero photo (derived from its first unit's photo)", () => {
    const { container } = render(<OwnerPropertyCard property={property} />);
    expect(
      container.querySelector(`img[src="${HERO_URL}"]`),
      "the hero photo url must appear in the card output",
    ).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 2. The detail route renders each unit's photo + full description + own rate
// ---------------------------------------------------------------------------

describe("Property detail route: per-unit photo, full description, own rate", () => {
  async function renderDetail(units: Unit[]) {
    getPropertyMock.mockResolvedValue({
      id: PROPERTY_ID,
      name: "Silver Spring",
      address: "812 Fenton St, Silver Spring, MD 20910",
      description: "A pair of restored units a block from the Metro.",
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    listUnitsMock.mockResolvedValue(units);
    const ui = await PropertyDetailPage({
      params: Promise.resolve({ propertyId: PROPERTY_ID }),
    });
    return render(ui);
  }

  it("renders the unit's own photo, full description, and per-unit monthly rate", async () => {
    const { container } = await renderDetail([makeUnit()]);

    // The unit card exists and carries the unit's OWN photo (url in output).
    const card = container.querySelector(`[data-owner-unit="${UNIT_ID}"]`);
    expect(card, "the detail page renders a card per rentable unit").not.toBeNull();
    expect(
      container.querySelector(`img[src="${HERO_URL}"]`),
      "the unit's cover photo url must appear",
    ).not.toBeNull();
    expect(
      container.querySelector(`img[src="${SECOND_URL}"]`),
      "every unit photo renders in the strip, not just the cover",
    ).not.toBeNull();

    const text = container.textContent ?? "";
    // The unit's FULL description — not a short property-level summary.
    expect(text, "the unit's full 'About this space' description must render").toContain(
      FULL_DESCRIPTION,
    );
    // The unit's OWN rate, via primaryRate's per_month fallback.
    expect(text, "the unit's own per-month rate must render").toContain(
      "$4,200.00/month",
    );
  });

  it("renders one card per rentable unit for a multi-unit property", async () => {
    const sofi = makeUnit({ id: UNIT_ID, label: "Sofi" });
    const louisId = "5eed0000-0000-4000-8000-000000000513";
    const louis = makeUnit({
      id: louisId,
      label: "Louis",
      rates: [{ rateType: "per_night", amountCents: 18500 }],
      photos: [{ url: "https://blob.stayops.app/unit-photos/louis/hero.jpg" }],
    });
    const { container } = await renderDetail([sofi, louis]);

    expect(container.querySelector(`[data-owner-unit="${UNIT_ID}"]`)).not.toBeNull();
    expect(container.querySelector(`[data-owner-unit="${louisId}"]`)).not.toBeNull();
    // Louis is nightly — its own rate, distinct from Sofi's monthly one.
    expect(container.textContent ?? "").toContain("$185.00/night");
  });
});

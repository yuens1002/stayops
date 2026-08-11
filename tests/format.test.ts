/**
 * Unit tests for the typed-rate presentation helpers (contract amendment
 * 2026-08-07). Pure functions — no DB, run offline. formatRate renders the
 * period suffix; primaryRate picks the headline rate for "from $X" summaries
 * and tolerates a unit with 0 rates.
 */
import { describe, expect, it } from "vitest";

import type { UnitRate } from "@/lib/db/schema";
import { formatRate, primaryRate } from "@/lib/format";

describe("formatRate", () => {
  it("renders a per_night rate with a /night suffix", () => {
    expect(formatRate({ rateType: "per_night", amountCents: 8000 })).toBe(
      "$80.00/night",
    );
  });

  it("renders a per_month rate with a /month suffix", () => {
    expect(formatRate({ rateType: "per_month", amountCents: 268000 })).toBe(
      "$2,680.00/month",
    );
  });
});

describe("primaryRate", () => {
  it("prefers the per_night rate when a unit lists both", () => {
    const rates: UnitRate[] = [
      { rateType: "per_month", amountCents: 720000 },
      { rateType: "per_night", amountCents: 27500 },
    ];
    expect(primaryRate(rates)).toEqual({
      rateType: "per_night",
      amountCents: 27500,
    });
  });

  it("falls back to the first rate for a monthly-only unit", () => {
    const rates: UnitRate[] = [{ rateType: "per_month", amountCents: 390000 }];
    expect(primaryRate(rates)).toEqual({
      rateType: "per_month",
      amountCents: 390000,
    });
  });

  it("returns null for an unrated unit (0 rates is legal)", () => {
    expect(primaryRate([])).toBeNull();
  });
});

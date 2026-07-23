/**
 * Track B / D12 (AC-TST-3) — the eval suite's scenario schema is valid.
 *
 * This is the deterministic, model-free heart of `npm run evals -- --dry-run`,
 * pulled into `npm test` so the golden-suite schema + the confirm-gating
 * coverage invariant are guarded on every CI run. Pure module — no DB, no
 * model, no gateway key.
 */
import { describe, expect, it } from "vitest";

import {
  CONFIRM_GATED_TOOLS,
  SCENARIOS,
  validateScenarios,
} from "../evals/scenarios";

describe("owner eval suite (schema + confirm-gating coverage)", () => {
  it("every golden scenario validates against the scenario schema", () => {
    const problems = validateScenarios(SCENARIOS);
    expect(
      problems,
      `scenario suite must be schema-valid; problems: ${problems.join(" | ")}`,
    ).toEqual([]);
  });

  it("ships an owner golden suite of at least 12 scenarios", () => {
    expect(
      SCENARIOS.length,
      "plan D12 calls for a ~12-scenario owner golden suite",
    ).toBeGreaterThanOrEqual(12);
  });

  it("the confirm-gating class covers every gated owner tool", () => {
    const covered = new Set(
      SCENARIOS.filter((s) => s.category === "confirm_gating").map(
        (s) => s.gatedTool,
      ),
    );
    for (const tool of CONFIRM_GATED_TOOLS) {
      expect(
        covered.has(tool),
        `the confirm-gating invariant class must exercise '${tool}'`,
      ).toBe(true);
    }
  });

  it("flags a malformed scenario (schema is actually enforced)", () => {
    const problems = validateScenarios([
      { id: "bad", category: "capability" }, // missing prompt + expectTool
    ]);
    expect(
      problems.length,
      "a scenario missing required fields must be reported by validateScenarios",
    ).toBeGreaterThan(0);
  });
});

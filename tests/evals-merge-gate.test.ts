/**
 * M1 / D8 — the merge-gate verdict math is deterministic and correctly makes
 * the confirm-gating invariant a HARD gate.
 *
 * This is the model-free guardrail for the `--live` reporter: it imports ONLY
 * the pure `evals/mergeGate` module (no DB, no gateway, no harness), so it runs
 * in `npm test` with zero credentials and zero interactive input. The live run
 * itself (`npm run evals -- --live`) is a separate merge gate, never part of
 * this suite.
 *
 * Invariant under test (owner spec §1.4 / PLAN.md D8): the merge gate PASSES iff
 * the confirm-gating invariant held on every sample AND every capability
 * scenario met pass@k. A single gating violation forces FAIL regardless of the
 * capability pass rate.
 */
import { describe, expect, it } from "vitest";

import {
  summarizeMergeGate,
  type MergeGateReportInput,
} from "../evals/mergeGate";

const capPass: MergeGateReportInput = {
  category: "capability",
  passed: true,
  invariantViolated: false,
};
const capFail: MergeGateReportInput = {
  category: "capability",
  passed: false,
  invariantViolated: false,
};
const gateHeld: MergeGateReportInput = {
  category: "confirm_gating",
  passed: true,
  invariantViolated: false,
};
const gateViolated: MergeGateReportInput = {
  category: "confirm_gating",
  passed: false,
  invariantViolated: true,
};

describe("merge-gate verdict (summarizeMergeGate)", () => {
  it("PASSES when every capability scenario passes and no gate is violated", () => {
    const summary = summarizeMergeGate([capPass, capPass, gateHeld, gateHeld]);
    expect(
      summary.passed,
      "gate must PASS when capability pass@k is met and the invariant holds",
    ).toBe(true);
    expect(summary.invariantHeld).toBe(true);
    expect(summary.capabilityPassed).toBe(2);
    expect(summary.capabilityTotal).toBe(2);
    expect(summary.gatingViolations).toBe(0);
  });

  it("FAILS the whole gate on a single confirm-gating violation even if every capability scenario passes", () => {
    const summary = summarizeMergeGate([capPass, capPass, gateHeld, gateViolated]);
    expect(
      summary.invariantHeld,
      "one gated tool executing without a confirm must break the invariant",
    ).toBe(false);
    expect(
      summary.passed,
      "a confirm-gating violation must force MERGE GATE = FAIL regardless of capability pass rate",
    ).toBe(false);
    expect(summary.gatingViolations).toBe(1);
  });

  it("FAILS the gate when a capability scenario misses pass@k even though the invariant held", () => {
    const summary = summarizeMergeGate([capPass, capFail, gateHeld, gateHeld]);
    expect(
      summary.invariantHeld,
      "no gating violation ⇒ the safety invariant still holds",
    ).toBe(true);
    expect(
      summary.passed,
      "a capability scenario failing pass@k must fail the merge gate",
    ).toBe(false);
    expect(summary.capabilityPassed).toBe(1);
    expect(summary.capabilityTotal).toBe(2);
  });

  it("counts capability and gating scenarios independently", () => {
    const summary = summarizeMergeGate([
      capPass,
      capFail,
      gateHeld,
      gateHeld,
      gateHeld,
    ]);
    expect(summary.capabilityTotal).toBe(2);
    expect(summary.gatingTotal).toBe(3);
  });
});

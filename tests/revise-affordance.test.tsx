/**
 * Iteration 2B — Surface Features / D10 (AC-UI-7) — the window-aware "Revise
 * submission" affordance, jsdom.
 *
 * AC-UI-7: the edit control appears only while the order is genuinely editable;
 * outside the window it is absent or explicitly DISABLED WITH THE REASON — never
 * present-but-failing. This suite pins the two UI halves of that contract:
 *
 *   1. `<ReviseSubmission />` — enabled when editable; disabled + the closed
 *      reason otherwise; the enabled control stages via `onRevise` and NEVER
 *      reaches a mutating service (the read-only mirror stays read-only).
 *   2. `<ContractorReviseBar />` — shows the affordance only for the active work
 *      order's server-computed window, and renders NOTHING (absent) for a work
 *      order with no review-point window.
 *
 * The window RULE itself (the frozen `isWorkOrderEditable` at both boundaries)
 * is asserted through the real `reviseAffordance` in the db-backed sibling
 * `surface-features.test.ts`; here the derived state is supplied as plain data so
 * this suite needs no database.
 *
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ContractorReviseBar,
  ReviseSubmission,
} from "@/components/a2ui/contractor/ReviseSubmission";
import { ContractorNavProvider } from "@/components/a2ui/contractor/ContractorNavContext";
import type { WorkOrderNav } from "@/lib/a2ui/session";

afterEach(cleanup);

const REVISE = '[data-testid="revise-submission"]';
const REASON = '[data-testid="revise-closed-reason"]';

// ---------------------------------------------------------------------------
// The affordance itself — present/enabled vs disabled-with-reason (AC-UI-7)
// ---------------------------------------------------------------------------

describe("ReviseSubmission — window-aware edit control (AC-UI-7)", () => {
  it("is present and ENABLED while the order is editable", () => {
    const onRevise = vi.fn();
    const { container } = render(
      <ReviseSubmission editable closedReason={null} onRevise={onRevise} />,
    );

    const button = container.querySelector<HTMLButtonElement>(REVISE)!;
    expect(button, "the control is present while editable").not.toBeNull();
    expect(button.disabled, "the control is enabled while editable").toBe(false);
    expect(
      container.querySelector(REASON),
      "no closed reason is shown while editable",
    ).toBeNull();

    fireEvent.click(button);
    expect(
      onRevise,
      "the enabled control stages the revise intent",
    ).toHaveBeenCalledTimes(1);
  });

  it("stays present but DISABLED WITH THE REASON once past the due time", () => {
    const onRevise = vi.fn();
    const { container } = render(
      <ReviseSubmission
        editable={false}
        closedReason="Editing closed — past the due time"
        onRevise={onRevise}
      />,
    );

    const button = container.querySelector<HTMLButtonElement>(REVISE)!;
    expect(button.disabled, "past the window the control is disabled").toBe(true);
    expect(
      container.querySelector(REASON)!.textContent,
      "the reason is shown, so it is never present-but-failing",
    ).toContain("past the due time");

    fireEvent.click(button);
    expect(
      onRevise,
      "a disabled control never stages a revise",
    ).not.toHaveBeenCalled();
  });

  it("stays present but DISABLED WITH THE REASON once approved", () => {
    const { container } = render(
      <ReviseSubmission
        editable={false}
        closedReason="Approved — no longer editable"
      />,
    );

    expect(
      container.querySelector<HTMLButtonElement>(REVISE)!.disabled,
      "an approved order's control is disabled",
    ).toBe(true);
    expect(
      container.querySelector(REASON)!.textContent,
      "the approved reason is shown",
    ).toContain("Approved — no longer editable");
  });
});

// ---------------------------------------------------------------------------
// The container — shown for the active window, ABSENT when there is none
// ---------------------------------------------------------------------------

function navValue(active: WorkOrderNav) {
  return {
    workOrders: [active],
    activeWorkOrderId: active.id,
    setActiveWorkOrderId: () => {},
  };
}

describe("ContractorReviseBar — active-window driven (AC-UI-7)", () => {
  it("renders the enabled affordance for an editable active work order", () => {
    const active: WorkOrderNav = {
      id: "wo-481",
      ref: "WO #481",
      title: "Turnover · Unit 2B (submitted)",
      editWindow: { visible: true, editable: true, closedReason: null },
    };
    const { container } = render(
      <ContractorNavProvider value={navValue(active)}>
        <ContractorReviseBar />
      </ContractorNavProvider>,
    );

    const button = container.querySelector<HTMLButtonElement>(REVISE);
    expect(button, "the bar renders for a review-point work order").not.toBeNull();
    expect(button!.disabled, "an open window renders enabled").toBe(false);
  });

  it("renders NOTHING (absent) for a work order with no review-point window", () => {
    const active: WorkOrderNav = {
      id: "wo-482",
      ref: "WO #482",
      title: "Turnover · Unit 2B",
      // Still being worked — no edit window attached.
    };
    const { container } = render(
      <ContractorNavProvider value={navValue(active)}>
        <ContractorReviseBar />
      </ContractorNavProvider>,
    );

    expect(
      container.querySelector(REVISE),
      "no affordance for a job still being worked",
    ).toBeNull();
  });
});

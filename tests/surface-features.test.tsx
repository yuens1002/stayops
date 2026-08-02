/**
 * Iteration 2B — Surface Features / D11 (AC-TST-1) — jsdom interaction suite.
 *
 * Two interaction invariants that need a DOM, asserted against the REAL
 * implementations (no restyled markup):
 *
 *   1. The launcher invariant (AC-FN-1) — activating a NEEDS YOU tile produces a
 *      STAGED agent request (opening the sheet with the ask pre-loaded) and ZERO
 *      service mutations. The staged descriptor is pure data — it round-trips
 *      through JSON unchanged, proving a tile can only ever hand the launcher an
 *      *ask*, never a callback that mutates. This is the failing-path guard: wire
 *      a mutation into the launch path and the round-trip (or the mutator spies)
 *      break.
 *   2. The calendar popover (AC-UI-5) — a booking bar and a marker dot are
 *      TAP-to-reveal (there is no hover on mobile): tapping opens a popover; both
 *      Escape and a tap-away dismiss it.
 *
 * The DB-backed service invariants live in the sibling `surface-features.test.ts`.
 *
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The launch path must never reach a mutating service. Mock the mutators as
// spies so a regression that wires one into a tile fails loudly (the tile
// imports neither today — this pins that).
vi.mock("@/lib/services/workOrderService", () => ({
  approveWorkOrder: vi.fn(),
  requestChanges: vi.fn(),
  submitForReview: vi.fn(),
  reopenSubmittedWorkOrder: vi.fn(),
  markWorkOrderPaid: vi.fn(),
}));
vi.mock("@/lib/services/bookingService", () => ({
  cancelManualBooking: vi.fn(),
  updateManualBookingDates: vi.fn(),
  annotateBooking: vi.fn(),
}));

import {
  AgentLauncherProvider,
  useAgentLauncher,
} from "@/components/a2ui/owner-chrome/agent-launcher";
import { OwnerCalendarTimeline } from "@/components/a2ui/owner-chrome/OwnerCalendarTimeline";
import { TriageLauncherTile } from "@/components/a2ui/owner-chrome/TriageLauncherTile";
import { stageTriageItem } from "@/lib/agent/stagedRequest";
import * as bookingService from "@/lib/services/bookingService";
import * as workOrderService from "@/lib/services/workOrderService";
import type { TriageItem } from "@/lib/services/triageService";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Radix relies on a few DOM APIs jsdom does not implement. Polyfill them so the
// popover mounts/dismisses under test the same way it does in a browser.
// ---------------------------------------------------------------------------
if (!("ResizeObserver" in globalThis)) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (!("PointerEvent" in globalThis)) {
  (globalThis as unknown as { PointerEvent: unknown }).PointerEvent =
    globalThis.MouseEvent;
}
for (const method of [
  "hasPointerCapture",
  "setPointerCapture",
  "releasePointerCapture",
  "scrollIntoView",
] as const) {
  if (!(method in Element.prototype)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (Element.prototype as any)[method] = function () {};
  }
}

// ---------------------------------------------------------------------------
// AC-FN-1 — the launcher invariant
// ---------------------------------------------------------------------------

/** Surfaces the launcher state into the DOM so the test can read what was staged. */
function LauncherReadout() {
  const { stagedRequest, sheetOpen } = useAgentLauncher();
  return (
    <div
      data-launcher-readout
      data-sheet-open={sheetOpen}
      data-staged={stagedRequest ? JSON.stringify(stagedRequest) : ""}
    />
  );
}

const REVIEW_ITEM: TriageItem = {
  id: "wo-review:abc",
  source: "work_order_review",
  title: "Main Cabin — Cleaning",
  detail: "Standard turnover clean",
  actionLabel: "Approve & pay $120.00",
  amountCents: 12_000,
  occurredAt: new Date("2031-07-01T00:00:00Z"),
  entityRef: { type: "workOrder", id: "wo-abc" },
  request: { kind: "approve_work_order", workOrderId: "wo-abc" },
};

describe("launcher invariant — tiles stage, never mutate (AC-FN-1)", () => {
  it("the staged descriptor is pure data that round-trips through JSON unchanged", () => {
    const staged = stageTriageItem(REVIEW_ITEM);
    expect(
      JSON.parse(JSON.stringify(staged)),
      "a staged request must be plain serialisable data — no callbacks survive JSON, so a round-trip that drops a field means a 'do' leaked into the 'ask'",
    ).toEqual(staged);
    // It carries the ask (a prompt for the composer) and the entity in context.
    expect(staged.request).toEqual(REVIEW_ITEM.request);
    expect(staged.entityRef).toEqual(REVIEW_ITEM.entityRef);
    expect(typeof staged.prompt).toBe("string");
    expect(staged.prompt.length).toBeGreaterThan(0);
  });

  it("activating a NEEDS YOU tile stages the agent request, opens the sheet, and calls ZERO mutating services", () => {
    const { container } = render(
      <AgentLauncherProvider>
        <TriageLauncherTile item={REVIEW_ITEM} />
        <LauncherReadout />
      </AgentLauncherProvider>,
    );

    const readout = container.querySelector("[data-launcher-readout]")!;
    expect(readout.getAttribute("data-sheet-open"), "the sheet starts closed").toBe(
      "false",
    );
    expect(readout.getAttribute("data-staged"), "nothing is staged before activation").toBe(
      "",
    );

    const tile = container.querySelector<HTMLButtonElement>("[data-agent-launch]")!;
    fireEvent.click(tile);

    // The tile STAGED the item's request and opened the sheet.
    expect(readout.getAttribute("data-sheet-open"), "activating a tile opens the agent sheet").toBe(
      "true",
    );
    const staged = JSON.parse(readout.getAttribute("data-staged") || "null");
    expect(staged, "activation produces a staged agent request").toEqual(
      JSON.parse(JSON.stringify(stageTriageItem(REVIEW_ITEM))),
    );

    // ZERO mutations: no mutating service was invoked by the launch path.
    for (const spy of [
      workOrderService.approveWorkOrder,
      workOrderService.requestChanges,
      workOrderService.submitForReview,
      workOrderService.reopenSubmittedWorkOrder,
      workOrderService.markWorkOrderPaid,
      bookingService.cancelManualBooking,
      bookingService.updateManualBookingDates,
      bookingService.annotateBooking,
    ]) {
      expect(
        spy as unknown as ReturnType<typeof vi.fn>,
        "activating a tile must not call any mutating service",
      ).not.toHaveBeenCalled();
    }
  });
});

// ---------------------------------------------------------------------------
// AC-UI-5 — the calendar popover (tap opens; Escape / tap-away close)
// ---------------------------------------------------------------------------

const POPOVER = '[data-slot="popover-content"]';

/** The current popover content node, or null when nothing is open. */
function openPopover(): Element | null {
  return document.body.querySelector(POPOVER);
}

describe("calendar detail popover — tap to reveal (AC-UI-5)", () => {
  it("a booking bar opens a detail popover on tap; Escape dismisses it", async () => {
    const { container } = render(<OwnerCalendarTimeline />);

    // The anchor month (Aug 2026) carries Priya Raman's booking bar.
    const bar = container.querySelector<HTMLButtonElement>(
      '[data-timeline-bar="bar-main-raman"]',
    );
    expect(bar, "the anchor month renders the Priya Raman booking bar").not.toBeNull();
    expect(openPopover(), "no popover is open before a tap").toBeNull();

    fireEvent.click(bar!);
    await waitFor(() =>
      expect(openPopover(), "tapping a bar opens its detail popover").not.toBeNull(),
    );
    expect(
      openPopover()!.textContent,
      "the popover reveals the guest first name + last initial (not the full name)",
    ).toContain("Priya R.");

    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    await waitFor(() =>
      expect(openPopover(), "Escape dismisses the popover").toBeNull(),
    );
  });

  it("a marker dot opens a detail popover on tap; a tap-away dismisses it", async () => {
    const { container } = render(<OwnerCalendarTimeline />);

    const marker = container.querySelector<HTMLButtonElement>(
      '[data-timeline-marker="turnover"]',
    );
    expect(marker, "the anchor month renders at least one turnover marker").not.toBeNull();

    fireEvent.click(marker!);
    await waitFor(() =>
      expect(openPopover(), "tapping a marker opens its detail popover").not.toBeNull(),
    );
    expect(openPopover()!.textContent, "the marker popover names the event type").toContain(
      "Turnover",
    );

    // Tap-away — a tap (pointer-down + click) outside the popover dismisses it,
    // with no hover dependency. Radix defers the outside dismissal to the click
    // that completes the tap, so the whole sequence is fired.
    fireEvent.pointerDown(document.body);
    fireEvent.pointerUp(document.body);
    fireEvent.click(document.body);
    await waitFor(() =>
      expect(openPopover(), "a tap-away dismisses the popover").toBeNull(),
    );
  });
});

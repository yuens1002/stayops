/**
 * Track F / D8 — catalog component render invariants in jsdom.
 *
 * Covers AC-TST-1 (every catalog component has a fixture-render test; the
 * checklist gate and the ConfirmCard-expired-inert case are asserted in
 * jsdom, not only in screenshots) and closes the AC-UI-5 harness gap with
 * committed ConfirmCard state-variant fixtures.
 *
 * Complements `tests/renderer.test.tsx` (AC-FN-2 renderer fallback safety via
 * static markup): this suite renders the *real* implementations through the
 * live registry in jsdom and drives the interactive gates. It asserts, for
 * every component, that it dispatches past the fallback/placeholder to its
 * `data-a2ui-component` root; that the checklist requirement gate disables a
 * step until its photo/note/stock is satisfied and keeps submit locked until
 * every step is complete; that ConfirmCard renders its expired state inert;
 * that ReservationDetailCard hides access codes while locked and reveals them
 * unlocked; and that the getUserMedia capture control degrades rather than
 * crashing where the camera API is absent (jsdom).
 *
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Renderer } from "@/components/a2ui/Renderer";
import { PhotoCaptureDialog } from "@/components/a2ui/contractor/PhotoCaptureDialog";
import { CATALOG_COMPONENT_NAMES } from "@/lib/a2ui/catalog";

import { componentFromFixture, loadFixtureComponents } from "./helpers/fixtures";

afterEach(cleanup);

const FALLBACK = '[data-a2ui="fallback"]';
const PLACEHOLDER = '[data-a2ui="placeholder"]';

// ---------------------------------------------------------------------------
// AC-TST-1 — every catalog component renders from its fixture
// ---------------------------------------------------------------------------

describe("Every catalog component renders from its fixture (AC-TST-1)", () => {
  const all = loadFixtureComponents();

  it.each(
    all.map(
      (entry) => [`${entry.fixture} → ${entry.component.type}`, entry] as const,
    ),
  )("renders %s past the Renderer fallback", (_label, { component }) => {
    const { container, unmount } = render(<Renderer component={component} />);
    expect(container.querySelector(FALLBACK)).toBeNull();
    expect(container.querySelector(PLACEHOLDER)).toBeNull();
    expect(
      container.querySelector(`[data-a2ui-component="${component.type}"]`),
      `${component.type} did not render its data-a2ui-component root`,
    ).not.toBeNull();
    unmount();
  });

  it("exercises all 12 catalog component names", () => {
    const seen = new Set(all.map((entry) => entry.component.type));
    for (const name of CATALOG_COMPONENT_NAMES) {
      expect(seen, `no committed fixture exercises ${name}`).toContain(name);
    }
    expect(seen.size).toBe(CATALOG_COMPONENT_NAMES.length);
  });
});

// ---------------------------------------------------------------------------
// AC-UI-3 — ReservationDetailCard 24h access gate (asserted in jsdom)
// ---------------------------------------------------------------------------

describe("ReservationDetailCard access gate (AC-UI-3)", () => {
  it("locked (>24h out): renders the locked block and no unlocked credentials", () => {
    const { container } = render(
      <Renderer component={componentFromFixture("guest-reservation-locked.json")} />,
    );
    const locked = container.querySelector('[data-access="locked"]');
    expect(locked).not.toBeNull();
    expect(container.querySelector('[data-access="unlocked"]')).toBeNull();
    expect(locked?.textContent).toMatch(/24 hours before check-in/i);
  });

  it("locked: omits door/wifi codes even when the payload leaks them", () => {
    // AccessInfoBlock branches on `locked` and never trusts the server to have
    // stripped the credentials: a locked payload carrying codes still renders
    // nothing. Asserting this needs a props object that *does* carry them.
    const base = componentFromFixture("guest-reservation-locked.json");
    const leaking = {
      id: "cmp-reservation-detail-leak",
      type: "ReservationDetailCard",
      props: {
        ...base.props,
        accessInfo: {
          locked: true,
          unlocksAt: "2026-08-13T20:00:00Z",
          wifiNetwork: "LEAK-NETWORK-SSID",
          wifiPassword: "LEAK-PASSWORD-9999",
          doorCode: "LEAK-DOOR-4321",
        },
      },
    };
    const { container } = render(<Renderer component={leaking} />);
    expect(container.querySelector(FALLBACK)).toBeNull();
    expect(container.querySelector('[data-access="locked"]')).not.toBeNull();
    const text = container.textContent ?? "";
    expect(text).not.toContain("LEAK-NETWORK-SSID");
    expect(text).not.toContain("LEAK-PASSWORD-9999");
    expect(text).not.toContain("LEAK-DOOR-4321");
  });

  it("unlocked (within 24h): exposes wifi network, password and door code", () => {
    const { container } = render(
      <Renderer component={componentFromFixture("guest-reservation.json")} />,
    );
    expect(container.querySelector('[data-access="unlocked"]')).not.toBeNull();
    const text = container.textContent ?? "";
    expect(text).toContain("HarborHouse-Guest");
    expect(text).toContain("lobsterroll2026");
    expect(text).toContain("4820#");
  });
});

// ---------------------------------------------------------------------------
// AC-UI-6 — ReservationDetailCard description + FEATURES/AMENITIES sections
// ---------------------------------------------------------------------------

describe("ReservationDetailCard sections (AC-UI-6)", () => {
  it("renders the description prose, the bed/bath config, and features + amenities chips", () => {
    const { container } = render(
      <Renderer component={componentFromFixture("guest-reservation.json")} />,
    );
    const text = container.textContent ?? "";
    // (a) Listing description prose under the summary line.
    expect(text).toContain("breezy coastal bungalow");
    // (d) Bed/bath config folded into the summary line.
    expect(text).toContain("3BR/2BA");
    // (b/c) FEATURES + AMENITIES sections render their values as Badge chips.
    const chips = Array.from(
      container.querySelectorAll('[data-slot="badge"]'),
    ).map((chip) => chip.textContent);
    expect(chips).toContain("Waterfront"); // a features chip
    expect(chips).toContain("Fast wifi"); // an amenities chip
  });
});

// ---------------------------------------------------------------------------
// AC-UI-4 / AC-TST-1 — checklist requirement gate (asserted in jsdom)
// ---------------------------------------------------------------------------

describe("WorkOrderChecklist requirement gate (AC-UI-4)", () => {
  function renderChecklist() {
    return render(
      <Renderer
        component={componentFromFixture("contractor-checklist-in-progress.json")}
      />,
    );
  }

  const checkbox = (container: HTMLElement, stepId: string) =>
    container.querySelector<HTMLInputElement>(
      `[data-testid="step-checkbox-${stepId}"]`,
    );

  it("disables a checkbox whose photo requirement is unmet, enables one that is met", () => {
    const { container } = renderChecklist();
    // step-tc-3 requires a photo and has none → gated/disabled.
    expect(checkbox(container, "step-tc-3")?.disabled).toBe(true);
    // step-tc-1 requires a photo, already has one and is complete → enabled.
    const met = checkbox(container, "step-tc-1");
    expect(met?.disabled).toBe(false);
    expect(met?.checked).toBe(true);
  });

  it("enables a stock-gated checkbox once every stock item is answered", () => {
    const { container } = renderChecklist();
    // step-tc-2 leaves "Trash bags" unanswered → gated/disabled.
    expect(checkbox(container, "step-tc-2")?.disabled).toBe(true);
    const select = container.querySelector<HTMLSelectElement>(
      '[data-testid="step-stock-step-tc-2-Trash bags"]',
    );
    expect(select).not.toBeNull();
    fireEvent.change(select!, { target: { value: "out" } });
    expect(checkbox(container, "step-tc-2")?.disabled).toBe(false);
  });

  it("re-gates a checkbox when its required note is cleared, and frees it when restored", () => {
    const { container } = renderChecklist();
    // step-tc-4 requires a note, has one and is complete → checked + enabled.
    expect(checkbox(container, "step-tc-4")?.checked).toBe(true);
    expect(checkbox(container, "step-tc-4")?.disabled).toBe(false);
    const note = container.querySelector<HTMLInputElement>(
      '[data-testid="step-note-step-tc-4"]',
    );
    expect(note).not.toBeNull();
    // Clearing the required note revokes completion and disables the checkbox.
    fireEvent.change(note!, { target: { value: "" } });
    expect(checkbox(container, "step-tc-4")?.checked).toBe(false);
    expect(checkbox(container, "step-tc-4")?.disabled).toBe(true);
    // Restoring it satisfies the requirement again.
    fireEvent.change(note!, { target: { value: "Restored note" } });
    expect(checkbox(container, "step-tc-4")?.disabled).toBe(false);
  });

  it("keeps submit disabled while any step is incomplete", () => {
    const { container } = renderChecklist();
    const submit = container.querySelector<HTMLButtonElement>(
      '[data-testid="checklist-submit"]',
    );
    expect(submit).not.toBeNull();
    expect(submit!.disabled).toBe(true); // 2 of 6 complete
    // Completing one more step still leaves steps remaining → stays disabled.
    fireEvent.change(
      container.querySelector<HTMLSelectElement>(
        '[data-testid="step-stock-step-tc-2-Trash bags"]',
      )!,
      { target: { value: "stocked" } },
    );
    fireEvent.click(checkbox(container, "step-tc-2")!);
    expect(submit!.disabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// AC-UI-5 — ConfirmCard lifecycle (state-variant fixtures + jsdom assertions)
// ---------------------------------------------------------------------------

describe("ConfirmCard lifecycle (AC-UI-5)", () => {
  const confirmCard = (fileName: string) => {
    const { container } = render(
      <Renderer component={componentFromFixture(fileName)} />,
    );
    return container.querySelector(
      '[data-a2ui-component="ConfirmCard"]',
    ) as HTMLElement;
  };

  it("pending: confirm + cancel actions are live and the card is not inert", () => {
    const card = confirmCard("owner-confirm.json");
    expect(card.getAttribute("data-state")).toBe("pending");
    expect(card.getAttribute("data-inert")).toBeNull();
    const buttons = Array.from(card.querySelectorAll("button"));
    expect(buttons).toHaveLength(2);
    expect(buttons.some((button) => button.disabled)).toBe(false);
  });

  it("expired: actions remain visible but INERT and disabled, with the renew hint", () => {
    const card = confirmCard("owner-confirm-expired.json");
    expect(card.getAttribute("data-state")).toBe("expired");
    expect(card.getAttribute("data-inert")).toBe("true");
    const buttons = Array.from(card.querySelectorAll("button"));
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((button) => button.disabled)).toBe(true);
    // The footer itself is `inert` (React 19), removing it from interaction.
    expect(card.querySelector("[inert]")).not.toBeNull();
    expect(card.textContent).toMatch(/re-ask the agent to renew/i);
  });

  it("confirmed: no action buttons, shows the resolved outcome, not inert", () => {
    const card = confirmCard("owner-confirm-confirmed.json");
    expect(card.getAttribute("data-state")).toBe("confirmed");
    expect(card.getAttribute("data-inert")).toBeNull();
    expect(card.querySelectorAll("button")).toHaveLength(0);
    expect(card.textContent).toMatch(/the agent ran it/i);
  });

  it("cancelled: no action buttons, shows the nothing-ran outcome", () => {
    const card = confirmCard("owner-confirm-cancelled.json");
    expect(card.getAttribute("data-state")).toBe("cancelled");
    expect(card.querySelectorAll("button")).toHaveLength(0);
    expect(card.textContent).toMatch(/nothing ran/i);
  });
});

// ---------------------------------------------------------------------------
// M2 constraint — capture control degrades where getUserMedia is unavailable
// ---------------------------------------------------------------------------

describe("Photo capture degrades without getUserMedia", () => {
  it("renders the gallery fallback instead of crashing when the camera API is absent", () => {
    // jsdom exposes no navigator.mediaDevices.getUserMedia; the capture dialog
    // must fall back to the gallery picker rather than throw.
    expect(() =>
      render(
        <PhotoCaptureDialog
          open
          onOpenChange={() => {}}
          stepLabel="Clean shower, vanity & mirror"
          onCaptured={() => {}}
        />,
      ),
    ).not.toThrow();

    const dialog = document.querySelector<HTMLElement>(
      '[data-testid="photo-capture-dialog"]',
    );
    expect(dialog).not.toBeNull();
    expect(
      dialog!.querySelector('[data-testid="photo-capture-fallback"]'),
    ).not.toBeNull();
    // The gallery <input type="file"> stays available as the fallback path.
    expect(dialog!.querySelector('input[type="file"]')).not.toBeNull();
  });
});

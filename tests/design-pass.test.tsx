/**
 * Iteration 2A — Design Pass / D10 (AC-TST-1).
 *
 * The four presentation revisions this iteration must not regress, asserted in
 * jsdom against the REAL implementations (through the live catalog registry and
 * the real session-fed landing path), not restyled markup:
 *
 *  1. Typography sweep — money / date / work-order-ref nodes carry NO mono
 *     treatment (the retired §8 mono-numeral rule). Mono survives ONLY on the
 *     door-code credential, proving the sweep locks the rule rather than purging
 *     mono globally.
 *  2. Guest reservation card tabs are REAL tabs: `role="tab"` / `aria-selected`
 *     with arrow-key roving selection, not restyled pills (D6).
 *  3. Both tokenized landing pages render from their fixture-fed sessions —
 *     guest hero + CTA + nav chip + footer; contractor title + recent-activity +
 *     nav chips + footer (D8).
 *  4. One nav, two placements — the single owner nav renders its docked-mobile
 *     and top-desktop responsive variants from one element (D2 / AC-FN-2).
 *
 * Deliberately does NOT re-cover what `tests/components.test.tsx` (per-component
 * fixture render, access gate, checklist gate, ConfirmCard lifecycle) and
 * `tests/renderer.test.tsx` (fallback safety, dispatch) already assert — it
 * extends the real gaps the design pass opened.
 *
 * @vitest-environment jsdom
 */
import type { ReactNode } from "react";

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The owner nav (D2) is the only surface here that reaches into next's router;
// stub it so `<OwnerChrome />` mounts in jsdom without an App Router provider.
vi.mock("next/navigation", () => ({
  usePathname: () => "/properties",
}));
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

import { AgentSurface } from "@/components/a2ui/AgentSurface";
import { OwnerChrome } from "@/components/a2ui/owner-chrome/OwnerChrome";
import { Renderer } from "@/components/a2ui/Renderer";
import type {
  ContractorSession,
  GuestSession,
  RecentActivityGroup,
} from "@/lib/a2ui/session";

import contractorRecentActivity from "@/lib/a2ui/landing-fixtures/contractor-recent-activity.json";

import { componentFromFixture, loadFixtureComponents } from "./helpers/fixtures";

afterEach(cleanup);

// ---------------------------------------------------------------------------
// Typography-role helpers — resolve the font ROLE off the class chain.
//
// A component asks for a role utility (globals.css §8): `font-heading`/base =
// sans, `font-prose` = serif, `font-system` = mono. jsdom loads no Tailwind CSS
// so getComputedStyle can't resolve these; the class token IS the resolved role.
// ---------------------------------------------------------------------------

const MONO_ROLE = /\bfont-(?:system|mono)\b/;
const SERIF_ROLE = /\bfont-(?:prose|serif)\b/;

/** Font roles present anywhere on `el`'s class chain up to (and including) `root`. */
function chainRoles(
  el: Element,
  root: Element,
): { mono: boolean; serif: boolean } {
  let node: Element | null = el;
  let mono = false;
  let serif = false;
  while (node) {
    const cls = node.getAttribute("class") ?? "";
    if (MONO_ROLE.test(cls)) mono = true;
    if (SERIF_ROLE.test(cls)) serif = true;
    if (node === root) break;
    node = node.parentElement;
  }
  return { mono, serif };
}

/** Innermost elements that directly own a text node matching `pattern`. */
function textOwners(root: Element, pattern: RegExp): Element[] {
  const owners: Element[] = [];
  root.querySelectorAll("*").forEach((el) => {
    for (const child of Array.from(el.childNodes)) {
      if (
        child.nodeType === Node.TEXT_NODE &&
        pattern.test(child.textContent ?? "")
      ) {
        owners.push(el);
        break;
      }
    }
  });
  return owners;
}

// Money always renders with cents (lib/format.ts) — `$1,100.00`; the cents
// anchor excludes prose shorthand like "$85 on approval".
const MONEY = /\$[\d,]+\.\d{2}/;
const DATE = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/;
const WO_REF = /\bWO #\d+\b/;

// ---------------------------------------------------------------------------
// 1. Typography sweep — money / date / work-order-ref are never mono (AC-UI-1)
// ---------------------------------------------------------------------------

describe("Typography rule: money / date / work-order refs are sans, never mono (AC-TST-1)", () => {
  it("no money / date / WO-ref node carries a mono role in ANY fixture", () => {
    let money = 0;
    let date = 0;
    let ref = 0;

    for (const { fixture, component } of loadFixtureComponents()) {
      const { container, unmount } = render(<Renderer component={component} />);
      const root = container.firstElementChild ?? container;

      for (const [pattern, label] of [
        [MONEY, "money"],
        [DATE, "date"],
        [WO_REF, "work-order ref"],
      ] as const) {
        for (const el of textOwners(root, pattern)) {
          const { mono } = chainRoles(el, root);
          expect(
            mono,
            `${fixture}: ${label} node "${el.textContent?.trim()}" resolves to a mono role — the retired §8 mono-numeral treatment`,
          ).toBe(false);
          if (label === "money") money += 1;
          else if (label === "date") date += 1;
          else ref += 1;
        }
      }
      unmount();
    }

    // The sweep is only meaningful if it actually exercised each kind.
    expect(money, "no money node was swept").toBeGreaterThan(0);
    expect(date, "no date node was swept").toBeGreaterThan(0);
    expect(ref, "no work-order-ref node was swept").toBeGreaterThan(0);
  });

  it("guest reservation Total + Dates resolve to the SANS base (not mono, not serif)", () => {
    const { container } = render(
      <Renderer component={componentFromFixture("guest-reservation.json")} />,
    );
    const card = container.querySelector(
      '[data-a2ui-component="ReservationDetailCard"]',
    )!;
    expect(card).not.toBeNull();

    const keyValueNodes = [
      ...textOwners(card, MONEY), // Total → $1,100.00
      ...textOwners(card, DATE), // Dates → Jul 20 – Jul 25
    ];
    expect(keyValueNodes.length).toBeGreaterThanOrEqual(2);
    for (const el of keyValueNodes) {
      const { mono, serif } = chainRoles(el, card);
      expect(mono, `key/value "${el.textContent?.trim()}" is mono`).toBe(false);
      expect(serif, `key/value "${el.textContent?.trim()}" is serif`).toBe(
        false,
      );
    }
  });

  it("WorkOrderCard WO# reference is sans, never mono", () => {
    const { container } = render(
      <Renderer component={componentFromFixture("contractor-wo-card.json")} />,
    );
    const card = container.querySelector(
      '[data-a2ui-component="WorkOrderCard"]',
    )!;
    const refs = textOwners(card, WO_REF);
    expect(refs.length).toBeGreaterThan(0);
    for (const el of refs) {
      expect(chainRoles(el, card).mono).toBe(false);
    }
  });

  it("mono SURVIVES on the door-code credential (rule locked, not purged)", () => {
    // AC-UI-1: mono survives only on genuine system/code strings. The door code
    // is that exception — proving the sweep asserts a rule, not a blanket ban.
    const { container } = render(
      <Renderer
        component={componentFromFixture("contractor-job-details.json")}
      />,
    );
    const card = container.querySelector(
      '[data-a2ui-component="JobDetailsCard"]',
    )!;
    const doorCode = textOwners(card, /4820#/);
    expect(doorCode.length).toBeGreaterThan(0);
    expect(
      chainRoles(doorCode[0], card).mono,
      "door-code credential lost its surviving mono treatment",
    ).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. Guest reservation card tabs are REAL tabs (D6 / AC-UI-6)
// ---------------------------------------------------------------------------

describe("Guest reservation card tabs: roles + arrow-key semantics (AC-TST-1)", () => {
  function renderTabs() {
    const { container } = render(
      <Renderer component={componentFromFixture("guest-reservation.json")} />,
    );
    const tablist = container.querySelector('[role="tablist"]');
    const tabs = Array.from(
      container.querySelectorAll<HTMLElement>('[role="tab"]'),
    );
    return { container, tablist, tabs };
  }

  it("exposes a tablist with real tab roles and a single selected tab", () => {
    const { tablist, tabs } = renderTabs();
    expect(tablist, "no role=tablist — pills were not upgraded to tabs").not.toBeNull();
    // guest-reservation fixture: Photos · Location · House rules · House manual.
    expect(tabs.length).toBeGreaterThanOrEqual(2);
    for (const tab of tabs) {
      expect(tab.getAttribute("aria-selected")).not.toBeNull();
    }
    const selected = tabs.filter(
      (t) => t.getAttribute("aria-selected") === "true",
    );
    expect(selected, "exactly one tab must be selected").toHaveLength(1);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  });

  it("carries the roving-tabindex keyboard contract, not a flat pill row", () => {
    const { tabs } = renderTabs();
    // Focus enters the group → exactly one tab is in the tab order (tabindex 0),
    // the rest are reachable only by arrow key (tabindex -1). Restyled pills have
    // no roving tabindex.
    fireEvent.focus(tabs[0]);
    expect(tabs[0].getAttribute("tabindex")).toBe("0");
    for (const tab of tabs.slice(1)) {
      expect(tab.getAttribute("tabindex")).toBe("-1");
    }
  });

  it("owns the arrow / Home / End keys via a roving handler (pills would not)", () => {
    const { tabs } = renderTabs();
    fireEvent.focus(tabs[0]);
    // fireEvent.keyDown returns false when the handler called preventDefault:
    // the roving-focus handler consumes the navigation keys...
    for (const key of ["ArrowRight", "ArrowLeft", "Home", "End"]) {
      expect(
        fireEvent.keyDown(tabs[0], { key }),
        `${key} was not consumed — no roving keyboard handler owns it`,
      ).toBe(false);
    }
    // ...but leaves ordinary typing alone.
    expect(fireEvent.keyDown(tabs[0], { key: "a" })).toBe(true);
  });

  it("selects on focus (automatic activation) — the model arrow keys drive", () => {
    const { tabs } = renderTabs();
    const [first, second] = tabs;
    expect(first.getAttribute("aria-selected")).toBe("true");

    // Arrow-key navigation moves focus, and focus activates the tab. Driving the
    // focus directly asserts that selection follows focus (deselecting the prior
    // tab) — a restyled pill's aria-selected would not move on focus.
    fireEvent.focus(second);
    expect(
      second.getAttribute("aria-selected"),
      "focus did not select the tab — not automatic-activation tabs",
    ).toBe("true");
    expect(first.getAttribute("aria-selected")).toBe("false");

    fireEvent.focus(first);
    expect(first.getAttribute("aria-selected")).toBe("true");
    expect(second.getAttribute("aria-selected")).toBe("false");
  });
});

// ---------------------------------------------------------------------------
// 3. Both landing pages render from their fixture-fed sessions (D8 / AC-UI-8)
// ---------------------------------------------------------------------------

const GUEST_SESSION: GuestSession = {
  kind: "guest",
  token: "tok-guest-test",
  conciergeUrl: "https://stayops.app/g/tok-guest-test",
  propertyName: "Harbor House",
  guestName: "Jordan",
};

const CONTRACTOR_SESSION: ContractorSession = {
  kind: "contractor",
  token: "tok-wo-test",
  jobUrl: "https://stayops.app/wo/tok-wo-test",
  contractorName: "Marisol",
  daySummary: "1 job today · Unit 2B at 11:00 AM · $85 on approval",
  workHubBlurb: "This is your work hub — Messages, Calendar, Jobs.",
  recentActivityLabel: contractorRecentActivity.label,
  recentActivity: contractorRecentActivity.groups as RecentActivityGroup[],
  workOrders: [
    { id: "wo-482", ref: "WO #482", title: "Turnover · Unit 2B" },
    { id: "wo-485", ref: "WO #485", title: "Turnover · Sunset Cabin" },
  ],
};

describe("Landing pages render from fixture sessions (AC-TST-1)", () => {
  it("guest landing is the default view: hero, CTA, nav chip and footer", () => {
    const { container } = render(
      <AgentSurface session={GUEST_SESSION} stream={[]} />,
    );

    // Landing — not the chat stream — is the default view (AC-FN-3).
    const landing = container.querySelector('[data-public-view="landing"]');
    expect(landing).not.toBeNull();
    expect(landing!.getAttribute("data-landing")).toBe("guest");

    const text = container.textContent ?? "";
    expect(text, "hero region missing").toContain("hero photo");
    expect(text, "eyebrow missing").toContain("Staying, made conversational");
    expect(text, "title missing").toContain("Hi Jordan");

    // "My reservation" CTA — the explicit transition into the chat stream.
    const cta = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("My reservation"),
    );
    expect(cta, "My reservation CTA missing").toBeTruthy();

    // Nav chip (guest: Messages only) + footer credit.
    expect(text, "Messages nav chip missing").toContain("Messages");
    expect(text, "footer info links missing").toContain("Terms & privacy");
    expect(text, "footer credit missing").toContain("Powered by RentRunner");
  });

  it("contractor landing: title, recent-activity feed, nav chips and footer", () => {
    const { container } = render(
      <AgentSurface session={CONTRACTOR_SESSION} workOrderStreams={{}} />,
    );

    const landing = container.querySelector('[data-public-view="landing"]');
    expect(landing).not.toBeNull();
    expect(landing!.getAttribute("data-landing")).toBe("contractor");

    const text = container.textContent ?? "";
    expect(text, "title missing").toContain("Hey Marisol");
    // Recent-activity section header + a fixture item.
    expect(text, "recent-activity label missing").toContain(
      "Recent activity · July 2026",
    );
    expect(text, "recent-activity item missing").toContain(
      "Cedar Loft turnover",
    );

    // Contractor nav chips: Messages · Calendar · Jobs.
    for (const chip of ["Messages", "Calendar", "Jobs"]) {
      expect(text, `${chip} nav chip missing`).toContain(chip);
    }
    expect(text, "footer credit missing").toContain("Powered by RentRunner");
  });
});

// ---------------------------------------------------------------------------
// 4. One nav, two placements — docked mobile + top desktop (D2 / AC-FN-2)
// ---------------------------------------------------------------------------

describe("Owner nav: one element, docked-mobile + top-desktop placement (AC-TST-1)", () => {
  it("renders exactly one nav that is fixed-bottom on mobile and pins to top at lg", () => {
    const { container } = render(<OwnerChrome />);

    const navs = container.querySelectorAll('nav[data-owner-chrome="nav"]');
    expect(navs, "nav is duplicated — must be ONE element (AC-FN-2)").toHaveLength(
      1,
    );

    const cls = navs[0].getAttribute("class") ?? "";
    // Mobile: docked to the bottom and always visible while the page scrolls.
    expect(cls, "nav is not fixed").toMatch(/\bfixed\b/);
    expect(cls, "nav is not docked to the bottom on mobile").toMatch(
      /\bbottom-0\b/,
    );
    // Desktop (lg): the SAME bar relocates to the top of the page.
    expect(cls, "nav does not pin to the top at lg").toMatch(/\blg:top-0\b/);
    expect(cls, "nav still hugs the bottom at lg").toMatch(/\blg:bottom-auto\b/);

    // Both placements carry all four page destinations (Properties/Calendar/
    // Jobs/Messages) — one item set, not two copies.
    const text = navs[0].textContent ?? "";
    for (const dest of ["Properties", "Calendar", "Jobs", "Messages"]) {
      expect(text, `${dest} destination missing from the nav`).toContain(dest);
    }
  });
});

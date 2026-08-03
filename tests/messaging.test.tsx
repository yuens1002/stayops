/**
 * Iteration 3 / D10 — messaging surface render coverage in jsdom (AC-TST-1).
 *
 * The service/summary invariants live in `tests/messaging.test.ts` (DB-touching,
 * node). This companion suite renders the owner thread chrome — `ThreadView`,
 * `MessageBubble`, `ThreadSummaryCard` — through the real components in jsdom and
 * asserts the UI MIRRORS of the server-enforced lifecycle rules, so a regression
 * in either layer is caught:
 *
 *  - an edited message renders an explicit "edited" marker; a message that was
 *    edited can never present as pristine (AC-FN-2 mirrored in UI).
 *  - a tombstoned message renders "Message removed" in place, keeping its slot
 *    in history and never leaking its body (AC-FN-3 mirrored in UI).
 *  - the author-only overflow menu appears on the viewer's OWN live message and
 *    NOT on the counterparty's (AC-UI-4 / AC-FN-1 mirrored in UI).
 *  - the summary card renders claims expanded by default with the full thread
 *    visible underneath; a resolved claim taps through to its source message; a
 *    claim whose cited source was removed degrades to a "removed" note rather
 *    than a dangling jump (AC-UI-1 / AC-UI-2 / AC-FN-8 mirrored in UI).
 *
 * These are pure render tests — no DB, no network — so they run everywhere,
 * including offline where the DB suite self-skips.
 *
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { MessageBubble } from "@/components/a2ui/messages/MessageBubble";
import {
  ThreadSummaryCard,
  type SummaryClaimView,
} from "@/components/a2ui/messages/ThreadSummaryCard";
import { ThreadView } from "@/components/a2ui/messages/ThreadView";
import type { SerializedMessage } from "@/components/a2ui/messages/thread-model";

// jsdom does not implement scrollIntoView; the summary card calls it on a
// claim's cited message. Stub it so a tap-through is observable, not a crash.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(cleanup);

// ---------------------------------------------------------------------------
// Builders — plain serialized shapes, the way the server page hands them down.
// ---------------------------------------------------------------------------

const DAY_A = "2026-08-01T09:00:00.000Z";
const DAY_A_LATER = "2026-08-01T10:30:00.000Z";
const DAY_B = "2026-08-02T08:15:00.000Z";

function message(overrides: Partial<SerializedMessage> & { id: string }): SerializedMessage {
  return {
    role: "user",
    senderRef: "guest-1",
    body: "a message body",
    createdAt: DAY_A,
    editedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

const VIEWER = { ref: "owner-1", name: "Sam Owner", roleLabel: "Host" };
const COUNTERPARTY = { ref: "guest-1", name: "Priya Raman", roleLabel: "Guest" };

// ---------------------------------------------------------------------------
// ThreadView — day grouping, edited marker, tombstone, author-only menu
// ---------------------------------------------------------------------------

describe("ThreadView render coverage (AC-UI-1, AC-FN-2/3 mirrored)", () => {
  const messages: SerializedMessage[] = [
    message({ id: "m1", senderRef: "guest-1", body: "AC isn't cooling", createdAt: DAY_A }),
    message({
      id: "m2",
      senderRef: "owner-1",
      body: "Dale is on his way",
      createdAt: DAY_A_LATER,
      editedAt: DAY_A_LATER,
    }),
    message({
      id: "m3",
      senderRef: "owner-1",
      body: null,
      createdAt: DAY_B,
      deletedAt: DAY_B,
    }),
    message({ id: "m4", senderRef: "guest-1", body: "thank you!", createdAt: DAY_B }),
  ];

  function renderThread() {
    return render(
      <ThreadView
        conversationId="conv-1"
        initialMessages={messages}
        initialReadState={[]}
        viewer={VIEWER}
        counterparty={COUNTERPARTY}
      />,
    );
  }

  it("groups messages by UTC day into separate sections", () => {
    const { container } = renderThread();
    // Two calendar days → two day-group sections under the thread view root.
    const root = container.querySelector('[data-thread-view="conv-1"]')!;
    expect(root, "the thread view renders its root").not.toBeNull();
    const dayGroups = root.querySelectorAll(":scope > div");
    expect(dayGroups.length, "messages split into two UTC-day groups").toBe(2);
  });

  it("renders every message in position, including the tombstone", () => {
    const { container } = renderThread();
    const bubbles = container.querySelectorAll("[data-message-id]");
    expect(
      Array.from(bubbles).map((b) => b.getAttribute("data-message-id")),
      "all four messages render in send order — the tombstone keeps its slot",
    ).toEqual(["m1", "m2", "m3", "m4"]);
  });

  it("shows an explicit 'edited' marker on the edited message and not on a pristine one", () => {
    const { container } = renderThread();
    const edited = container.querySelector('[data-message-id="m2"]')!;
    expect(
      edited.querySelector("[data-edited-marker]"),
      "an edited message must render the edited marker — never present as pristine",
    ).not.toBeNull();
    const pristine = container.querySelector('[data-message-id="m1"]')!;
    expect(
      pristine.querySelector("[data-edited-marker]"),
      "a pristine message must not show an edited marker",
    ).toBeNull();
  });

  it("renders the tombstone in place, suppressing the body", () => {
    const { container } = renderThread();
    const tombstone = container.querySelector('[data-message-id="m3"]')!;
    expect(
      within(tombstone as HTMLElement).getByText("Message removed"),
      "a tombstoned message renders a 'Message removed' placeholder",
    ).toBeTruthy();
    expect(
      tombstone.querySelector("[data-tombstone]"),
      "the tombstone carries its data hook",
    ).not.toBeNull();
  });

  it("offers the author-only overflow menu on the viewer's own live message and not on the counterparty's", () => {
    const { container } = renderThread();
    // m2 is the owner/viewer's own, live, confirmed message → menu present.
    const own = container.querySelector('[data-message-id="m2"]')!;
    expect(
      own.querySelector('[aria-label="Message actions"]'),
      "the author's own live message offers the edit/delete overflow menu",
    ).not.toBeNull();
    // m1 is the counterparty's message → no management, no menu.
    const other = container.querySelector('[data-message-id="m1"]')!;
    expect(
      other.querySelector('[aria-label="Message actions"]'),
      "another party's message never offers the overflow menu",
    ).toBeNull();
    // m3 is the viewer's message but tombstoned → no menu on a tombstone.
    const ownTombstone = container.querySelector('[data-message-id="m3"]')!;
    expect(
      ownTombstone.querySelector('[aria-label="Message actions"]'),
      "a tombstone offers no overflow menu even for its author",
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// MessageBubble — the primitives the view composes, in isolation
// ---------------------------------------------------------------------------

describe("MessageBubble render coverage", () => {
  it("renders the body for a live message and the overflow menu when management is supplied", () => {
    const { container, getByText } = render(
      <MessageBubble
        message={message({ id: "b1", body: "hello there" })}
        authorName="Sam Owner"
        authorRole="Host"
        isViewer
        management={{ onEdit: vi.fn(), onDelete: vi.fn() }}
      />,
    );
    expect(getByText("hello there"), "a live message renders its body").toBeTruthy();
    expect(
      container.querySelector('[aria-label="Message actions"]'),
      "management wires the overflow menu",
    ).not.toBeNull();
  });

  it("suppresses the body and shows the tombstone for a deleted message, with no menu", () => {
    const { container, queryByText, getByText } = render(
      <MessageBubble
        message={message({ id: "b2", body: null, deletedAt: DAY_A })}
        authorName="Sam Owner"
        authorRole="Host"
        isViewer
        management={{ onEdit: vi.fn(), onDelete: vi.fn() }}
      />,
    );
    expect(getByText("Message removed"), "a deleted bubble renders the tombstone").toBeTruthy();
    expect(
      container.querySelector('[aria-label="Message actions"]'),
      "a tombstone never renders the overflow menu",
    ).toBeNull();
    expect(queryByText("a message body"), "no live body leaks on a tombstone").toBeNull();
  });

  it("surfaces an explicit failure state for a failed optimistic send (never silent)", () => {
    const { container, getByText } = render(
      <MessageBubble
        message={message({ id: "b3", body: "did this send?" })}
        authorName="Sam Owner"
        authorRole="Host"
        isViewer
        sendState="failed"
        onRetry={vi.fn()}
      />,
    );
    expect(
      container.querySelector('[data-send-state="failed"]'),
      "a failed send surfaces an explicit failure state",
    ).not.toBeNull();
    expect(getByText("Not delivered"), "the failure is legible, not silent").toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// ThreadSummaryCard — claims, tap-through, and citation degradation
// ---------------------------------------------------------------------------

describe("ThreadSummaryCard render coverage (AC-UI-1/2, AC-FN-8 mirrored)", () => {
  const claims: SummaryClaimView[] = [
    {
      text: "Priya reported the AC isn't cooling.",
      citations: [{ messageId: "r1", status: "resolved" }],
    },
    {
      text: "You promised to check the late checkout.",
      citations: [{ messageId: "gone", status: "removed" }],
    },
  ];

  it("renders claims expanded by default", () => {
    const { container, getByText } = render(<ThreadSummaryCard claims={claims} />);
    const card = container.querySelector("[data-thread-summary]")!;
    expect(card, "the summary card renders").not.toBeNull();
    expect(
      card.querySelector("button[aria-expanded]")!.getAttribute("aria-expanded"),
      "the summary opens expanded — the record is never hidden behind a tap",
    ).toBe("true");
    expect(getByText("Priya reported the AC isn't cooling."), "claim text renders").toBeTruthy();
  });

  it("taps a resolved claim through to its cited source message", () => {
    const { getByText } = render(
      <>
        <li id="msg-r1">source message</li>
        <ThreadSummaryCard claims={claims} />
      </>,
    );
    const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView");
    fireEvent.click(getByText("Priya reported the AC isn't cooling."));
    expect(
      scrollSpy,
      "tapping a resolved claim scrolls its cited source message into view",
    ).toHaveBeenCalled();
    scrollSpy.mockRestore();
  });

  it("degrades a claim whose cited source was removed to a 'removed' note, not a dangling jump", () => {
    const { getByText } = render(<ThreadSummaryCard claims={claims} />);
    const removedClaim = getByText("You promised to check the late checkout.");
    expect(
      removedClaim.textContent,
      "a claim citing a removed message shows a 'source message removed' note",
    ).toContain("source message removed");
    // It is NOT an interactive jump button (no resolved citation to jump to).
    expect(
      removedClaim.closest("button"),
      "a claim with only removed citations is not a tap-through button",
    ).toBeNull();
  });

  it("shows an empty-state note when there is nothing to summarize", () => {
    const { getByText } = render(<ThreadSummaryCard claims={[]} />);
    expect(
      getByText("Nothing to summarize yet."),
      "an empty summary renders a legible empty state",
    ).toBeTruthy();
  });

  it("collapses when the header is toggled", () => {
    const { container, queryByText } = render(<ThreadSummaryCard claims={claims} />);
    const toggle = container.querySelector("button[aria-expanded]")!;
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded"), "toggling collapses the card").toBe("false");
    expect(
      queryByText("Priya reported the AC isn't cooling."),
      "collapsed claims are hidden",
    ).toBeNull();
  });
});

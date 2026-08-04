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

// The staged-action launch path must never reach a mutating service. Mock the
// message mutators as spies so a regression that wires one into a summary action
// fails loudly (the card imports none today — this pins that). Mocking also
// keeps the real module's `db` out of jsdom.
vi.mock("@/lib/services/messageService", () => ({
  sendDirectMessage: vi.fn(),
  editMessage: vi.fn(),
  deleteMessage: vi.fn(),
}));

import { MessageBubble } from "@/components/a2ui/messages/MessageBubble";
import { PublicThread } from "@/components/a2ui/messages/PublicThread";
import {
  ThreadSummaryCard,
  type SummaryClaimView,
} from "@/components/a2ui/messages/ThreadSummaryCard";
import { ThreadView } from "@/components/a2ui/messages/ThreadView";
import type {
  PublicThreadData,
  SerializedMessage,
} from "@/components/a2ui/messages/thread-model";
import { SessionProvider } from "@/components/a2ui/session/SessionContext";
import type { GuestSession } from "@/lib/a2ui/session";
import {
  AgentLauncherProvider,
  useAgentLauncher,
} from "@/components/a2ui/owner-chrome/agent-launcher";
import { threadStagedActions } from "@/lib/agent/stagedRequest";
import * as messageService from "@/lib/services/messageService";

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

  it("highlights the cited source message on tap, then clears the highlight", () => {
    vi.useFakeTimers();
    try {
      const { getByText } = render(
        <>
          <li id="msg-r1" data-message-id="r1">
            source message
          </li>
          <ThreadSummaryCard claims={claims} />
        </>,
      );
      const target = document.getElementById("msg-r1")!;
      expect(
        target.hasAttribute("data-highlighted"),
        "the source message is not highlighted before the tap",
      ).toBe(false);

      fireEvent.click(getByText("Priya reported the AC isn't cooling."));
      expect(
        target.getAttribute("data-highlighted"),
        "tapping a claim highlights its cited source so the eye lands on it",
      ).toBe("true");

      // The highlight is transient — it clears itself so the thread doesn't stay lit.
      vi.advanceTimersByTime(2000);
      expect(
        target.hasAttribute("data-highlighted"),
        "the highlight clears after its brief window",
      ).toBe(false);
    } finally {
      vi.useRealTimers();
    }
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

// ---------------------------------------------------------------------------
// ThreadSummaryCard — staged action affordances (AC-UI-2 / AC-FN-1 mirrored)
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

describe("ThreadSummaryCard staged actions (AC-UI-2, launcher invariant)", () => {
  const claims: SummaryClaimView[] = [
    {
      text: "Priya reported the AC isn't cooling.",
      citations: [{ messageId: "r1", status: "resolved" }],
    },
  ];
  const ACTION_CONTEXT = {
    conversationId: "conv-1",
    counterpartyName: "Priya Raman",
  };

  function renderWithLauncher() {
    return render(
      <AgentLauncherProvider>
        <ThreadSummaryCard claims={claims} actionContext={ACTION_CONTEXT} />
        <LauncherReadout />
      </AgentLauncherProvider>,
    );
  }

  it("renders a staged action affordance for each thread action", () => {
    const { container, getByText } = renderWithLauncher();
    const buttons = container.querySelectorAll("[data-staged-action]");
    expect(
      Array.from(buttons).map((b) => b.getAttribute("data-staged-action")),
      "the card offers the thread's staged actions below the claims",
    ).toEqual(["draft_thread_reply", "open_work_order_from_thread"]);
    expect(getByText("Draft a reply"), "the reply action is labelled").toBeTruthy();
    expect(getByText("Create a work order"), "the work-order action is labelled").toBeTruthy();
  });

  it("omits the action row when no thread context is supplied", () => {
    const { container } = render(<ThreadSummaryCard claims={claims} />);
    expect(
      container.querySelector("[data-thread-summary-actions]"),
      "with no context the card renders no action row (e.g. isolation render)",
    ).toBeNull();
  });

  it("staging an action opens the sheet with pure data and mutates nothing", () => {
    const { container } = renderWithLauncher();
    const readout = container.querySelector("[data-launcher-readout]")!;
    expect(readout.getAttribute("data-sheet-open"), "the sheet starts closed").toBe(
      "false",
    );
    expect(readout.getAttribute("data-staged"), "nothing is staged before a tap").toBe(
      "",
    );

    const reply = container.querySelector<HTMLButtonElement>(
      '[data-staged-action="draft_thread_reply"]',
    )!;
    fireEvent.click(reply);

    // The action STAGED an ask and opened the sheet — it did not act inline.
    expect(readout.getAttribute("data-sheet-open"), "tapping an action opens the agent sheet").toBe(
      "true",
    );
    const staged = JSON.parse(readout.getAttribute("data-staged") || "null");
    expect(
      staged,
      "the staged descriptor is plain serialisable data — a round-trip that drops a field means a 'do' leaked into the 'ask'",
    ).toEqual(JSON.parse(JSON.stringify(threadStagedActions(ACTION_CONTEXT)[0])));
    expect(staged.request.kind, "the reply action stages a draft-reply intent").toBe(
      "draft_thread_reply",
    );

    // ZERO mutations: no message-service mutator was invoked by the launch path.
    for (const spy of [
      messageService.sendDirectMessage,
      messageService.editMessage,
      messageService.deleteMessage,
    ]) {
      expect(spy, "a summary action never mutates a message inline").toHaveBeenCalledTimes(0);
    }
  });
});

// ---------------------------------------------------------------------------
// PublicThread — the guest/contractor single-thread view (D9 / AC-UI-5)
//
// One conversation (never a thread list), the SAME bubble + composer as the
// owner view, and — crucially — NO summary card (an owner-only triage tool).
// Rendered through the real component in a SessionProvider, the way the public
// page mounts it.
// ---------------------------------------------------------------------------

describe("PublicThread guest/contractor single-thread view (AC-UI-5)", () => {
  const GUEST_SESSION: GuestSession = {
    kind: "guest",
    token: "gs_testtoken",
    conciergeUrl: "https://stayops.app/g/gs_testtoken",
    propertyName: "Harbor House",
    guestName: "Priya",
  };

  // The party's OWN thread, resolved server-side and handed across as plain JSON:
  // the guest authors as the booking id, the host as its own ref.
  const THREAD: PublicThreadData = {
    conversationId: "conv-guest-1",
    messages: [
      message({ id: "g1", senderRef: "booking-1", role: "user", body: "The AC isn't cooling", createdAt: DAY_A }),
      message({ id: "g2", senderRef: "seed-owner", role: "owner", body: "Dale is on his way", createdAt: DAY_A_LATER }),
    ],
    readState: [],
    viewer: { ref: "booking-1", name: "Priya", roleLabel: "Guest" },
    counterparty: { ref: "seed-owner", name: "Harbor House", roleLabel: "Host" },
  };

  function renderPublicThread(data: PublicThreadData = THREAD) {
    return render(
      <SessionProvider session={GUEST_SESSION}>
        <PublicThread data={data} onBack={vi.fn()} />
      </SessionProvider>,
    );
  }

  it("renders exactly ONE conversation from the tokenized thread — not a thread list", () => {
    const { container } = renderPublicThread();
    const threadViews = container.querySelectorAll("[data-thread-view]");
    expect(threadViews.length, "a single conversation renders, never a list").toBe(1);
    // The owner-only thread rail (the actual thread list) never appears here.
    expect(
      container.querySelector("[data-thread-rail-item]"),
      "the guest/contractor surface has no thread-list rail",
    ).toBeNull();
    // Both tokenized messages render in position via the shared bubble.
    expect(
      Array.from(container.querySelectorAll("[data-message-id]")).map((b) =>
        b.getAttribute("data-message-id"),
      ),
      "the thread's own messages render in send order",
    ).toEqual(["g1", "g2"]);
  });

  it("reuses the shared bubble + composer components", () => {
    const { container } = renderPublicThread();
    // Shared MessageBubble — its serif body + data hook.
    expect(
      container.querySelector('[data-message-id="g1"]'),
      "messages render through the shared MessageBubble",
    ).not.toBeNull();
    // Shared OwnerThreadComposer — its labelled message input.
    expect(
      container.querySelector('textarea[aria-label="Message"]'),
      "the shared composer mounts for the party to write + send",
    ).not.toBeNull();
  });

  it("shows NO summary card — the summary is an owner-only tool", () => {
    const { container } = renderPublicThread();
    expect(
      container.querySelector("[data-thread-summary]"),
      "the guest/contractor side never renders the owner summary card",
    ).toBeNull();
  });

  it("offers no edit/delete overflow menu, even on the viewer's own message", () => {
    const { container } = renderPublicThread();
    // g1 is the guest/viewer's own live message; management is off on this
    // surface (read + send only), so no overflow menu is wired anywhere.
    expect(
      container.querySelector('[aria-label="Message actions"]'),
      "the read+send public thread wires no author-only lifecycle menu",
    ).toBeNull();
  });

  it("renders a legible empty conversation when the thread has no messages yet", () => {
    const empty: PublicThreadData = {
      conversationId: null,
      messages: [],
      readState: [],
      viewer: { ref: "", name: "Priya", roleLabel: "Guest" },
      counterparty: { ref: "host", name: "Harbor House", roleLabel: "Host" },
    };
    const { container, getByText } = renderPublicThread(empty);
    expect(container.querySelector("[data-thread-view]"), "one conversation still renders").not.toBeNull();
    expect(getByText("No messages in this thread yet."), "an empty thread reads legibly").toBeTruthy();
    expect(
      container.querySelector('textarea[aria-label="Message"]'),
      "the composer is present so a first message can be sent",
    ).not.toBeNull();
  });
});

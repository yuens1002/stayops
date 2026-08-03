"use client";

/**
 * `<PublicSurface />` — the view switcher for the tokenized public surfaces
 * (Iteration 2A, D8; AC-FN-3 — extended for messaging in Iteration 3 / D9).
 *
 * Landing is the DEFAULT view; entering the chat stream is an EXPLICIT
 * transition (`onEnterChat`, driven by the guest "My reservation" CTA or the
 * composer). Iteration 3 adds a third view — the guest/contractor single-thread
 * `messages` view (D9), opened from the composer's Messages nav chip via
 * `PublicViewContext`. This component owns only that presentation state — it
 * reads the session and the envelope feed through hooks and imports no
 * transport, so the M1 real-SSE swap seam (mounted once in `<AgentSurface />`)
 * is untouched.
 */
import { useMemo, useState } from "react";

import { AgentStream } from "./AgentStream";
import { JobBreadcrumb } from "./contractor/JobBreadcrumb";
import { ContractorReviseBar } from "./contractor/ReviseSubmission";
import { ContractorLanding } from "./landing/ContractorLanding";
import { GuestLanding } from "./landing/GuestLanding";
import { PublicThread } from "./messages/PublicThread";
import type { PublicThreadData } from "./messages/thread-model";
import { PublicViewProvider } from "./PublicViewContext";
import { useSession } from "./session/SessionContext";

type PublicView = "landing" | "chat" | "messages";

export function PublicSurface({
  messageThread,
}: {
  /** The party's own single-thread history (D9), resolved server-side from the
   * token. The Messages nav chip switches to it; absent only if the thread could
   * not be resolved, in which case the chip stays inert. */
  messageThread?: PublicThreadData;
}) {
  const session = useSession();
  const [view, setView] = useState<PublicView>("landing");

  // The Messages chip (rendered deep in the composer) opens the thread view; the
  // navigation is exposed through context so it needs no prop-drilling. Wired
  // only when a thread resolved, so the chip is inert if there is nothing to open.
  const viewApi = useMemo(
    () =>
      messageThread ? { openMessages: () => setView("messages") } : null,
    [messageThread],
  );

  let body: React.ReactNode;
  if (view === "messages" && messageThread) {
    body = (
      <PublicThread data={messageThread} onBack={() => setView("landing")} />
    );
  } else if (view === "chat") {
    // The contractor "chat" view is a work-order drill-down: the breadcrumb
    // replaces the landing header and the composer is dropped, so the composer
    // lives on the landing only (D9 / AC-UI-9). The guest concierge keeps the
    // full stream (link pill + composer).
    body =
      session.kind === "contractor" ? (
        <AgentStream
          header={<JobBreadcrumb onHome={() => setView("landing")} />}
          showComposer={false}
          // The dropped-composer action slot holds the window-aware "Revise
          // submission" affordance for the active work order (D10 / AC-UI-7).
          footer={<ContractorReviseBar />}
        />
      ) : (
        <AgentStream />
      );
  } else {
    const enterChat = () => setView("chat");
    body =
      session.kind === "guest" ? (
        <GuestLanding onEnterChat={enterChat} />
      ) : (
        <ContractorLanding onEnterChat={enterChat} />
      );
  }

  return <PublicViewProvider value={viewApi}>{body}</PublicViewProvider>;
}

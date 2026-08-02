"use client";

/**
 * `<PublicSurface />` — the view switcher for the tokenized public surfaces
 * (Iteration 2A, D8; AC-FN-3).
 *
 * Landing is the DEFAULT view; entering the chat stream is an EXPLICIT
 * transition (`onEnterChat`, driven by the guest "My reservation" CTA or the
 * composer). This component owns only that presentation state — it reads the
 * session and the envelope feed through hooks and imports no transport, so the
 * M1 real-SSE swap seam (mounted once in `<AgentSurface />`) is untouched.
 */
import { useState } from "react";

import { AgentStream } from "./AgentStream";
import { JobBreadcrumb } from "./contractor/JobBreadcrumb";
import { ContractorReviseBar } from "./contractor/ReviseSubmission";
import { ContractorLanding } from "./landing/ContractorLanding";
import { GuestLanding } from "./landing/GuestLanding";
import { useSession } from "./session/SessionContext";

export function PublicSurface() {
  const session = useSession();
  const [view, setView] = useState<"landing" | "chat">("landing");

  if (view === "chat") {
    // The contractor "chat" view is a work-order drill-down: the breadcrumb
    // replaces the landing header and the composer is dropped, so the composer
    // lives on the landing only (D9 / AC-UI-9). The guest concierge keeps the
    // full stream (link pill + composer).
    if (session.kind === "contractor") {
      return (
        <AgentStream
          header={<JobBreadcrumb onHome={() => setView("landing")} />}
          showComposer={false}
          // The dropped-composer action slot holds the window-aware "Revise
          // submission" affordance for the active work order (D10 / AC-UI-7).
          footer={<ContractorReviseBar />}
        />
      );
    }
    return <AgentStream />;
  }

  const enterChat = () => setView("chat");
  return session.kind === "guest" ? (
    <GuestLanding onEnterChat={enterChat} />
  ) : (
    <ContractorLanding onEnterChat={enterChat} />
  );
}

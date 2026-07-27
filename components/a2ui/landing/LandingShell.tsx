"use client";

/**
 * `<LandingShell />` — the full-height column shared by the guest and contractor
 * landing pages (Iteration 2A, D8).
 *
 * Landing is the DEFAULT view of each tokenized public surface; entering the
 * chat stream is an explicit transition (`onEnterChat`, wired through the
 * composer / a primary CTA). The shell lays out a scrollable content region
 * with the composer and footer pinned to the bottom — mirroring the chat
 * stream's own column so the transition is seamless.
 */
import type { ReactNode } from "react";

import { Composer } from "../Composer";
import { PublicFooter } from "../PublicFooter";
import { useSession } from "../session/SessionContext";

export function LandingShell({
  children,
  onEnterChat,
}: {
  children: ReactNode;
  onEnterChat: () => void;
}) {
  const session = useSession();
  return (
    <div
      data-public-view="landing"
      data-landing={session.kind}
      className="flex min-h-dvh min-w-0 flex-1 flex-col bg-surface-cream"
    >
      <div className="flex flex-1 flex-col overflow-y-auto px-4 py-5">
        {children}
      </div>
      <Composer onActivate={onEnterChat} />
      <PublicFooter />
    </div>
  );
}

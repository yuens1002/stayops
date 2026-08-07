/**
 * Owner `(app)` shell — Track F / D6.
 *
 * Wraps the four read-only owner pages (Properties · Calendar · Jobs ·
 * Messages) in the persistent owner chrome: the responsive page nav, the
 * floating agent FAB, and the summonable agent sheet (all in `OwnerChrome`).
 * The chrome mounts once here so it floats over every page and survives
 * navigation between them (owner spec §2). Route group `(app)` adds no URL
 * segment — pages live at `/properties`, `/calendar`, `/jobs`, `/messages`.
 *
 * Content column: full-width up to a 1280px cap (`max-w-7xl`, design-pass D2 /
 * AC-UI-2) — no longer the over-constrained `max-w-3xl`. The nav is a single
 * fixed bar that docks to the BOTTOM on mobile and relocates to the TOP at
 * `lg` (see `OwnerChrome`), so the content reserves bottom space on mobile
 * (`pb-28`, clearing nav + FAB) and top space on desktop (`lg:pt-24`).
 */
import type { ReactNode } from "react";

import { AgentLauncherProvider } from "@/components/a2ui/owner-chrome/agent-launcher";
import { OwnerAgentMount } from "@/components/a2ui/owner-chrome/OwnerAgentMount";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <AgentLauncherProvider>
      <div className="flex-1">
        <div className="mx-auto w-full max-w-7xl px-4 pt-6 pb-28 lg:pt-24 lg:pb-10">
          {children}
        </div>
        {/* Server component: rehydrates the owner transcript + pending confirms
            from Postgres (D5) and mounts the live agent chrome (D4). */}
        <OwnerAgentMount />
      </div>
    </AgentLauncherProvider>
  );
}

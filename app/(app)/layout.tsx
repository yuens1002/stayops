/**
 * Owner `(app)` shell — Track F / D6.
 *
 * Wraps the four read-only owner pages (Properties · Calendar · Jobs ·
 * Messages) in the persistent owner chrome: the bottom anchor nav, the
 * floating agent FAB, and the summonable agent sheet (all in `OwnerChrome`).
 * The chrome mounts once here so it floats over every page and survives
 * navigation between them (owner spec §2). Route group `(app)` adds no URL
 * segment — pages live at `/properties`, `/calendar`, `/jobs`, `/messages`.
 *
 * The content column reserves bottom space (`pb-28`) so the fixed nav + FAB
 * never cover the last rows.
 */
import type { ReactNode } from "react";

import { OwnerChrome } from "@/components/a2ui/owner-chrome/OwnerChrome";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex-1">
      <div className="mx-auto w-full max-w-3xl px-4 pt-6 pb-28">{children}</div>
      <OwnerChrome />
    </div>
  );
}

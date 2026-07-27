/**
 * `(public)` route-group shell — Track F / D7 (AC-UI-7).
 *
 * The tokenized, no-account surfaces (guest concierge `/g/[token]`, contractor
 * job link `/wo/[token]`) are chat-first and phone-width: a single centred
 * column that is full-bleed at 390px and capped on larger screens. `min-w-0`
 * + `overflow-x-hidden` guarantee no horizontal scroll on mobile — the stream's
 * own content scrolls vertically inside `<AgentStream />`.
 */
import type { ReactNode } from "react";

export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div
      data-public-shell
      className="mx-auto flex min-h-dvh w-full max-w-[430px] min-w-0 flex-col overflow-x-hidden bg-surface-cream"
    >
      {children}
    </div>
  );
}

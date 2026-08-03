/**
 * `MessageAvatar` — the per-bubble sender avatar (Iteration 3 / D5; owner spec:
 * "day-grouped bubbles with sender avatar"). Shared by the owner thread view and
 * the guest/contractor single-thread view (D9).
 *
 * The viewer (the host reading their own inbox) reads as a house glyph in the
 * accent tint; the counterparty reads as their name initials on a muted well.
 * Presentational, no state — safe inside a server or client tree.
 */
import { HouseIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { initials } from "./thread-model";

export function MessageAvatar({
  name,
  isViewer,
}: {
  name: string;
  isViewer: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-8 shrink-0 select-none items-center justify-center rounded-full text-[11px] font-semibold",
        isViewer
          ? "bg-accent-tint text-accent-strong"
          : "bg-muted text-muted-foreground",
      )}
    >
      {isViewer ? <HouseIcon className="size-4" /> : initials(name)}
    </span>
  );
}

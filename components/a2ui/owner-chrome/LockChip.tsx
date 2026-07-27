/**
 * `LockChip` — Track F / D6 (owner spec §2).
 *
 * The read-only marker every owner page carries in its header: "Read-only ·
 * changes via agent". Owner pages are pure views of state — no edit buttons,
 * no forms (owner spec §1) — and this chip is the standing reminder that every
 * mutation goes through the agent (the FAB).
 *
 * Server component: pure presentation, no interactivity.
 */
import { LockIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export function LockChip({ className }: { className?: string }) {
  return (
    <span
      data-owner-chrome="lock-chip"
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-4xl bg-surface-paper px-2.5 py-1 text-xs font-medium text-muted-foreground ring-1 ring-card-border",
        className,
      )}
    >
      <LockIcon className="size-3" aria-hidden="true" />
      Read-only · changes via agent
    </span>
  );
}

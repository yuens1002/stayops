"use client";

/**
 * `TriageLauncherTile` — Iteration 2B / D7 (AC-FN-1).
 *
 * One NEEDS-YOU row, wired as an agent launcher. Tapping it stages the item's
 * agent request (via the pure `stageTriageItem` mapper) and opens the owner
 * agent sheet with that ask pre-loaded and the entity in context — it mutates
 * NOTHING. This component imports the launcher hook and the pure staged-request
 * mapper ONLY; it has no path to a mutating service, which is the invariant the
 * dashboard depends on (plan.md's load-bearing rule).
 *
 * Visual anatomy matches the 2A row: scanning source eyebrow → title → detail →
 * the staged action as the leading CTA. The whole row is a single `<button>` so
 * it is keyboard-operable (Enter/Space) and announced as the action it is.
 */
import { stageTriageItem } from "@/lib/agent/stagedRequest";
import type { TriageItem, TriageSource } from "@/lib/services/triageService";

import { useAgentLauncher } from "./agent-launcher";

/** Source → scanning eyebrow. Data-driven so a new source forces a label here. */
const TRIAGE_SOURCE_LABEL: Record<TriageSource, string> = {
  work_order_review: "Review",
  flagged_turnover: "Turnover",
  pending_confirm: "Confirm",
  unmatched_email: "Email",
};

export function TriageLauncherTile({ item }: { item: TriageItem }) {
  const { launch } = useAgentLauncher();

  return (
    <li
      data-triage-item={item.id}
      data-triage-source={item.source}
      className="border-b border-divider first:pt-0 last:border-b-0"
    >
      <button
        type="button"
        data-agent-launch
        onClick={() => launch(stageTriageItem(item))}
        className="flex w-full flex-col gap-1.5 rounded-md py-3 text-left outline-none transition-colors hover:bg-accent-tint/40 focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
          {TRIAGE_SOURCE_LABEL[item.source]}
        </span>
        <span className="font-heading text-sm font-semibold text-foreground">
          {item.title}
        </span>
        <span className="font-prose text-sm text-muted-foreground">
          {item.detail}
        </span>
        <span className="font-heading text-xs font-bold text-primary">
          {item.actionLabel} &rarr;
        </span>
      </button>
    </li>
  );
}

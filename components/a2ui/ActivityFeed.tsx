/**
 * `<ActivityFeed />` — Iteration 2B / D6 (AC-UI-3). The ONE activity-feed
 * renderer, shared by the owner dashboard's RECENT ACTIVITY section
 * (`app/(app)/page.tsx`) and the contractor landing's "Recent activity" section
 * (which shipped static in 2A/D8 — this is what it swaps to). Both surfaces
 * consume the live `activityService` (D5) shape: day-grouped, reverse-chron
 * entries, each carrying its `actorClass` so the feed can say *you did it / the
 * agent did it for you / the system did it* (AC-FN-5).
 *
 * Division of labour: the service decides the neutral one-line `summary` and the
 * three-way attribution; this component owns only the actor-aware phrasing (the
 * lead-in that makes the attribution visible) and the status dot. No data is
 * re-derived, no queries, no state.
 *
 * Typography rule (2A §8): day headers and the actor lead-in are sans labels;
 * the summary is serif prose; numerals stay in prose (never mono). Every dot and
 * attribution colour is a semantic token, never a literal — and the three actor
 * classes get three DISTINCT hues (green / blue / muted), so owner- and
 * agent-driven rows never collapse to the same colour.
 *
 * Presentational + server-safe (no `"use client"`): renders in the owner
 * dashboard's server tree and inside the contractor landing's client tree alike.
 */
import { formatShortDate } from "@/lib/format";
import type {
  ActivityDay,
  ActivityEntry,
  ActorClass,
} from "@/lib/services/activityService";
import { cn } from "@/lib/utils";

/**
 * Actor class → the sans lead-in that voices the attribution, plus its semantic
 * colour and matching dot. Single source of truth so a new {@link ActorClass}
 * forces a phrasing decision here rather than rendering an unattributed row. The
 * three hues are deliberately distinct; a failed action overrides the dot to
 * destructive below (the attribution — who — is independent of the outcome —
 * whether it worked).
 */
const ATTRIBUTION: Record<
  ActorClass,
  { label: string; text: string; dot: string }
> = {
  owner_initiated: { label: "You", text: "text-accent", dot: "bg-accent" },
  agent_executed: {
    label: "The agent",
    text: "text-status-routine",
    dot: "bg-status-routine",
  },
  system: {
    label: "The system",
    text: "text-muted-foreground",
    dot: "bg-muted-foreground",
  },
};

function ActivityRow({ entry }: { entry: ActivityEntry }) {
  const attr = ATTRIBUTION[entry.actorClass];
  return (
    <li
      data-activity-entry={entry.id}
      data-actor-class={entry.actorClass}
      className="flex items-start gap-2"
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-1.5 size-1.5 shrink-0 rounded-full",
          entry.ok ? attr.dot : "bg-destructive",
        )}
      />
      <p className="min-w-0 flex-1 font-prose text-sm text-foreground">
        <span className={cn("font-heading font-semibold", attr.text)}>
          {attr.label}
        </span>
        <span className="text-muted-foreground"> — </span>
        {entry.summary}
      </p>
    </li>
  );
}

export function ActivityFeed({
  days,
  emptyLabel = "No recent activity yet.",
}: {
  days: readonly ActivityDay[];
  /** All-clear copy when the stream is empty — never a blank box or spinner. */
  emptyLabel?: string;
}) {
  if (days.length === 0) {
    return (
      <p
        data-activity-empty
        className="font-prose text-sm text-muted-foreground"
      >
        {emptyLabel}
      </p>
    );
  }

  return (
    <div data-activity-feed className="flex flex-col gap-3">
      {days.map((day) => (
        <div key={day.date}>
          <p className="mt-1 mb-1.5 font-heading text-[0.7rem] font-bold tracking-wide text-muted-foreground uppercase">
            {formatShortDate(day.date)}
          </p>
          <ul className="flex flex-col gap-2">
            {day.entries.map((entry) => (
              <ActivityRow key={entry.id} entry={entry} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

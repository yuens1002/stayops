"use client";

/**
 * `<ContractorLanding />` — the default view of the contractor job surface
 * (`/wo/[token]`, Iteration 2A D8; contractor spec §2 arrival state).
 *
 * Dotted sans title → accent rule → serif-italic work-hub subtitle → a
 * Recent-activity feed grouped by date (dot tone: accent = in progress, red =
 * flagged, green = done). Static/fixture-fed here; live data is 2B. The
 * explicit transition into the chat stream is the composer (`<LandingShell />`).
 */
import type { ActivityTone } from "@/lib/a2ui/session";

import { useSession } from "../session/SessionContext";

import { LandingHeader } from "./LandingHeader";
import { LandingShell } from "./LandingShell";

/** Dot tone → semantic status color (never a literal). */
const TONE_DOT: Record<ActivityTone, string> = {
  active: "bg-accent",
  flagged: "bg-destructive",
  done: "bg-status-success",
  muted: "bg-muted-foreground",
};

export function ContractorLanding({
  onEnterChat,
}: {
  onEnterChat: () => void;
}) {
  const session = useSession();
  if (session.kind !== "contractor") return null;

  return (
    <LandingShell onEnterChat={onEnterChat}>
      <LandingHeader
        title={`Hey ${session.contractorName}`}
        subtitle={session.workHubBlurb}
        subtitleItalic
      />

      <section className="mt-6">
        <h2 className="mb-2 font-heading text-xs font-bold text-foreground">
          {session.recentActivityLabel}
        </h2>
        {session.recentActivity.map((group) => (
          <div key={group.dateLabel}>
            <p className="mt-3 mb-1 font-heading text-[0.7rem] font-bold tracking-wide text-muted-foreground uppercase">
              {group.dateLabel}
            </p>
            <ul className="flex flex-col gap-2">
              {group.items.map((item) => (
                <li key={item.id} className="flex items-start gap-2">
                  <span
                    aria-hidden="true"
                    className={`mt-1.5 size-1.5 shrink-0 rounded-full ${TONE_DOT[item.tone]}`}
                  />
                  <span className="min-w-0 flex-1 font-prose text-sm text-foreground">
                    {item.text}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </LandingShell>
  );
}

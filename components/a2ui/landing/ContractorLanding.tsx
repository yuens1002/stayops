"use client";

/**
 * `<ContractorLanding />` — the default view of the contractor job surface
 * (`/wo/[token]`, Iteration 2A D8; contractor spec §2 arrival state).
 *
 * Dotted sans title → accent rule → serif-italic work-hub subtitle → the shared
 * `<ActivityFeed />` (2B/D6): the same day-grouped, actor-attributed feed the
 * owner dashboard renders, reading the session's `activityDays`. The explicit
 * transition into the chat stream is the composer (`<LandingShell />`).
 */
import { ActivityFeed } from "../ActivityFeed";
import { useSession } from "../session/SessionContext";

import { LandingHeader } from "./LandingHeader";
import { LandingShell } from "./LandingShell";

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
        <ActivityFeed days={session.activityDays} />
      </section>
    </LandingShell>
  );
}

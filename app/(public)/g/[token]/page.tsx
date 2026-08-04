/**
 * Guest concierge shell — Track F / D7 (AC-UI-7).
 *
 * The tokenized guest surface (`/g/[token]`, guest spec §2). Resolves the token
 * to a session (stubbed from fixture data this track) and mounts
 * `<AgentSurface />` with a scripted arrival stream: assistant greeting →
 * reservation card → house rules → a report-a-problem confirmation, all
 * dispatched through the real catalog renderer.
 */
import type { Metadata } from "next";

import { AgentSurface } from "@/components/a2ui/AgentSurface";
import type { ServerEnvelope } from "@/lib/a2ui/protocol";
import { surfaceEnvelopeSchema } from "@/lib/a2ui/protocol";
import type { GuestSession } from "@/lib/a2ui/session";
import { resolvePublicThread } from "@/lib/messaging/publicThread";

import guestReservation from "@/lib/a2ui/fixtures/guest-reservation.json";
import guestHouseRules from "@/lib/a2ui/fixtures/guest-house-rules.json";
import guestWoConfirmation from "@/lib/a2ui/fixtures/guest-wo-confirmation.json";

export const metadata: Metadata = {
  title: "Your concierge — StayOps",
};

// Resolves the guest's own message thread from the DB (tokenized), so this page
// can't be prerendered against a build-time DB.
export const dynamic = "force-dynamic";

function buildGuestStream(): ServerEnvelope[] {
  return [
    {
      type: "message",
      messageId: "msg-guest-welcome",
      role: "assistant",
      content:
        "Happy Friday, Jordan — welcome to Harbor House. Here's your reservation; ask me anything about the space or report a problem any time.",
    },
    surfaceEnvelopeSchema.parse(guestReservation),
    {
      type: "message",
      messageId: "msg-guest-rules",
      role: "assistant",
      content: "A quick reminder of the house rules for your stay:",
    },
    surfaceEnvelopeSchema.parse(guestHouseRules),
    {
      type: "message",
      messageId: "msg-guest-wo",
      role: "assistant",
      content:
        "Got it — I've filed that maintenance request. Here's your confirmation:",
    },
    surfaceEnvelopeSchema.parse(guestWoConfirmation),
  ];
}

export default async function GuestConciergePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // Token → session resolves server-side at M1; stubbed from fixtures here.
  const session: GuestSession = {
    kind: "guest",
    token,
    conciergeUrl: `https://stayops.app/g/${token}`,
    propertyName: "Harbor House",
    guestName: "Jordan",
  };

  // The guest's OWN single-thread history (D9) — reachable from the Messages nav
  // chip. Tokenized isolation is enforced by the resolver; this is real DB data,
  // separate from the fixture concierge stream above.
  const messageThread = await resolvePublicThread("guest", token, {
    viewerName: session.guestName,
    viewerRole: "Guest",
    hostName: session.propertyName,
  });

  return (
    <AgentSurface
      session={session}
      stream={buildGuestStream()}
      messageThread={messageThread}
    />
  );
}

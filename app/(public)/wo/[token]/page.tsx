/**
 * Contractor job shell — Track F / D7 (AC-UI-7).
 *
 * The tokenized contractor surface (`/wo/[token]`, contractor spec §2). Resolves
 * the contact-scoped token to a session (stubbed from fixture data this track)
 * and mounts `<AgentSurface />` with a scripted arrival stream: assistant day
 * summary → work-order cards → job details → the in-progress checklist, all
 * dispatched through the real catalog renderer.
 */
import type { Metadata } from "next";

import { AgentSurface } from "@/components/a2ui/AgentSurface";
import type { ServerEnvelope } from "@/lib/a2ui/protocol";
import { surfaceEnvelopeSchema } from "@/lib/a2ui/protocol";
import type { ContractorSession } from "@/lib/a2ui/session";

import contractorWoCard from "@/lib/a2ui/fixtures/contractor-wo-card.json";
import contractorJobDetails from "@/lib/a2ui/fixtures/contractor-job-details.json";
import contractorChecklist from "@/lib/a2ui/fixtures/contractor-checklist-in-progress.json";

export const metadata: Metadata = {
  title: "Your jobs — StayOps",
};

function buildContractorStream(): ServerEnvelope[] {
  return [
    {
      type: "message",
      messageId: "msg-wo-welcome",
      role: "assistant",
      content:
        "Hey Marisol — 1 job today · Unit 2B at 11:00 AM · $85 on approval. Here's what's on:",
    },
    surfaceEnvelopeSchema.parse(contractorWoCard),
    {
      type: "message",
      messageId: "msg-wo-details",
      role: "assistant",
      content: "Access and supplies for Unit 2B:",
    },
    surfaceEnvelopeSchema.parse(contractorJobDetails),
    {
      type: "message",
      messageId: "msg-wo-checklist",
      role: "assistant",
      content:
        "Open the checklist when you're on-site — every required step, photo, and stock level has to be done before you can submit.",
    },
    surfaceEnvelopeSchema.parse(contractorChecklist),
  ];
}

export default async function ContractorJobPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // Token → session resolves server-side at M1; stubbed from fixtures here.
  const session: ContractorSession = {
    kind: "contractor",
    token,
    jobUrl: `https://stayops.app/wo/${token}`,
    contractorName: "Marisol",
    daySummary: "1 job today · Unit 2B at 11:00 AM · $85 on approval",
  };

  return (
    <AgentSurface session={session} stream={buildContractorStream()} />
  );
}

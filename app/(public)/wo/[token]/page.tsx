/**
 * Contractor job shell — Track F / D7, landing + drill-down in the design pass
 * (D8–D9).
 *
 * The tokenized contractor surface (`/wo/[token]`, contractor spec §2). Resolves
 * the contact-scoped token to a session (stubbed from fixture data this track)
 * and mounts `<AgentSurface />`. The landing is the default view (D8); tapping
 * the composer drills into a work order, where the breadcrumb replaces the
 * header and the composer is dropped (D9). One stream per work order is built
 * from the catalog fixtures so the breadcrumb's WO dropdown can switch between
 * siblings — the active work order selects which stream the seam replays.
 */
import type { Metadata } from "next";

import {
  AgentSurface,
  type WorkOrderStreams,
} from "@/components/a2ui/AgentSurface";
import type { ServerEnvelope } from "@/lib/a2ui/protocol";
import { surfaceEnvelopeSchema } from "@/lib/a2ui/protocol";
import type { ContractorSession, WorkOrderNav } from "@/lib/a2ui/session";
import { reviseAffordance } from "@/lib/a2ui/edit-window";
import { resolvePublicThread } from "@/lib/messaging/publicThread";
import { formatWorkOrderNumber } from "@/lib/format";

import contractorWoCard from "@/lib/a2ui/fixtures/contractor-wo-card.json";
import contractorJobDetails from "@/lib/a2ui/fixtures/contractor-job-details.json";
import contractorChecklist from "@/lib/a2ui/fixtures/contractor-checklist-in-progress.json";
import contractorChecklistSubmitted from "@/lib/a2ui/fixtures/contractor-checklist-submitted.json";
import {
  CONTRACTOR_ACTIVITY_DAYS,
  CONTRACTOR_ACTIVITY_LABEL,
} from "@/lib/a2ui/landing-fixtures/contractor-activity";

export const metadata: Metadata = {
  title: "Your jobs — StayOps",
};

// Resolves the contractor's own message thread from the DB (tokenized), so this
// page can't be prerendered against a build-time DB.
export const dynamic = "force-dynamic";

/**
 * Wrap one card from the multi-card `contractor-wo-card` fixture in its own
 * surface envelope, so each work order's drill-down shows just that job.
 */
function woCardSurface(componentIndex: number, surfaceId: string): ServerEnvelope {
  return surfaceEnvelopeSchema.parse({
    type: "surface",
    surfaceId,
    components: [contractorWoCard.components[componentIndex]],
    dataModel: contractorWoCard.dataModel,
  });
}

/** WO #482 — the in-progress turnover: card → job details → live checklist. */
function stream482(): ServerEnvelope[] {
  return [
    {
      type: "message",
      messageId: "msg-wo-482-open",
      role: "assistant",
      content:
        "Unit 2B turnover — due today at 11:00 AM · $85 on approval. Here's the job:",
    },
    woCardSurface(0, "sfc-wo-482"),
    {
      type: "message",
      messageId: "msg-wo-482-details",
      role: "assistant",
      content: "Access and supplies for Unit 2B:",
    },
    surfaceEnvelopeSchema.parse(contractorJobDetails),
    {
      type: "message",
      messageId: "msg-wo-482-checklist",
      role: "assistant",
      content:
        "Open the checklist when you're on-site — every required step, photo, and stock level has to be done before you can submit.",
    },
    surfaceEnvelopeSchema.parse(contractorChecklist),
  ];
}

/** WO #485 — a newly offered job awaiting acceptance (contractor spec §3). */
function stream485(): ServerEnvelope[] {
  return [
    {
      type: "message",
      messageId: "msg-wo-485-open",
      role: "assistant",
      content:
        "New job offered — Sunset Cabin turnover on Aug 18. Accept to add it to your list; message the owner if you can't take it.",
    },
    woCardSurface(1, "sfc-wo-485"),
  ];
}

/**
 * WO #481 — a job already submitted for review: card → the read-only checklist
 * mirror (D9 / AC-UI-6). The submitted status locks `WorkOrderChecklist` into
 * its read-only mirror — every step, note, photo, and stock answer visible but
 * inert — so the contractor can see what they turned in without editing it.
 */
function stream481(): ServerEnvelope[] {
  return [
    {
      type: "message",
      messageId: "msg-wo-481-open",
      role: "assistant",
      content:
        "Unit 2B turnover — submitted and waiting on the owner's review. It's still ahead of the due time, so you can pull it back and revise it if you need to. Here's what you turned in:",
    },
    woCardSurface(2, "sfc-wo-481"),
    surfaceEnvelopeSchema.parse(contractorChecklistSubmitted),
  ];
}

const WORK_ORDERS: WorkOrderNav[] = [
  { id: "wo-482", ref: formatWorkOrderNumber("wo-482"), title: "Turnover · Unit 2B" },
  {
    id: "wo-485",
    ref: formatWorkOrderNumber("wo-485"),
    title: "Turnover · Sunset Cabin",
  },
  {
    id: "wo-481",
    ref: formatWorkOrderNumber("wo-481"),
    title: "Turnover · Unit 2B (submitted)",
  },
];

const WORK_ORDER_STREAMS: WorkOrderStreams = {
  "wo-482": stream482(),
  "wo-485": stream485(),
  "wo-481": stream481(),
};

export default async function ContractorJobPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;

  // D10 / AC-UI-7 — attach the server-computed edit window to the submitted work
  // order (WO #481), driven by the frozen `isWorkOrderEditable` via
  // `reviseAffordance`. Its due time is set a few days out so this stubbed
  // surface stays inside the window (the enabled affordance) whenever it renders;
  // the DB status vocabulary (`submitted_for_review`) is what the predicate reads.
  const now = new Date();
  const wo481DueAt = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
  const workOrders: WorkOrderNav[] = WORK_ORDERS.map((wo) =>
    wo.id === "wo-481"
      ? {
          ...wo,
          editWindow: reviseAffordance(
            { status: "submitted_for_review", scheduledAt: wo481DueAt },
            now,
          ),
        }
      : wo,
  );

  // Token → session resolves server-side at M1; stubbed from fixtures here.
  const session: ContractorSession = {
    kind: "contractor",
    token,
    jobUrl: `https://stayops.app/wo/${token}`,
    contractorName: "Marisol",
    daySummary: "1 job today · Unit 2B at 11:00 AM · $85 on approval",
    workHubBlurb:
      "This is your work hub — Messages reaches the owner, Calendar shows what's ahead, Jobs is where you submit work.",
    recentActivityLabel: CONTRACTOR_ACTIVITY_LABEL,
    activityDays: CONTRACTOR_ACTIVITY_DAYS,
    workOrders,
  };

  // The contractor's OWN single-thread history (D9) — reachable from the Messages
  // nav chip. Tokenized isolation is enforced by the resolver; separate from the
  // fixture work-order streams above.
  const messageThread = await resolvePublicThread("contractor", token, {
    viewerName: session.contractorName,
    viewerRole: "Contractor",
    hostName: "Your host",
  });

  return (
    <AgentSurface
      session={session}
      workOrderStreams={WORK_ORDER_STREAMS}
      messageThread={messageThread}
    />
  );
}

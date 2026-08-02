/**
 * Contractor landing recent-activity fixture — Iteration 2B / D6.
 *
 * The tokenized contractor surface has no backend until M1, so its landing
 * feeds `<ActivityFeed />` from this fixture rather than the live
 * `getActivityFeed()` service (that is the owner dashboard's data source). The
 * fixture is authored in the exact `ActivityDay[]` shape the service returns —
 * day-grouped, reverse-chronological, each entry carrying its `actorClass` —
 * so the real token→session resolver (M1) can drop in live data with no UI
 * change. It deliberately exercises all three attribution classes
 * (owner-initiated / agent-executed / system) so the feed's actor-aware
 * phrasing is visible on the contractor surface (AC-UI-3).
 */
import type { ActivityDay } from "@/lib/services/activityService";

export const CONTRACTOR_ACTIVITY_LABEL = "Recent activity · July 2026";

export const CONTRACTOR_ACTIVITY_DAYS: ActivityDay[] = [
  {
    date: "2026-07-22",
    entries: [
      {
        id: "act-479-approve",
        source: "tool_invocation",
        actor: "owner_via_agent",
        actorClass: "owner_initiated",
        summary: "Approved Cedar Loft turnover (WO #479) and paid $85.00",
        toolName: "approve_work_order",
        entityRefs: { workOrderId: "wo-479" },
        href: null,
        ok: true,
        occurredAt: new Date("2026-07-22T15:04:00Z"),
      },
      {
        id: "act-482-flag",
        source: "tool_invocation",
        actor: "contractor",
        actorClass: "agent_executed",
        summary: "Flagged low stock — coffee pods running out at Harbor House",
        toolName: "flag_supply",
        entityRefs: { unitId: "unit-harbor" },
        href: null,
        ok: true,
        occurredAt: new Date("2026-07-22T09:12:00Z"),
      },
    ],
  },
  {
    date: "2026-07-19",
    entries: [
      {
        id: "act-476-start",
        source: "tool_invocation",
        actor: "contractor",
        actorClass: "agent_executed",
        summary: "Started Ridge House deep clean (WO #476)",
        toolName: "start_work_order",
        entityRefs: { workOrderId: "wo-476" },
        href: null,
        ok: true,
        occurredAt: new Date("2026-07-19T13:30:00Z"),
      },
      {
        id: "act-sync-2b",
        source: "sync",
        actor: "system",
        actorClass: "system",
        summary: "Calendar sync scheduled a turnover clean",
        toolName: null,
        entityRefs: { workOrderId: "wo-sync-2b", unitId: "unit-2b" },
        href: null,
        ok: true,
        occurredAt: new Date("2026-07-19T06:00:00Z"),
      },
    ],
  },
];

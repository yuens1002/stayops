/**
 * Guest/contractor session model — Track F / D7.
 *
 * The tokenized public surfaces (guest concierge, contractor job link) resolve
 * a token to a session server-side. In this track there is no backend, so the
 * shells synthesise a session from the token + fixture data. The shape is what
 * the real resolver (M1) will return, so `<AgentSurface />` and its consumers
 * need no change when the stub is replaced.
 *
 * Pure types + tiny constructors only — safe to import from server pages and
 * client components alike. (`ActivityDay` is a type-only import, so the client
 * bundle never pulls in the service that defines it.)
 */
import type { ActivityDay } from "@/lib/services/activityService";
import type { ReviseAffordance } from "@/lib/a2ui/edit-window";

/** Guest concierge session (guest spec §3: whole-stay tokenized link). */
export interface GuestSession {
  kind: "guest";
  /** Opaque link token from the URL (`/g/[token]`). */
  token: string;
  /** Canonical concierge URL shown in the status pill. */
  conciergeUrl: string;
  propertyName: string;
  guestName: string;
}

/**
 * One work order in the contractor's book of work — the nav metadata the
 * drill-down breadcrumb needs to switch between siblings (design pass / D9,
 * contractor spec §3: a contact-scoped token unlocks the whole book of work).
 * The stream/checklist payload is transport data, not session; this is only
 * what the `⌂ / Jobs ⌄ / WO #482 ⌄` crumb renders.
 */
export interface WorkOrderNav {
  /** Work-order id (matches the `workOrderId` on the WorkOrderCard). */
  id: string;
  /** Display reference, e.g. `WO #482` (via `formatWorkOrderNumber`). */
  ref: string;
  /** Short descriptor for the dropdown, e.g. `Turnover · Unit 2B`. */
  title: string;
  /**
   * D10 / AC-UI-7 — the server-computed edit-window state for this work order,
   * driving the contractor "Revise submission" affordance in the drill-down
   * chrome. Present only for a work order at/after the review point; omitted
   * while a job is still being worked (its live checklist is the edit path).
   * Plain data (no db types) — the real token→session resolver populates it the
   * same way at M1, computed from the frozen `isWorkOrderEditable` predicate.
   */
  editWindow?: ReviseAffordance;
}

/** Contractor job session (contractor spec §3: contact-scoped job link). */
export interface ContractorSession {
  kind: "contractor";
  /** Opaque link token from the URL (`/wo/[token]`). */
  token: string;
  /** Canonical job URL shown in the status pill. */
  jobUrl: string;
  contractorName: string;
  /** One-line day summary (contractor spec §2). */
  daySummary: string;
  /** Serif-italic "work hub" blurb shown on the landing (contractor spec §2). */
  workHubBlurb: string;
  /** Recent-activity feed header, e.g. "Recent activity · July 2026". */
  recentActivityLabel: string;
  /**
   * Recent-activity feed shown on the landing, in the shared `activityService`
   * (D5) shape rendered by `<ActivityFeed />` — day-grouped, reverse-chron,
   * each entry carrying its actor class. Fixture-fed on this public surface
   * (no backend until M1); the real token→session resolver populates the same
   * field with live data without any UI change.
   */
  activityDays: ActivityDay[];
  /**
   * The contractor's work orders, in list order (contractor spec §3). Drives
   * the drill-down breadcrumb's WO dropdown; the active one selects which stream
   * the transport seam replays (design pass / D9).
   */
  workOrders: WorkOrderNav[];
}

export type Session = GuestSession | ContractorSession;

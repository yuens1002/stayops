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
 * client components alike.
 */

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
 * Recent-activity dot tone (contractor spec §2: accent = in-progress, red =
 * flagged/needs-work, green = done). Maps to a semantic status color in the UI —
 * never a raw literal.
 */
export type ActivityTone = "active" | "flagged" | "done" | "muted";

/** One line of the contractor landing's recent-activity feed. */
export interface RecentActivityItem {
  id: string;
  text: string;
  tone: ActivityTone;
}

/** Recent-activity feed grouped by date (contractor spec §2). */
export interface RecentActivityGroup {
  dateLabel: string;
  items: RecentActivityItem[];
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
   * Static recent-activity groups shown on the landing. Fixture-fed at this
   * iteration; live data is 2B, so the field is on the M1-shaped session so the
   * real resolver can populate it without a UI change.
   */
  recentActivity: RecentActivityGroup[];
  /**
   * The contractor's work orders, in list order (contractor spec §3). Drives
   * the drill-down breadcrumb's WO dropdown; the active one selects which stream
   * the transport seam replays (design pass / D9).
   */
  workOrders: WorkOrderNav[];
}

export type Session = GuestSession | ContractorSession;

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
}

export type Session = GuestSession | ContractorSession;

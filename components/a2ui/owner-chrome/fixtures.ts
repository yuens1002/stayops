/**
 * Owner-surface page fixtures — Track F / D6.
 *
 * Static, read-only demo data for the four owner pages and the agent sheet.
 * The owner surface ships ZERO backend in this track (plan.md), so the pages
 * render from these fixtures instead of the DB. Values mirror the seeded world
 * (`scripts/seed.ts`): Cedar Ridge Cabin + Harborview Bungalow, Marisol Vega
 * (cleaner) + Dale Hutchins (maintenance), guests Priya Raman / Tom Ellery /
 * Dana Whitfield. Dates are pinned to August 2026 (not "now") so the calendar
 * timeline and the screenshot ACs are deterministic.
 *
 * These are plain typed objects, NOT A2UI envelopes — the owner pages are
 * first-party read-only views (owner spec §5), not agent-streamed surfaces.
 */
import type {
  ConfirmCardProps,
  ContractorJobStatus,
  ToolReceiptProps,
  WorkOrderType,
} from "@/lib/a2ui/catalog";

/** The month the timeline and page copy are anchored to. */
export const DEMO_MONTH = "2026-08" as const;

// ---------------------------------------------------------------------------
// Properties page (owner spec §5.1)
// ---------------------------------------------------------------------------

export type PropertyStatus = "active" | "inactive";

/** One "next event" chip on a property row (checkout / check-in / turnover). */
export type PropertyNextEvent = {
  kind: "checkout" | "checkin" | "turnover";
  label: string;
  date: string;
};

/**
 * Bed/bath/sleeps config for a property row (§5.1). Aggregate across the
 * property's units — `sleeps` mirrors the units' summed `max_guests`
 * (schema `units.maxGuests`); bedrooms/bathrooms are the listing config the
 * card renders as `3BR/3BA · Sleeps 9`.
 */
export type PropertyConfig = {
  bedrooms: number;
  bathrooms: number;
  sleeps: number;
};

export type OwnerProperty = {
  id: string;
  name: string;
  status: PropertyStatus;
  address: string;
  /** Type + unit descriptor, the card subtitle ("Cabin · 2 units"). */
  typeSummary: string;
  /** Bed/bath/sleeps config (§5.1). */
  config: PropertyConfig;
  /** Listing prose — the description the card renders under the config line. */
  description: string;
  /** Standout property features ("Private hot tub", "Waterfront"). */
  features: readonly string[];
  /** Included amenities ("Fast wifi", "Full kitchen"). */
  amenities: readonly string[];
  /** Lowest nightly rate across the property's units. */
  fromNightlyRateCents: number;
  /** The next UPCOMING calendar event — rendered under an explicit "Next" label. */
  nextEvent: PropertyNextEvent;
};

export const OWNER_PROPERTIES: readonly OwnerProperty[] = [
  {
    id: "5eed0000-0000-4000-8000-000000000001",
    name: "Cedar Ridge Cabin",
    status: "active",
    address: "4180 Timberline Rd, Leavenworth, WA 98826",
    typeSummary: "Cabin · 2 units",
    config: { bedrooms: 3, bathrooms: 3, sleeps: 9 },
    description:
      "A pair of cedar-clad cabins on five wooded acres above Icicle Creek, ten minutes from downtown Leavenworth. The Main Cabin sleeps six across two bedrooms and a loft; the Creekside ADU is a snug one-bedroom retreat with its own entrance.",
    features: [
      "Wood-burning fireplace",
      "Private hot tub",
      "Mountain views",
      "Creek access",
    ],
    amenities: [
      "Fast wifi",
      "Full kitchen",
      "Free parking",
      "Washer & dryer",
      "EV charger",
    ],
    fromNightlyRateCents: 16500,
    nextEvent: { kind: "checkout", label: "Checkout", date: "2026-08-13" },
  },
  {
    id: "5eed0000-0000-4000-8000-000000000002",
    name: "Harborview Bungalow",
    status: "active",
    address: "212 Bayview Ave, Port Townsend, WA 98368",
    typeSummary: "Bungalow · Whole home",
    config: { bedrooms: 2, bathrooms: 1, sleeps: 4 },
    description:
      "A restored 1920s waterfront bungalow with wide bay views from the front porch. Walk to the ferry terminal, the Saturday farmers market, and a dozen restaurants in historic downtown Port Townsend.",
    features: ["Waterfront", "Bay views", "Wraparound porch", "Wood stove"],
    amenities: ["Fast wifi", "Full kitchen", "Free parking", "Washer & dryer"],
    fromNightlyRateCents: 21900,
    nextEvent: { kind: "checkin", label: "Check-in", date: "2026-08-16" },
  },
] as const;

// ---------------------------------------------------------------------------
// Calendar page (owner spec §5.2 — month timeline grid)
// ---------------------------------------------------------------------------

export type TimelineBarKind = "booking" | "lease" | "block";

/**
 * A booking span within the month in view. `startDay`/`endDay` are 1-based day
 * numbers clamped to the month; `continuesBefore/After` flag spans that run off
 * either edge (a mid-term lease). Booking bars additionally carry the per-day
 * rate and whole-stay total (design-pass D4 — the bars render pricing where the
 * data exists, superseding §5.2's original "no pricing" rule); lease and block
 * bars omit them.
 */
export type TimelineBar = {
  id: string;
  label: string;
  partySize?: number;
  pets?: boolean;
  kind: TimelineBarKind;
  startDay: number;
  endDay: number;
  continuesBefore?: boolean;
  continuesAfter?: boolean;
  /** Per-day rate in cents — booking bars only. */
  nightlyRateCents?: number;
  /** Whole-stay total in cents — booking bars only. */
  totalCents?: number;
};

export type TimelineMarkerKind = "turnover" | "maintenance" | "routine";

/** A single-day marker on a row: turnover / maintenance / routine visit. */
export type TimelineMarker = {
  day: number;
  kind: TimelineMarkerKind;
  label: string;
};

export type TimelineRow = {
  unitId: string;
  unitLabel: string;
  /** Unit bed/bath config, e.g. "2BR/1BA" (catalog unit-config convention). */
  config: string;
  propertyName: string;
  bars: readonly TimelineBar[];
  markers: readonly TimelineMarker[];
};

export type OwnerCalendar = {
  month: string;
  rows: readonly TimelineRow[];
};

export const OWNER_CALENDAR: OwnerCalendar = {
  month: DEMO_MONTH,
  rows: [
    {
      unitId: "5eed0000-0000-4000-8000-000000000011",
      unitLabel: "Main Cabin",
      config: "2BR/2BA",
      propertyName: "Cedar Ridge",
      bars: [
        {
          id: "bar-main-raman",
          label: "Priya Raman",
          partySize: 4,
          pets: true,
          kind: "booking",
          startDay: 8,
          endDay: 13,
          nightlyRateCents: 16500,
          totalCents: 82500,
        },
        {
          id: "bar-main-block",
          label: "Owner block",
          kind: "block",
          startDay: 24,
          endDay: 27,
        },
      ],
      markers: [
        { day: 13, kind: "turnover", label: "Turnover" },
        { day: 6, kind: "maintenance", label: "HVAC filter" },
      ],
    },
    {
      unitId: "5eed0000-0000-4000-8000-000000000012",
      unitLabel: "Creekside ADU",
      config: "1BR/1BA",
      propertyName: "Cedar Ridge",
      bars: [
        {
          id: "bar-adu-whitfield",
          label: "Dana Whitfield",
          partySize: 1,
          pets: false,
          kind: "lease",
          startDay: 1,
          endDay: 31,
          continuesBefore: true,
          continuesAfter: true,
        },
      ],
      markers: [
        { day: 6, kind: "routine", label: "Grounds care" },
        { day: 20, kind: "routine", label: "Grounds care" },
      ],
    },
    {
      unitId: "5eed0000-0000-4000-8000-000000000013",
      unitLabel: "Bungalow",
      config: "2BR/1BA",
      propertyName: "Harborview",
      bars: [
        {
          id: "bar-bung-ellery",
          label: "Tom Ellery",
          partySize: 2,
          pets: false,
          kind: "booking",
          startDay: 16,
          endDay: 20,
          nightlyRateCents: 21900,
          totalCents: 87600,
        },
      ],
      markers: [{ day: 20, kind: "turnover", label: "Turnover" }],
    },
  ],
};

// ---------------------------------------------------------------------------
// Jobs page (owner spec §5.3 — Work Orders · Routines · Completed)
// ---------------------------------------------------------------------------

export type OwnerJob = {
  id: string;
  /** Seed work-order id — `formatWorkOrderNumber` renders the "#64" tail. */
  workOrderId: string;
  title: string;
  workOrderType: WorkOrderType;
  status: ContractorJobStatus;
  propertyName: string;
  unitLabel: string;
  /** Street address of the property the job sits at (row anatomy, §5.3 / D5). */
  address: string;
  /** Unit config line, e.g. "2BR/1BA" — omitted where the job carries none. */
  config?: string;
  /** Departing/arriving party size, when the job is tied to a stay. */
  guests?: number;
  contactName: string;
  dueBy: string;
  rateCents: number;
};

/** Actionable work orders (§5.3 §1), most recent first. */
export const OWNER_WORK_ORDERS: readonly OwnerJob[] = [
  {
    id: "job-submitted",
    workOrderId: "wo-64",
    title: "Turnover",
    workOrderType: "cleaning",
    status: "submitted",
    propertyName: "Cedar Ridge",
    unitLabel: "Main Cabin",
    address: "4180 Timberline Rd, Leavenworth, WA 98826",
    config: "2BR/2BA",
    guests: 4,
    contactName: "Marisol Vega",
    dueBy: "2026-08-13T11:00:00Z",
    rateCents: 12000,
  },
  {
    id: "job-in-progress",
    workOrderId: "wo-63",
    title: "Turnover",
    workOrderType: "cleaning",
    status: "in_progress",
    propertyName: "Cedar Ridge",
    unitLabel: "Creekside ADU",
    address: "4180 Timberline Rd, Leavenworth, WA 98826",
    config: "1BR/1BA",
    guests: 2,
    contactName: "Marisol Vega",
    dueBy: "2026-08-12T11:00:00Z",
    rateCents: 12000,
  },
  {
    id: "job-needs-work",
    workOrderId: "wo-65",
    title: "Turnover",
    workOrderType: "cleaning",
    status: "needs_work",
    propertyName: "Harborview",
    unitLabel: "Bungalow",
    address: "212 Bayview Ave, Port Townsend, WA 98368",
    config: "2BR/1BA",
    guests: 2,
    contactName: "Marisol Vega",
    dueBy: "2026-08-09T16:00:00Z",
    rateCents: 12000,
  },
  {
    id: "job-not-started",
    workOrderId: "wo-62",
    title: "Turnover",
    workOrderType: "cleaning",
    status: "not_started",
    propertyName: "Harborview",
    unitLabel: "Bungalow",
    address: "212 Bayview Ave, Port Townsend, WA 98368",
    config: "2BR/1BA",
    guests: 3,
    contactName: "Marisol Vega",
    dueBy: "2026-08-20T11:00:00Z",
    rateCents: 12000,
  },
];

export type OwnerRoutine = {
  id: string;
  title: string;
  propertyName: string;
  contactName: string;
  cadence: string;
  visitsDone: number;
  visitsPlanned: number;
  monthlyCostCents: number;
};

/** Retainer series (§5.3 §2) — visits log against the series, not work orders. */
export const OWNER_ROUTINES: readonly OwnerRoutine[] = [
  {
    id: "routine-grounds",
    title: "Hot tub & grounds care",
    propertyName: "Cedar Ridge",
    contactName: "Dale Hutchins",
    cadence: "Monthly retainer",
    visitsDone: 2,
    visitsPlanned: 2,
    monthlyCostCents: 22000,
  },
  {
    id: "routine-landscaping",
    title: "Landscaping & lawn care",
    propertyName: "Harborview",
    contactName: "Dale Hutchins",
    cadence: "Weekly retainer",
    visitsDone: 2,
    visitsPlanned: 4,
    monthlyCostCents: 16000,
  },
];

/** Approved / paid history (§5.3 §3). */
export const OWNER_COMPLETED_JOBS: readonly OwnerJob[] = [
  {
    id: "job-approved",
    workOrderId: "wo-66",
    title: "HVAC filter & smoke detectors",
    workOrderType: "maintenance",
    status: "approved",
    propertyName: "Cedar Ridge",
    unitLabel: "Main Cabin",
    address: "4180 Timberline Rd, Leavenworth, WA 98826",
    config: "2BR/2BA",
    contactName: "Dale Hutchins",
    dueBy: "2026-08-05T14:00:00Z",
    rateCents: 9500,
  },
  {
    id: "job-paid",
    workOrderId: "wo-67",
    title: "Turnover",
    workOrderType: "cleaning",
    status: "paid",
    propertyName: "Cedar Ridge",
    unitLabel: "Creekside ADU",
    address: "4180 Timberline Rd, Leavenworth, WA 98826",
    config: "1BR/1BA",
    guests: 1,
    contactName: "Marisol Vega",
    dueBy: "2026-07-29T11:00:00Z",
    rateCents: 12000,
  },
];

// ---------------------------------------------------------------------------
// Messages page (owner spec §5.4 — the one full inbox)
// ---------------------------------------------------------------------------

/** Inbox tab a thread belongs to (public = pre-booking inquiries). */
export type MessageChannel = "contractor" | "guest" | "public";

export type MessageThread = {
  id: string;
  contactName: string;
  channel: MessageChannel;
  preview: string;
  timeLabel: string;
  unread: boolean;
  /** True when the last message was sent by the agent (§5.4 attribution line). */
  agentSent?: boolean;
};

export const OWNER_THREADS: readonly MessageThread[] = [
  {
    id: "thread-marisol",
    contactName: "Marisol Vega",
    channel: "contractor",
    preview: "Received the $120 for the ADU turnover — thank you!",
    timeLabel: "9:42 AM",
    unread: true,
  },
  {
    id: "thread-public-labor-day",
    contactName: "Inquiry · Harborview Bungalow",
    channel: "public",
    preview: "Is the bungalow open for Labor Day weekend? Party of two.",
    timeLabel: "8:15 AM",
    unread: true,
  },
  {
    id: "thread-dale",
    contactName: "Dale Hutchins",
    channel: "contractor",
    preview: "Filter replaced and both smoke detectors tested — all good.",
    timeLabel: "Yesterday",
    unread: false,
    agentSent: true,
  },
  {
    id: "thread-priya",
    contactName: "Priya Raman",
    channel: "guest",
    preview: "The AC is blowing cold again, thanks for the quick fix!",
    timeLabel: "Yesterday",
    unread: false,
  },
  {
    id: "thread-tom",
    contactName: "Tom Ellery",
    channel: "guest",
    preview: "Looking forward to the stay — what time can we check in?",
    timeLabel: "Mon",
    unread: false,
    agentSent: true,
  },
];

// ---------------------------------------------------------------------------
// Agent sheet (owner spec §2–§4 — receipts + a pending confirm card)
// ---------------------------------------------------------------------------

/** Receipts standing in the current session's log (composed via `ToolReceipt`). */
export const AGENT_SHEET_RECEIPTS: readonly ToolReceiptProps[] = [
  {
    toolInvocationId: "ti-201",
    toolName: "update_booking",
    status: "done",
    outcome: "Extended Priya's stay to Aug 15",
    href: "/calendar",
    timestamp: "2026-08-11T16:04:00Z",
  },
  {
    toolInvocationId: "ti-202",
    toolName: "create_job",
    status: "done",
    outcome: "WO #62 created · Bungalow turnover",
    href: "/jobs",
    timestamp: "2026-08-11T16:05:00Z",
  },
];

/** Pending confirm card sitting in the sheet (composed via `ConfirmCard`). */
export const AGENT_SHEET_CONFIRM: ConfirmCardProps = {
  toolName: "process_payment",
  summary: "Marisol Vega · Creekside ADU turnover · paid outside the app, marked here",
  confirmLabel: "Approve & mark paid",
  amountCents: 12000,
  state: "pending",
};

/** Count on the FAB badge — receipts since the sheet was last opened (§2). */
export const AGENT_UNREAD_RECEIPTS = AGENT_SHEET_RECEIPTS.length;

/** The latest receipt, shown in the transient FAB peek (§2). */
export const AGENT_LATEST_RECEIPT =
  AGENT_SHEET_RECEIPTS[AGENT_SHEET_RECEIPTS.length - 1];

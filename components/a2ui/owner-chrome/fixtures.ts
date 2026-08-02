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
  WorkOrderChecklistProps,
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

/**
 * Month switching (2B / D8) turns the single pinned month into a rolling
 * ~12-month window. To keep the demo honest, the unit ROWS are stable across
 * months — the calendar is always the same portfolio — while the bars and
 * markers change per month. So the fixture is factored into:
 *   - `CALENDAR_UNITS`  — the stable per-unit row identity;
 *   - `CALENDAR_EVENTS` — month → unitId → that month's bars + markers;
 * and `getOwnerCalendar(month)` stitches them into an `OwnerCalendar`, filling
 * an absent month with empty rows (the good, quiet month — not a broken grid).
 */
type CalendarUnit = Pick<
  TimelineRow,
  "unitId" | "unitLabel" | "config" | "propertyName"
>;

type UnitEvents = {
  bars?: readonly TimelineBar[];
  markers?: readonly TimelineMarker[];
};

const UNIT_MAIN = "5eed0000-0000-4000-8000-000000000011";
const UNIT_ADU = "5eed0000-0000-4000-8000-000000000012";
const UNIT_BUNGALOW = "5eed0000-0000-4000-8000-000000000013";

const CALENDAR_UNITS: readonly CalendarUnit[] = [
  {
    unitId: UNIT_MAIN,
    unitLabel: "Main Cabin",
    config: "2BR/2BA",
    propertyName: "Cedar Ridge",
  },
  {
    unitId: UNIT_ADU,
    unitLabel: "Creekside ADU",
    config: "1BR/1BA",
    propertyName: "Cedar Ridge",
  },
  {
    unitId: UNIT_BUNGALOW,
    unitLabel: "Bungalow",
    config: "2BR/1BA",
    propertyName: "Harborview",
  },
];

/**
 * Per-month events. Only the months with real activity are listed; the rest of
 * the window renders as empty rows. The Creekside ADU carries a mid-term lease
 * (`Dana Whitfield`) that runs off both edges every month it appears.
 */
const CALENDAR_EVENTS: Record<string, Record<string, UnitEvents>> = {
  "2026-07": {
    [UNIT_MAIN]: {
      bars: [
        {
          id: "bar-2607-main-bell",
          label: "Marcus Bell",
          partySize: 3,
          kind: "booking",
          startDay: 18,
          endDay: 24,
          nightlyRateCents: 16500,
          totalCents: 99000,
        },
      ],
      markers: [{ day: 24, kind: "turnover", label: "Turnover" }],
    },
    [UNIT_ADU]: {
      bars: [
        {
          id: "bar-2607-adu-whitfield",
          label: "Dana Whitfield",
          partySize: 1,
          kind: "lease",
          startDay: 1,
          endDay: 31,
          continuesBefore: true,
          continuesAfter: true,
        },
      ],
      markers: [
        { day: 5, kind: "routine", label: "Grounds care" },
        { day: 19, kind: "routine", label: "Grounds care" },
      ],
    },
    [UNIT_BUNGALOW]: {
      bars: [
        {
          id: "bar-2607-bung-okonkwo",
          label: "Nadia Okonkwo",
          partySize: 2,
          kind: "booking",
          startDay: 10,
          endDay: 14,
          nightlyRateCents: 21900,
          totalCents: 87600,
        },
      ],
      markers: [{ day: 14, kind: "turnover", label: "Turnover" }],
    },
  },
  "2026-08": {
    [UNIT_MAIN]: {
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
    [UNIT_ADU]: {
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
    [UNIT_BUNGALOW]: {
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
  },
  "2026-09": {
    [UNIT_MAIN]: {
      bars: [
        {
          id: "bar-2609-main-lindqvist",
          label: "Grace Lindqvist",
          partySize: 5,
          kind: "booking",
          startDay: 4,
          endDay: 9,
          nightlyRateCents: 16500,
          totalCents: 82500,
        },
      ],
      markers: [
        { day: 9, kind: "turnover", label: "Turnover" },
        { day: 15, kind: "maintenance", label: "Deck reseal" },
      ],
    },
    [UNIT_ADU]: {
      bars: [
        {
          id: "bar-2609-adu-whitfield",
          label: "Dana Whitfield",
          partySize: 1,
          kind: "lease",
          startDay: 1,
          endDay: 30,
          continuesBefore: true,
          continuesAfter: true,
        },
      ],
      markers: [
        { day: 3, kind: "routine", label: "Grounds care" },
        { day: 17, kind: "routine", label: "Grounds care" },
      ],
    },
    [UNIT_BUNGALOW]: {
      bars: [
        {
          id: "bar-2609-bung-marsh",
          label: "Owen Marsh",
          partySize: 4,
          kind: "booking",
          startDay: 12,
          endDay: 16,
          nightlyRateCents: 21900,
          totalCents: 87600,
        },
      ],
      markers: [{ day: 16, kind: "turnover", label: "Turnover" }],
    },
  },
};

/** Stitch the stable units with a month's events into one `OwnerCalendar`. */
export function getOwnerCalendar(month: string): OwnerCalendar {
  const monthEvents = CALENDAR_EVENTS[month] ?? {};
  return {
    month,
    rows: CALENDAR_UNITS.map((unit) => {
      const events = monthEvents[unit.unitId];
      return {
        ...unit,
        bars: events?.bars ?? [],
        markers: events?.markers ?? [],
      };
    }),
  };
}

/** `"2026-08", 3` → `"2026-11"` — month arithmetic on the `YYYY-MM` key. */
function shiftMonth(month: string, delta: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  const at = new Date(Date.UTC(year, monthNumber - 1 + delta, 1));
  const mm = String(at.getUTCMonth() + 1).padStart(2, "0");
  return `${at.getUTCFullYear()}-${mm}`;
}

/** The month "Today" returns to — the demo's current month (`DEMO_MONTH`). */
export const OWNER_CALENDAR_ANCHOR = DEMO_MONTH;

/** The pinned "today" the grid rings — anchored to the demo month, not the wall clock. */
export const DEMO_TODAY = { month: OWNER_CALENDAR_ANCHOR, day: 11 } as const;

/** Rolling ~12-month window: 3 months back through 8 forward of the anchor. */
const WINDOW_MONTHS_BACK = 3;
const WINDOW_MONTHS_FORWARD = 8;

/** The window's month keys, chronological — the switcher's rail. */
export const OWNER_CALENDAR_WINDOW: readonly string[] = Array.from(
  { length: WINDOW_MONTHS_BACK + WINDOW_MONTHS_FORWARD + 1 },
  (_, index) => shiftMonth(OWNER_CALENDAR_ANCHOR, index - WINDOW_MONTHS_BACK),
);

/** The window pre-stitched into calendars — one per month, chronological. */
export const OWNER_CALENDAR_MONTHS: readonly OwnerCalendar[] =
  OWNER_CALENDAR_WINDOW.map(getOwnerCalendar);

/** The single anchor-month calendar (unchanged shape for non-switching consumers). */
export const OWNER_CALENDAR: OwnerCalendar = getOwnerCalendar(DEMO_MONTH);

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
  /** Contractor role, e.g. "Cleaner" / "Maintenance" — shown in the detail. */
  contactRole?: string;
  dueBy: string;
  rateCents: number;
  /**
   * Read-only work-order detail (D9 / AC-UI-6). The lifecycle timestamps and the
   * checklist mirror the owner drills into from the row. All optional: a job
   * with no `areas` renders detail without a checklist, and each timestamp shows
   * only once its stage is reached. `areas` borrows the frozen checklist step
   * shape so the mirror never drifts from the live contractor checklist.
   */
  scheduledAt?: string;
  submittedAt?: string;
  approvedAt?: string;
  reviewNote?: string;
  areas?: WorkOrderChecklistProps["areas"];
};

// ---------------------------------------------------------------------------
// Read-only checklist mirrors for the owner Jobs detail (D9)
// ---------------------------------------------------------------------------

/** Owner-provided reference photos, shared by every turnover mirror. */
const TURNOVER_EXAMPLE_PHOTOS = {
  counters:
    "https://images.stayops.app/templates/turnover/kitchen-counters-example.jpg",
  bathMirror:
    "https://images.stayops.app/templates/turnover/bath-mirror-example.jpg",
} as const;

/** How far along a mirrored turnover checklist is. */
type TurnoverProgress = "none" | "partial" | "complete";

/**
 * The standard turnover checklist as a read-only mirror at a given progress.
 * One source for every turnover job's detail so a `not_started`, `in_progress`,
 * and a `submitted` job all read as the same checklist at different stages —
 * mirroring what the contractor's `WorkOrderChecklist` would show.
 */
function turnoverAreas(
  progress: TurnoverProgress,
): WorkOrderChecklistProps["areas"] {
  const complete = progress === "complete";
  const started = progress !== "none";
  return [
    {
      name: "Kitchen",
      steps: [
        {
          stepId: "step-tc-1",
          label: "Wipe counters, sink & appliances",
          completed: started,
          requiresPhoto: true,
          requiresNote: false,
          examplePhotoUrl: TURNOVER_EXAMPLE_PHOTOS.counters,
          photoUrls: started
            ? ["https://uploads.stayops.app/turnover/counters-01.jpg"]
            : [],
        },
        {
          stepId: "step-tc-2",
          label: "Restock consumables",
          completed: complete,
          requiresPhoto: false,
          requiresNote: false,
          photoUrls: [],
          stockItems: ["Soap", "Paper towels", "Trash bags"],
          stockLevels: complete
            ? { Soap: "stocked", "Paper towels": "low", "Trash bags": "out" }
            : started
              ? { Soap: "stocked" }
              : {},
        },
      ],
    },
    {
      name: "Bath",
      steps: [
        {
          stepId: "step-tc-3",
          label: "Clean shower, vanity & mirror",
          completed: complete,
          requiresPhoto: true,
          requiresNote: false,
          examplePhotoUrl: TURNOVER_EXAMPLE_PHOTOS.bathMirror,
          photoUrls: complete
            ? ["https://uploads.stayops.app/turnover/bath-01.jpg"]
            : [],
        },
        {
          stepId: "step-tc-4",
          label: "Replace towels & strip linens",
          completed: complete,
          requiresPhoto: false,
          requiresNote: true,
          photoUrls: [],
          note: complete
            ? "Left two extra beach towels in the hall closet."
            : undefined,
        },
      ],
    },
    {
      name: "Exterior",
      steps: [
        {
          stepId: "step-tc-5",
          label: "Sweep porch & restack firewood rack",
          completed: complete,
          requiresPhoto: false,
          requiresNote: false,
          photoUrls: [],
        },
      ],
    },
  ];
}

/** The completed maintenance job's mirror (wo-66). */
const MAINTENANCE_AREAS: WorkOrderChecklistProps["areas"] = [
  {
    name: "Mechanical",
    steps: [
      {
        stepId: "step-mnt-hvac",
        label: "Replace HVAC filter",
        completed: true,
        requiresPhoto: true,
        requiresNote: false,
        photoUrls: ["https://uploads.stayops.app/maintenance/hvac-filter.jpg"],
      },
      {
        stepId: "step-mnt-smoke",
        label: "Test smoke & CO detectors",
        completed: true,
        requiresPhoto: false,
        requiresNote: true,
        photoUrls: [],
        note: "Both detectors tested; replaced the 9V in the hallway unit.",
      },
    ],
  },
];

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
    contactRole: "Cleaner",
    dueBy: "2026-08-13T11:00:00Z",
    rateCents: 12000,
    scheduledAt: "2026-08-13T11:00:00Z",
    submittedAt: "2026-08-13T13:42:00Z",
    areas: turnoverAreas("complete"),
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
    contactRole: "Cleaner",
    dueBy: "2026-08-12T11:00:00Z",
    rateCents: 12000,
    scheduledAt: "2026-08-12T11:00:00Z",
    areas: turnoverAreas("partial"),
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
    contactRole: "Cleaner",
    dueBy: "2026-08-09T16:00:00Z",
    rateCents: 12000,
    scheduledAt: "2026-08-09T16:00:00Z",
    submittedAt: "2026-08-09T18:10:00Z",
    reviewNote:
      "Second bedroom linens still look slept-in — please re-strip and send a photo.",
    areas: turnoverAreas("partial"),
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
    contactRole: "Cleaner",
    dueBy: "2026-08-20T11:00:00Z",
    rateCents: 12000,
    scheduledAt: "2026-08-20T11:00:00Z",
    areas: turnoverAreas("none"),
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
    contactRole: "Maintenance",
    dueBy: "2026-08-05T14:00:00Z",
    rateCents: 9500,
    scheduledAt: "2026-08-05T14:00:00Z",
    submittedAt: "2026-08-05T15:20:00Z",
    approvedAt: "2026-08-05T16:04:00Z",
    areas: MAINTENANCE_AREAS,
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
    contactRole: "Cleaner",
    dueBy: "2026-07-29T11:00:00Z",
    rateCents: 12000,
    scheduledAt: "2026-07-29T11:00:00Z",
    submittedAt: "2026-07-29T12:35:00Z",
    approvedAt: "2026-07-29T13:02:00Z",
    areas: turnoverAreas("complete"),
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

/**
 * Jobs page — Track F / D6 (owner spec §5.3); repointed to live services in
 * M1 / D6.
 *
 * Three sections, most recent first: Work Orders (actionable; submitted rows
 * expose a review affordance), Routines (retainer series with an `n of m
 * visits` progress bar and monthly cost — visits log against the series, not
 * work orders), and Completed (approved / paid history). Read-only (lock chip).
 * Job rows reuse `OwnerJobRow`.
 *
 * Live reads now back the page (was the `OWNER_WORK_ORDERS` / `OWNER_ROUTINES`
 * / `OWNER_COMPLETED_JOBS` fixtures): `workOrderService.listWorkOrders` +
 * `getWorkOrderChecklist` (the read-only checklist mirror), joined to unit /
 * property / contact / booking context, and `routineService` series + this
 * month's logged visits for the progress line. The DB `work_order_status`
 * vocabulary is mapped to the shared contractor `ContractorJobStatus` here
 * (owner spec §6: requested/assigned → "not started").
 *
 * Server component; dynamic (live portfolio read, never prerendered).
 */
import { JOB_STATUS_BADGE_CLASS } from "@/components/a2ui/contractor/status";
import { JobDetailBody } from "@/components/a2ui/JobDetail";
import { OwnerJobRow } from "@/components/a2ui/owner-chrome/OwnerJobRow";
import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import type {
  OwnerJob,
  OwnerRoutine,
} from "@/components/a2ui/owner-chrome/fixtures";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { ContractorJobStatus, WorkOrderChecklistProps } from "@/lib/a2ui/catalog";
import { formatBedBath, formatMoney } from "@/lib/format";
import { getBooking } from "@/lib/services/bookingService";
import {
  listContacts,
  type Contact,
  type ContactType,
} from "@/lib/services/contactService";
import {
  listProperties,
  listUnits,
  type Property,
  type Unit,
} from "@/lib/services/propertyService";
import { listRoutineSeries, listRoutineVisits } from "@/lib/services/routineService";
import {
  getWorkOrderChecklist,
  listWorkOrders,
  type WorkOrder,
  type WorkOrderChecklist,
  type WorkOrderStatus,
} from "@/lib/services/workOrderService";

export const dynamic = "force-dynamic";

// ---------------------------------------------------------------------------
// DB → presentation vocabularies (data-driven; single source per mapping)
// ---------------------------------------------------------------------------

/**
 * `work_order_status` (7 states) → contractor-visible `ContractorJobStatus`
 * (6 states). Mirrors the schema comment (`lib/db/schema/workflows.ts`): the UI
 * folds requested/assigned into "not started" and needs_revision into "needs
 * work" (owner spec §6).
 */
const WORK_ORDER_STATUS_TO_JOB_STATUS: Record<
  WorkOrderStatus,
  ContractorJobStatus
> = {
  requested: "not_started",
  assigned: "not_started",
  in_progress: "in_progress",
  submitted_for_review: "submitted",
  needs_revision: "needs_work",
  approved: "approved",
  paid: "paid",
};

/** Job statuses that belong in the "Completed" section (approved / paid). */
const COMPLETED_JOB_STATUSES: ReadonlySet<ContractorJobStatus> = new Set([
  "approved",
  "paid",
]);

/** Contact type → the role label shown beside the contractor's name. */
const CONTACT_ROLE_LABELS: Record<ContactType, string> = {
  cleaner: "Cleaner",
  maintenance: "Maintenance",
  other: "Contractor",
};

// ---------------------------------------------------------------------------
// Assemblers (live rows → the fixture-shaped view types the components expect)
// ---------------------------------------------------------------------------

/**
 * The read-only checklist mirror: template steps grouped into areas, each step
 * carrying its completion (photos / note / stock answers) when one exists. The
 * step shape is borrowed from the frozen catalog (`WorkOrderChecklistProps`);
 * work orders with no template produce no areas.
 */
function buildAreas(
  checklist: WorkOrderChecklist,
): WorkOrderChecklistProps["areas"] {
  const completionByStep = new Map(
    checklist.completions.map((c) => [c.stepId, c]),
  );
  const order: string[] = [];
  const stepsByArea = new Map<string, WorkOrderChecklistProps["areas"][number]["steps"]>();

  for (const step of checklist.steps) {
    const areaName = step.area ?? "General";
    if (!stepsByArea.has(areaName)) {
      stepsByArea.set(areaName, []);
      order.push(areaName);
    }
    const completion = completionByStep.get(step.id);
    stepsByArea.get(areaName)!.push({
      stepId: step.id,
      label: step.label,
      completed: completion !== undefined,
      requiresPhoto: step.requiresPhoto,
      requiresNote: step.requiresNote,
      examplePhotoUrl: step.examplePhotoUrl ?? undefined,
      photoUrls: completion?.photoUrls ?? [],
      note: completion?.note ?? undefined,
      stockItems: step.stockItems ?? undefined,
      stockLevels: completion?.stockLevels ?? undefined,
    });
  }

  return order.map((name) => ({ name, steps: stepsByArea.get(name)! }));
}

function buildOwnerJob(
  workOrder: WorkOrder,
  context: {
    unit?: Unit;
    property?: Property;
    contact?: Contact;
    partySize?: number | null;
    areas: WorkOrderChecklistProps["areas"];
  },
): OwnerJob {
  const { unit, property, contact, partySize, areas } = context;
  const config =
    unit?.bedrooms != null && unit?.bathrooms != null
      ? formatBedBath(unit.bedrooms, unit.bathrooms)
      : undefined;

  return {
    id: workOrder.id,
    workOrderId: workOrder.id,
    title: workOrder.scope,
    workOrderType: workOrder.type,
    status: WORK_ORDER_STATUS_TO_JOB_STATUS[workOrder.status],
    propertyName: property?.name ?? "Unknown property",
    unitLabel: unit?.label ?? "Unit",
    address: property?.address ?? "",
    config,
    guests: partySize ?? undefined,
    contactName: contact?.name ?? "Unassigned",
    contactRole: contact ? CONTACT_ROLE_LABELS[contact.type] : undefined,
    // scheduledAt IS the due date/time (workOrderDueAt); JobMetaLines requires a
    // value, so an unscheduled job falls back to when it was created.
    dueBy: (workOrder.scheduledAt ?? workOrder.createdAt).toISOString(),
    rateCents: workOrder.costCents ?? contact?.defaultRateCents ?? 0,
    scheduledAt: workOrder.scheduledAt?.toISOString(),
    submittedAt: workOrder.submittedAt?.toISOString(),
    approvedAt: workOrder.approvedAt?.toISOString(),
    reviewNote: workOrder.reviewNote ?? undefined,
    areas: areas.length > 0 ? areas : undefined,
  };
}

/** Half-open [start, end) bounds of the UTC calendar month containing `date`. */
function utcMonthBounds(date: Date): { start: Date; end: Date } {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  return {
    start: new Date(Date.UTC(year, month, 1)),
    end: new Date(Date.UTC(year, month + 1, 1)),
  };
}

// ---------------------------------------------------------------------------
// Presentation (unchanged from the fixture version)
// ---------------------------------------------------------------------------

function JobSection({
  title,
  jobs,
}: {
  title: string;
  jobs: readonly OwnerJob[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul>
          {jobs.map((job) => (
            <OwnerJobRow
              key={job.id}
              job={job}
              detail={<JobDetailBody job={job} />}
            />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function RoutineRow({ routine }: { routine: OwnerRoutine }) {
  const pct = Math.round((routine.visitsDone / routine.visitsPlanned) * 100);
  const complete = routine.visitsDone >= routine.visitsPlanned;
  return (
    <li
      data-owner-routine={routine.id}
      className="flex flex-col gap-2 border-b border-divider py-3 first:pt-0 last:border-b-0 last:pb-0"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="font-heading text-sm font-semibold">
              {routine.title}
            </p>
            <Badge
              variant={complete ? "success" : "routine"}
              className={JOB_STATUS_BADGE_CLASS}
            >
              {complete ? "Complete" : "On track"}
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {routine.propertyName} · {routine.contactName} · {routine.cadence}
          </p>
        </div>
        <span className="shrink-0 text-xs">
          {formatMoney(routine.monthlyCostCents)}
          <span className="text-muted-foreground"> / mo</span>
        </span>
      </div>
      <div className="flex items-center gap-2">
        <div
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuenow={routine.visitsDone}
          aria-valuemin={0}
          aria-valuemax={routine.visitsPlanned}
        >
          <div
            className="h-full rounded-full bg-status-routine"
            style={{ width: `${pct}%` }}
          />
        </div>
        <span className="text-[11px] text-muted-foreground">
          {routine.visitsDone} of {routine.visitsPlanned} visits
        </span>
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default async function JobsPage() {
  const { start: monthStart, end: monthEnd } = utcMonthBounds(new Date());

  const [workOrders, units, properties, contacts, series] = await Promise.all([
    listWorkOrders(),
    listUnits(),
    listProperties(),
    listContacts(),
    listRoutineSeries({ status: "active" }),
  ]);

  const unitById = new Map(units.map((u) => [u.id, u]));
  const propertyById = new Map(properties.map((p) => [p.id, p]));
  const contactById = new Map(contacts.map((c) => [c.id, c]));

  const jobs = await Promise.all(
    workOrders.map(async (workOrder) => {
      const [booking, checklist] = await Promise.all([
        workOrder.bookingId ? getBooking(workOrder.bookingId) : null,
        getWorkOrderChecklist(workOrder.id),
      ]);
      const unit = unitById.get(workOrder.unitId);
      return buildOwnerJob(workOrder, {
        unit,
        property: unit ? propertyById.get(unit.propertyId) : undefined,
        contact: workOrder.contactId
          ? contactById.get(workOrder.contactId)
          : undefined,
        partySize: booking?.partySize,
        areas: buildAreas(checklist),
      });
    }),
  );

  const actionable = jobs.filter((job) => !COMPLETED_JOB_STATUSES.has(job.status));
  const completed = jobs.filter((job) => COMPLETED_JOB_STATUSES.has(job.status));

  const routines: OwnerRoutine[] = await Promise.all(
    series.map(async (s) => {
      const visits = await listRoutineVisits({
        seriesId: s.id,
        from: monthStart,
        to: monthEnd,
      });
      return {
        id: s.id,
        title: s.title,
        propertyName: propertyById.get(s.propertyId)?.name ?? "Unknown property",
        contactName: contactById.get(s.contactId)?.name ?? "Unassigned",
        cadence: s.cadence,
        visitsDone: visits.length,
        visitsPlanned: s.visitsPerMonth,
        monthlyCostCents: s.monthlyCostCents,
      };
    }),
  );

  return (
    <div className="flex flex-col gap-5">
      <OwnerPageHeader
        title="Jobs"
        subtitle="Work orders, retainer routines, and completed history."
      />

      <div className="flex flex-col gap-3">
        <JobSection title="Work Orders" jobs={actionable} />

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Routines</CardTitle>
          </CardHeader>
          <CardContent>
            <ul>
              {routines.map((routine) => (
                <RoutineRow key={routine.id} routine={routine} />
              ))}
            </ul>
          </CardContent>
        </Card>

        <JobSection title="Completed" jobs={completed} />
      </div>
    </div>
  );
}

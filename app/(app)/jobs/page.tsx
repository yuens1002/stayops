/**
 * Jobs page — Track F / D6 (owner spec §5.3).
 *
 * Three sections, most recent first: Work Orders (actionable; submitted rows
 * expose a review affordance), Routines (retainer series with an `n of m
 * visits` progress bar and monthly cost — visits log against the series, not
 * work orders), and Completed (approved / paid history). Read-only (lock chip).
 * Job rows reuse `OwnerJobRow`; fixture data, zero backend.
 *
 * Server component.
 */
import { JOB_STATUS_BADGE_CLASS } from "@/components/a2ui/contractor/status";
import { JobDetailBody } from "@/components/a2ui/JobDetail";
import { OwnerJobRow } from "@/components/a2ui/owner-chrome/OwnerJobRow";
import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import {
  OWNER_COMPLETED_JOBS,
  OWNER_ROUTINES,
  OWNER_WORK_ORDERS,
  type OwnerJob,
  type OwnerRoutine,
} from "@/components/a2ui/owner-chrome/fixtures";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/format";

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

export default function JobsPage() {
  return (
    <div className="flex flex-col gap-5">
      <OwnerPageHeader
        title="Jobs"
        subtitle="Work orders, retainer routines, and completed history."
      />

      <div className="flex flex-col gap-3">
        <JobSection title="Work Orders" jobs={OWNER_WORK_ORDERS} />

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Routines</CardTitle>
          </CardHeader>
          <CardContent>
            <ul>
              {OWNER_ROUTINES.map((routine) => (
                <RoutineRow key={routine.id} routine={routine} />
              ))}
            </ul>
          </CardContent>
        </Card>

        <JobSection title="Completed" jobs={OWNER_COMPLETED_JOBS} />
      </div>
    </div>
  );
}

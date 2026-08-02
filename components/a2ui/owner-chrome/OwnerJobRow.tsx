/**
 * `OwnerJobRow` — Track F / D6 (owner spec §5.3), row anatomy revised in the
 * design pass (D5 / AC-UI-5) to match the mock: an eyebrow of
 * `WO #64 · Marisol Vega`, the job title, a right-aligned status badge, and the
 * shared `JobMetaLines` anatomy (pin + address, config + guests, clock + due
 * time). Row layout and badge weight are shared with the contractor
 * `WorkOrderCard` via `JobMetaLines` + `JOB_STATUS_BADGE_CLASS`, so the two
 * jobs surfaces stay in parity.
 *
 * The status label + §8 pill tint reuse `CONTRACTOR_STATUS_META` (owner spec
 * §6: the job status vocabulary is shared with the contractor surface). All
 * data (address, config, guests, date, ref) renders sans-serif per the
 * typography rule.
 *
 * Submitted rows expose the owner's review affordance ("Review #64", §5.3) —
 * a navigation-only marker; the page is read-only (changes via agent).
 *
 * When a `detail` node is supplied (D9 / AC-UI-6), the row becomes a native
 * `<details>` disclosure: the row IS the `<summary>` and the read-only
 * work-order detail (`JobDetailBody`) drops down below it. Disclosure is not a
 * mutation, so this stays inside the read-only contract — no launcher, no
 * service call — and needs zero client JS.
 *
 * Server component.
 */
import type { ReactNode } from "react";

import { ChevronDownIcon } from "lucide-react";

import { JobMetaLines } from "@/components/a2ui/JobMetaLines";
import {
  CONTRACTOR_STATUS_META,
  JOB_STATUS_BADGE_CLASS,
} from "@/components/a2ui/contractor/status";
import { Badge } from "@/components/ui/badge";
import { formatWorkOrderNumber } from "@/lib/format";

import type { OwnerJob } from "./fixtures";

export function OwnerJobRow({
  job,
  detail,
}: {
  job: OwnerJob;
  detail?: ReactNode;
}) {
  const meta = CONTRACTOR_STATUS_META[job.status];
  const ref = formatWorkOrderNumber(job.workOrderId);

  const summary = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] text-muted-foreground">
            {ref} · {job.contactName}
          </p>
          <p className="mt-0.5 font-heading text-sm font-semibold">
            {job.title}
          </p>
        </div>
        <Badge variant={meta.badgeVariant} className={JOB_STATUS_BADGE_CLASS}>
          {meta.label}
        </Badge>
      </div>

      <JobMetaLines
        unitLabel={job.unitLabel}
        address={job.address}
        config={job.config}
        guests={job.guests}
        dueBy={job.dueBy}
      />

      {job.status === "submitted" ? (
        <span className="font-heading text-xs font-bold text-primary">
          Review {ref} →
        </span>
      ) : null}
    </>
  );

  const rowClass =
    "border-b border-divider py-3 first:pt-0 last:border-b-0 last:pb-0";

  if (!detail) {
    return (
      <li
        data-owner-job={job.id}
        data-status={job.status}
        className={`flex flex-col gap-2 ${rowClass}`}
      >
        {summary}
      </li>
    );
  }

  return (
    <li data-owner-job={job.id} data-status={job.status} className={rowClass}>
      <details className="group/detail">
        <summary className="flex cursor-pointer list-none flex-col gap-2 [&::-webkit-details-marker]:hidden">
          {summary}
          <span className="mt-0.5 flex items-center gap-1 font-heading text-xs font-semibold text-muted-foreground">
            <ChevronDownIcon
              aria-hidden
              className="size-3.5 transition-transform group-open/detail:rotate-180"
            />
            Details
          </span>
        </summary>
        <div className="mt-3 border-t border-divider pt-3">{detail}</div>
      </details>
    </li>
  );
}

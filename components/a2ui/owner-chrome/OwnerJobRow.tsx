/**
 * `OwnerJobRow` — Track F / D6 (owner spec §5.3).
 *
 * One work-order row on the owner Jobs page, shared by the "Work Orders" and
 * "Completed" sections. The status label + §8 pill tint reuse
 * `CONTRACTOR_STATUS_META` (owner spec §6: the job status vocabulary is shared
 * with the contractor surface) rather than a second owner-side copy — only the
 * `actionLabel` there is contractor-specific and is deliberately ignored here.
 *
 * Submitted rows expose the owner's review affordance ("Review #64", §5.3).
 * The page is read-only (changes via agent), so the affordance is a
 * navigation-only marker, not a mutation.
 *
 * Server component.
 */
import { Badge } from "@/components/ui/badge";
import { CONTRACTOR_STATUS_META } from "@/components/a2ui/contractor/status";
import {
  formatDateTime,
  formatMoney,
  formatWorkOrderNumber,
} from "@/lib/format";

import type { OwnerJob } from "./fixtures";

export function OwnerJobRow({ job }: { job: OwnerJob }) {
  const meta = CONTRACTOR_STATUS_META[job.status];
  const ref = formatWorkOrderNumber(job.workOrderId);

  return (
    <li
      data-owner-job={job.id}
      data-status={job.status}
      className="flex items-start justify-between gap-3 border-b border-divider py-3 first:pt-0 last:border-b-0 last:pb-0"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">{ref}</span>
          <Badge variant={meta.badgeVariant}>{meta.label}</Badge>
        </div>
        <p className="mt-1 text-sm font-medium">
          {job.title} · {job.workOrderType}
        </p>
        <p className="mt-0.5 font-serif text-xs text-muted-foreground">
          {job.unitLabel} · {job.contactName}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1 text-right">
        <span className="font-mono text-xs">{formatMoney(job.rateCents)}</span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {formatDateTime(job.dueBy)}
        </span>
        {job.status === "submitted" ? (
          <span className="mt-0.5 font-heading text-xs font-bold text-primary">
            Review {ref}
          </span>
        ) : null}
      </div>
    </li>
  );
}

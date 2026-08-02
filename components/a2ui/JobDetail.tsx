"use client";

/**
 * `JobDetailBody` — Iteration 2B / D9 (AC-UI-6).
 *
 * The read-only work-order detail that was missing from the owner Jobs surface:
 * the contractor + rate, the lifecycle date timeline, and a **read-only mirror**
 * of the checklist — every step with its done/not-done glyph, the note the
 * contractor left, the photo evidence, and the per-item stock answers. It is the
 * owner's window into "what was actually done", the same content the contractor
 * sees in `WorkOrderChecklist`'s submitted/approved/paid mirror (contractor spec
 * §5.5), rendered here from one shared step shape so the two never drift.
 *
 * READ-ONLY BY CONSTRUCTION. There are no inputs and no mutating handlers — the
 * owner never edits a work order here; changes go through the agent (and, for a
 * contractor reopening a submitted order, through D10). Photo thumbnails reuse
 * `StepPhotoStrip` in its `readOnly` mode (lightbox kept, add/delete dropped);
 * its required `onAdd`/`onRemove` are fed inert no-ops.
 *
 * This is page chrome, NOT a catalog component — the owner Jobs page is a
 * first-party read-only view, not an agent-streamed surface, so nothing here
 * touches the frozen `lib/a2ui/catalog.ts`. The step shape is *borrowed* from
 * the catalog's `WorkOrderChecklistProps["areas"]` so the mirror stays anchored
 * to the same contract the live checklist renders.
 */
import { CheckIcon } from "lucide-react";

import { STOCK_LEVEL_LABELS } from "@/components/a2ui/contractor/status";
import { StepPhotoStrip } from "@/components/a2ui/contractor/StepPhotoStrip";
import type {
  ContractorJobStatus,
  WorkOrderChecklistProps,
} from "@/lib/a2ui/catalog";
import { formatMoney, formatTimestamp } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Areas/steps borrowed verbatim from the checklist contract (single source). */
type JobDetailArea = WorkOrderChecklistProps["areas"][number];
type JobDetailStep = JobDetailArea["steps"][number];

/**
 * Everything the read-only detail renders. The row-anatomy fields (WO#, title,
 * status, unit/address/config/guests/due) already render on the owner Jobs row
 * ABOVE this body, so they are intentionally absent here — this is the drill-in
 * that the row summary opens onto.
 */
export type JobDetailData = {
  /** Assigned contractor (`work_orders.contact_id` → contact name). */
  contactName: string;
  /** Contractor role label, e.g. "Cleaner" / "Maintenance". */
  contactRole?: string;
  /** Agreed rate (`work_orders.cost_cents`). */
  rateCents: number;
  status: ContractorJobStatus;
  /** Owner's request-changes note (`work_orders.review_note`), pinned on needs_work. */
  reviewNote?: string;
  /** Lifecycle timestamps — each rendered only when the stage was reached. */
  scheduledAt?: string;
  submittedAt?: string;
  approvedAt?: string;
  /** The checklist mirror. Absent for jobs that carry no prescribed steps. */
  areas?: readonly JobDetailArea[];
};

const noop = () => {};

/** Reverse of the checklist: derive done/total straight off `completed` flags. */
function areaProgressCount(area: JobDetailArea): { done: number; total: number } {
  return {
    done: area.steps.filter((step) => step.completed).length,
    total: area.steps.length,
  };
}

function DateRow({ label, at }: { label: string; at: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xs">{formatTimestamp(at)}</span>
    </div>
  );
}

function StepMirrorRow({ step }: { step: JobDetailStep }) {
  const hasPhotos =
    step.requiresPhoto ||
    step.examplePhotoUrl !== undefined ||
    step.photoUrls.length > 0;

  return (
    <li
      data-job-detail-step={step.stepId}
      data-step-complete={step.completed}
      className="flex items-start gap-3 border-b border-divider py-3 last:border-b-0"
    >
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
          step.completed
            ? "bg-primary text-primary-foreground"
            : "border border-input bg-surface-paper",
        )}
      >
        {step.completed ? <CheckIcon className="size-3" /> : null}
      </span>

      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "text-sm font-medium",
            step.completed && "text-muted-foreground line-through",
          )}
        >
          {step.label}
        </p>

        {hasPhotos ? (
          <StepPhotoStrip
            stepLabel={step.label}
            examplePhotoUrl={step.examplePhotoUrl}
            photoUrls={step.photoUrls}
            readOnly
            onAdd={noop}
            onRemove={noop}
          />
        ) : null}

        {step.note ? (
          <p className="mt-2 border-l-2 border-divider pl-2 font-prose text-sm text-muted-foreground">
            {step.note}
          </p>
        ) : null}

        {step.stockItems?.length ? (
          <ul className="mt-2 flex flex-col gap-1.5">
            {step.stockItems.map((item) => {
              const level = step.stockLevels?.[item];
              return (
                <li
                  key={item}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="text-xs">{item}</span>
                  <span className="text-xs text-muted-foreground">
                    {level ? STOCK_LEVEL_LABELS[level] : "—"}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </li>
  );
}

export function JobDetailBody({ job }: { job: JobDetailData }) {
  const dates = [
    job.scheduledAt ? { label: "Scheduled", at: job.scheduledAt } : null,
    job.submittedAt ? { label: "Submitted", at: job.submittedAt } : null,
    job.approvedAt ? { label: "Approved", at: job.approvedAt } : null,
  ].filter((entry) => entry !== null);

  return (
    <div data-job-detail className="flex flex-col gap-4">
      {job.status === "needs_work" && job.reviewNote ? (
        <div
          role="note"
          data-job-detail-review-note
          className="rounded-lg border border-destructive/30 bg-destructive/10 p-3"
        >
          <p className="font-heading text-xs font-bold text-destructive">
            Owner flagged this job
          </p>
          <p className="mt-0.5 font-prose text-sm">{job.reviewNote}</p>
        </div>
      ) : null}

      {/* Contact + rate + lifecycle dates — sans key/value rows (typography
          rule: money/dates/labels are the base UI face, never serif/mono). */}
      <dl className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-muted-foreground">Contractor</dt>
          <dd className="text-sm">
            {job.contactName}
            {job.contactRole ? (
              <span className="text-muted-foreground"> · {job.contactRole}</span>
            ) : null}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-xs text-muted-foreground">Rate</dt>
          <dd className="text-sm">{formatMoney(job.rateCents)}</dd>
        </div>
        {dates.map((entry) => (
          <DateRow key={entry.label} label={entry.label} at={entry.at} />
        ))}
      </dl>

      {job.areas?.length ? (
        <div>
          <p className="font-heading text-xs font-bold tracking-wide text-muted-foreground uppercase">
            Checklist
          </p>
          <div className="mt-2 flex flex-col gap-2">
            {job.areas.map((area) => {
              const { done, total } = areaProgressCount(area);
              return (
                <section
                  key={area.name}
                  data-job-detail-area={area.name}
                  className="rounded-lg bg-surface-paper px-3 py-1"
                >
                  <div className="flex items-center justify-between gap-2 py-2">
                    <span className="font-heading text-xs font-bold tracking-wide uppercase">
                      {area.name}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {done} of {total}
                    </span>
                  </div>
                  <ul>
                    {area.steps.map((step) => (
                      <StepMirrorRow key={step.stepId} step={step} />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

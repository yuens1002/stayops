/**
 * Contractor job-status vocabulary — Track F / D4.
 *
 * Single source for the contractor-visible status label, its §8 pill tint, and
 * the per-status action label (contractor spec §6: "Start job / Open checklist
 * / Fix & resubmit"). The status *values* stay owned by the frozen catalog
 * (`CONTRACTOR_JOB_STATUSES`); this module only maps them to presentation.
 */
import type { VariantProps } from "class-variance-authority";

import type { badgeVariants } from "@/components/ui/badge";
import type { ContractorJobStatus } from "@/lib/a2ui/catalog";

type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>["variant"]>;

export type ContractorStatusMeta = {
  /** Label as shown to contractors (contractor spec §6). */
  label: string;
  /** §8 status pill tint. `needs work` uses the red destructive tint (§8). */
  badgeVariant: BadgeVariant;
  /** Primary action label, or `null` where the job is no longer actionable. */
  actionLabel: string | null;
};

/**
 * The `needs work` action label (contractor spec §3, §6) — shared by the job
 * card's action button and the checklist's submit gate, hence a named const.
 */
export const NEEDS_WORK_ACTION_LABEL = "Fix & resubmit";

export const CONTRACTOR_STATUS_META: Record<
  ContractorJobStatus,
  ContractorStatusMeta
> = {
  not_started: {
    label: "Not started",
    badgeVariant: "outline",
    actionLabel: "Start job",
  },
  in_progress: {
    label: "In progress",
    badgeVariant: "attention",
    actionLabel: "Open checklist",
  },
  submitted: {
    label: "Submitted",
    badgeVariant: "routine",
    actionLabel: null,
  },
  needs_work: {
    label: "Needs work",
    badgeVariant: "destructive",
    actionLabel: NEEDS_WORK_ACTION_LABEL,
  },
  approved: { label: "Approved", badgeVariant: "success", actionLabel: null },
  paid: { label: "Paid", badgeVariant: "success", actionLabel: null },
};

/**
 * Statuses whose checklist renders as the read-only mirror (contractor spec
 * §5.5); `needs_work` is deliberately absent — it re-opens the checklist.
 */
const READ_ONLY_STATUSES: ReadonlySet<ContractorJobStatus> = new Set([
  "submitted",
  "approved",
  "paid",
]);

export function isReadOnlyStatus(status: ContractorJobStatus): boolean {
  return READ_ONLY_STATUSES.has(status);
}

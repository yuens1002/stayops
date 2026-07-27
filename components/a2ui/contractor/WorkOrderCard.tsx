/**
 * `WorkOrderCard` — Track F / D4 (contractor spec §5.1); row anatomy revised in
 * the design pass (D5 / AC-UI-5) to match the mock and stay in parity with the
 * owner `OwnerJobRow`.
 *
 * Job summary as it renders in the contractor chat stream: WO # eyebrow, the
 * job title (the redundant work-order type is dropped — a "Turnover" is a clean,
 * so "Turnover · cleaning" collapses to "Turnover"), status pill (or the
 * "New — preview" pill while `pendingAcceptance`, contractor spec §3), then the
 * shared `JobMetaLines` anatomy (pin + unit/address, config + guests + pets,
 * clock + due date-and-time), the rate, and the per-status action
 * ("Accept" / "Start job" / "Open checklist →" / "Fix & resubmit").
 *
 * Server component: no interactivity of its own. The action button is the
 * affordance only — wiring it to the checklist/accept tools is later work.
 */
import { ArrowRightIcon } from "lucide-react";

import { JobMetaLines } from "@/components/a2ui/JobMetaLines";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { WorkOrderCardProps } from "@/lib/a2ui/catalog";
import { formatMoney, formatWorkOrderNumber } from "@/lib/format";

import { CONTRACTOR_STATUS_META, JOB_STATUS_BADGE_CLASS } from "./status";

export function WorkOrderCard({
  workOrderId,
  title,
  status,
  pendingAcceptance,
  unitLabel,
  address,
  config,
  dueBy,
  guests,
  pets,
  rateCents,
  rateNote,
}: WorkOrderCardProps) {
  const meta = CONTRACTOR_STATUS_META[status];
  const actionLabel = pendingAcceptance ? "Accept" : meta.actionLabel;

  return (
    <Card data-a2ui-component="WorkOrderCard" data-work-order-id={workOrderId}>
      <CardHeader>
        <p className="text-xs text-muted-foreground">
          {formatWorkOrderNumber(workOrderId)}
        </p>
        <CardTitle>{title}</CardTitle>
        <CardAction>
          {pendingAcceptance ? (
            <Badge variant="attention" className={JOB_STATUS_BADGE_CLASS}>
              New — preview
            </Badge>
          ) : (
            <Badge variant={meta.badgeVariant} className={JOB_STATUS_BADGE_CLASS}>
              {meta.label}
            </Badge>
          )}
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        <JobMetaLines
          unitLabel={unitLabel}
          address={address}
          config={config}
          guests={guests}
          pets={pets}
          dueBy={dueBy}
        />
        <div className="flex items-baseline justify-between gap-3 border-t border-divider pt-2">
          <span className="text-xs text-muted-foreground">Rate</span>
          <span className="text-sm">{formatMoney(rateCents)}</span>
        </div>
        {/* `rateNote` carries its own phrasing ("$85 on approval · paid outside
            the app") and reads as prose, so it sits under the rate as serif. */}
        {rateNote ? (
          <p className="font-prose text-sm text-muted-foreground">{rateNote}</p>
        ) : null}
      </CardContent>

      {actionLabel ? (
        <CardFooter>
          <Button className="flex-1">
            {actionLabel}
            {actionLabel === "Open checklist" ? (
              <ArrowRightIcon data-icon="inline-end" />
            ) : null}
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  );
}

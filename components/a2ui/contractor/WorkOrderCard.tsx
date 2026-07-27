/**
 * `WorkOrderCard` — Track F / D4 (contractor spec §5.1).
 *
 * Job summary as it renders in the contractor chat stream: WO # eyebrow,
 * "Turnover · cleaning" title, status pill (or the "New — preview" pill while
 * `pendingAcceptance`, contractor spec §3), unit + address, config, due-by
 * date AND time, guests + pets, rate, and the per-status action
 * ("Accept" / "Start job" / "Open checklist →" / "Fix & resubmit").
 *
 * Server component: no interactivity of its own. The action button is the
 * affordance only — wiring it to the checklist/accept tools is D6/D7 work
 * (Track F ships zero backend).
 */
import { ArrowRightIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { WorkOrderCardProps } from "@/lib/a2ui/catalog";

import { formatDateTime, formatMoney, formatWorkOrderNumber } from "@/lib/format";
import { CONTRACTOR_STATUS_META } from "./status";

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-divider py-2 last:border-b-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-right font-mono text-xs">{value}</dd>
    </div>
  );
}

/** "2 guests · pets" / "2 guests · no pets" (contractor spec §5.1). */
function partyLine(
  guests: number | undefined,
  pets: boolean | undefined,
): string | null {
  const parts: string[] = [];
  if (guests !== undefined) {
    parts.push(`${guests} ${guests === 1 ? "guest" : "guests"}`);
  }
  if (pets !== undefined) parts.push(pets ? "pets" : "no pets");
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function WorkOrderCard({
  workOrderId,
  title,
  workOrderType,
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
  const party = partyLine(guests, pets);
  const actionLabel = pendingAcceptance ? "Accept" : meta.actionLabel;

  return (
    <Card data-a2ui-component="WorkOrderCard" data-work-order-id={workOrderId}>
      <CardHeader>
        <p className="font-mono text-xs text-muted-foreground">
          {formatWorkOrderNumber(workOrderId)}
        </p>
        <CardTitle>
          {title} · {workOrderType}
        </CardTitle>
        <CardDescription className="font-serif text-sm">
          {unitLabel} · {address}
        </CardDescription>
        <CardAction>
          {pendingAcceptance ? (
            <Badge variant="attention">New — preview</Badge>
          ) : (
            <Badge variant={meta.badgeVariant}>{meta.label}</Badge>
          )}
        </CardAction>
      </CardHeader>

      <CardContent>
        <dl>
          {config ? <DetailRow label="Config" value={config} /> : null}
          <DetailRow label="Due by" value={formatDateTime(dueBy)} />
          {party ? <DetailRow label="Guests" value={party} /> : null}
          <DetailRow label="Rate" value={formatMoney(rateCents)} />
        </dl>
        {/* `rateNote` already carries its own phrasing ("$85 on approval ·
            paid outside the app"), so it sits under the rows rather than
            doubling the amount inside the Rate row. */}
        {rateNote ? (
          <p className="pt-2 font-serif text-sm text-muted-foreground">
            {rateNote}
          </p>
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

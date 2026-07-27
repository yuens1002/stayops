/**
 * `WorkOrderRequestConfirmation` — Track F / D3, guest spec §5.2.
 *
 * The receipt the guest gets after "report a problem": "Work Order #483 —
 * Maintenance", the `Requested` pill, their own words quoted back, the unit,
 * and the owner-notified reassurance line. Read-only — the guest has no action
 * to take here.
 */
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { CatalogComponentProps } from "@/components/a2ui/registry";

import { DetailList, DetailRow } from "./DetailRow";
import { formatWorkOrderRef, WORK_ORDER_TYPE_LABELS } from "@/lib/format";

export function WorkOrderRequestConfirmation({
  workOrderId,
  workOrderType,
  status,
  issue,
  unitLabel,
  message,
}: CatalogComponentProps<"WorkOrderRequestConfirmation">) {
  return (
    <Card
      data-a2ui-component="WorkOrderRequestConfirmation"
      data-work-order-id={workOrderId}
      size="sm"
    >
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono">
            Work Order {formatWorkOrderRef(workOrderId)}
          </span>
          <span className="text-muted-foreground">—</span>
          <span>{WORK_ORDER_TYPE_LABELS[workOrderType]}</span>
        </CardTitle>
        <div>
          <Badge variant="attention" data-status={status}>
            Requested
          </Badge>
        </div>
      </CardHeader>
      <CardContent>
        <blockquote className="border-l-2 border-accent-tint pl-3 font-serif text-sm">
          &ldquo;{issue}&rdquo;
        </blockquote>
        <DetailList>
          <DetailRow label="Unit">{unitLabel}</DetailRow>
        </DetailList>
        {message ? (
          <p className="pt-1 font-serif text-sm text-muted-foreground">
            {message}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

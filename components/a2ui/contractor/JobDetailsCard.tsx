/**
 * `JobDetailsCard` — Track F / D4 (contractor spec §2, §4).
 *
 * The logistics card the agent renders in reply to "how do I get in?": door
 * code, parking, supplies location, and any free-text notes. Server component
 * — read-only by nature. Optional catalog fields render only when present.
 */
import { CarIcon, HomeIcon, KeyRoundIcon, PackageIcon, InfoIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { JobDetailsCardProps } from "@/lib/a2ui/catalog";

import { formatWorkOrderNumber } from "@/lib/format";

type DetailField = {
  key: keyof Pick<
    JobDetailsCardProps,
    "doorCode" | "parking" | "suppliesLocation" | "notes"
  >;
  label: string;
  icon: LucideIcon;
  /**
   * A door code is a credential the contractor transcribes character-for-
   * character — a genuine code string, the one case where mono survives the
   * numeral retirement (PLAN.md "Typography rule"; spec §8's tokens line).
   */
  mono?: boolean;
};

const DETAIL_FIELDS: DetailField[] = [
  { key: "doorCode", label: "Door code", icon: KeyRoundIcon, mono: true },
  { key: "parking", label: "Parking", icon: CarIcon },
  { key: "suppliesLocation", label: "Supplies", icon: PackageIcon },
  { key: "notes", label: "Notes", icon: InfoIcon },
];

/**
 * One logistics row rendered as a **key/value pair** (D7): a sans-serif `dt`
 * label over the value. `valueClassName` carries the per-row face — the sans UI
 * base for keyed values (property), serif for the prose access notes, and the
 * surviving mono for the door-code credential.
 */
function DetailRow({
  icon: Icon,
  label,
  value,
  valueClassName,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  valueClassName: string;
}) {
  return (
    <div className="flex items-start gap-3 border-b border-divider py-2.5 last:border-b-0">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className={valueClassName}>{value}</dd>
      </div>
    </div>
  );
}

export function JobDetailsCard(props: JobDetailsCardProps) {
  const { workOrderId, unitLabel } = props;
  const fields = DETAIL_FIELDS.filter((field) => props[field.key]);

  return (
    <Card data-a2ui-component="JobDetailsCard" data-work-order-id={workOrderId}>
      <CardHeader>
        <p className="text-xs text-muted-foreground">
          {formatWorkOrderNumber(workOrderId)}
        </p>
        <CardTitle>Job details</CardTitle>
      </CardHeader>

      <CardContent>
        {/* Property renders as a key/value pair (sans), not a serif subtitle
            (D7). Address is not on this card's frozen props — it rides on the
            WorkOrderCard summary that carries it. */}
        <dl>
          <DetailRow
            icon={HomeIcon}
            label="Property"
            value={unitLabel}
            valueClassName="text-sm"
          />
          {fields.map(({ key, label, icon: Icon, mono }) => (
            <DetailRow
              key={key}
              icon={Icon}
              label={label}
              value={props[key] as string}
              valueClassName={
                mono
                  ? "font-system text-base tracking-wide"
                  : "font-prose text-sm"
              }
            />
          ))}
        </dl>
        {fields.length === 0 ? (
          <p className="mt-3 font-prose text-sm text-muted-foreground">
            No access details on file yet — ask the owner here and they&apos;ll
            see it.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

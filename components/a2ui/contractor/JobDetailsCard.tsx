/**
 * `JobDetailsCard` — Track F / D4 (contractor spec §2, §4).
 *
 * The logistics card the agent renders in reply to "how do I get in?": door
 * code, parking, supplies location, and any free-text notes. Server component
 * — read-only by nature. Optional catalog fields render only when present.
 */
import { CarIcon, KeyRoundIcon, PackageIcon, InfoIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  Card,
  CardContent,
  CardDescription,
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
  /** Door codes are tokens — §8 renders tokens in monospace. */
  mono?: boolean;
};

const DETAIL_FIELDS: DetailField[] = [
  { key: "doorCode", label: "Door code", icon: KeyRoundIcon, mono: true },
  { key: "parking", label: "Parking", icon: CarIcon },
  { key: "suppliesLocation", label: "Supplies", icon: PackageIcon },
  { key: "notes", label: "Notes", icon: InfoIcon },
];

export function JobDetailsCard(props: JobDetailsCardProps) {
  const { workOrderId, unitLabel } = props;
  const fields = DETAIL_FIELDS.filter((field) => props[field.key]);

  return (
    <Card data-a2ui-component="JobDetailsCard" data-work-order-id={workOrderId}>
      <CardHeader>
        <p className="font-mono text-xs text-muted-foreground">
          {formatWorkOrderNumber(workOrderId)}
        </p>
        <CardTitle>Job details</CardTitle>
        <CardDescription className="font-serif text-sm">
          {unitLabel}
        </CardDescription>
      </CardHeader>

      <CardContent>
        {fields.length === 0 ? (
          <p className="font-serif text-sm text-muted-foreground">
            No access details on file yet — ask the owner here and they&apos;ll
            see it.
          </p>
        ) : (
          <dl>
            {fields.map(({ key, label, icon: Icon, mono }) => (
              <div
                key={key}
                className="flex items-start gap-3 border-b border-divider py-2.5 last:border-b-0"
              >
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd
                    className={
                      mono
                        ? "font-mono text-base tracking-wide"
                        : "font-serif text-sm"
                    }
                  >
                    {props[key]}
                  </dd>
                </div>
              </div>
            ))}
          </dl>
        )}
      </CardContent>
    </Card>
  );
}

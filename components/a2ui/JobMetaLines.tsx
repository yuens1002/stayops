/**
 * `JobMetaLines` — Design pass / D5 (AC-UI-5).
 *
 * The shared job/work-order row anatomy used by BOTH the owner Jobs page
 * (`OwnerJobRow`) and the contractor stream (`WorkOrderCard`), so the two
 * surfaces stay in parity from one source instead of two drifting copies:
 *
 *   📍 unit · address      (pin + address)
 *   🛏 2BR/1BA · 4 guests   (config + guests, with pets when present)
 *   🕑 Aug 13 · 11:00 AM    (clock + due date-and-time)
 *
 * Everything here is structured data (address, config, counts, a date), so it
 * renders sans-serif per the typography rule (money/dates/refs/key-value rows
 * are sans; serif is reserved for prose). Server component.
 */
import { BedDoubleIcon, ClockIcon, MapPinIcon } from "lucide-react";

import { formatDateTime, formatGuests } from "@/lib/format";

function MetaLine({
  icon,
  children,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <span className="mt-0.5 shrink-0 [&_svg]:size-3.5">{icon}</span>
      <span className="min-w-0">{children}</span>
    </div>
  );
}

export function JobMetaLines({
  unitLabel,
  address,
  config,
  guests,
  pets,
  dueBy,
}: {
  unitLabel?: string;
  address: string;
  config?: string;
  guests?: number;
  pets?: boolean;
  dueBy: string;
}) {
  const place = [unitLabel, address].filter(Boolean).join(" · ");

  const configParts: string[] = [];
  if (config) configParts.push(config);
  if (guests !== undefined) configParts.push(formatGuests(guests));
  if (pets !== undefined) configParts.push(pets ? "pets" : "no pets");
  const configLine = configParts.join(" · ");

  return (
    <div className="flex flex-col gap-1">
      <MetaLine icon={<MapPinIcon aria-label="Location" />}>{place}</MetaLine>
      {configLine ? (
        <MetaLine icon={<BedDoubleIcon aria-label="Configuration" />}>
          {configLine}
        </MetaLine>
      ) : null}
      <MetaLine icon={<ClockIcon aria-label="Due" />}>
        {formatDateTime(dueBy)}
      </MetaLine>
    </div>
  );
}

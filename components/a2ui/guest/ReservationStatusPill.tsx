/**
 * Reservation status pill — Track F / D3.
 *
 * Guest spec §5.1: the reservation lifecycle (`upcoming | checked_in | past`)
 * renders as a §8 status pill — tinted background, strong foreground. Labels
 * and pill variants are a single data-driven map keyed by the catalog's
 * `RESERVATION_STATUSES`, so a new status is a compile error here, not a
 * silent blank pill.
 */
import { Badge, type badgeVariants } from "@/components/ui/badge";
import type { ReservationStatus } from "@/lib/a2ui/catalog";
import type { VariantProps } from "class-variance-authority";

type BadgeVariant = VariantProps<typeof badgeVariants>["variant"];

const RESERVATION_STATUS_PRESENTATION: Record<
  ReservationStatus,
  { label: string; variant: BadgeVariant }
> = {
  upcoming: { label: "Upcoming", variant: "routine" },
  checked_in: { label: "Checked in", variant: "success" },
  past: { label: "Past", variant: "outline" },
};

export function ReservationStatusPill({
  status,
  className,
}: {
  status: ReservationStatus;
  className?: string;
}) {
  const { label, variant } = RESERVATION_STATUS_PRESENTATION[status];
  return (
    <Badge variant={variant} data-status={status} className={className}>
      {label}
    </Badge>
  );
}

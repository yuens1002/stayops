/**
 * Labelled chip section — FEATURES / AMENITIES.
 *
 * Cross-surface presentational primitive: an uppercase sans section label over
 * a wrap of outline `Badge` chips. Shared by the owner properties page (Design
 * Pass D3) and the guest `ReservationDetailCard` (Design Pass D6 / AC-UI-6) so
 * the two chip sections always read identically. Renders nothing when empty, so
 * callers can pass `features`/`amenities` unguarded.
 */
import { Badge } from "@/components/ui/badge";

export function ChipSection({
  label,
  items,
}: {
  label: string;
  items: readonly string[];
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
        {label}
      </h3>
      <ul className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <li key={item}>
            <Badge variant="outline">{item}</Badge>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * `BookingsIndexList` — Track F / D5.
 *
 * "Your stays" index (guest spec §5.5): one row per stay with property name,
 * date range, nights, and the §3 status pill. Row dividers follow owner spec
 * §8 — never after the last row.
 *
 * Server component; the catalog carries no row callbacks, so rows are content,
 * not links (deep-linking arrives with the guest shell in D7).
 */
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { BookingsIndexListProps } from "@/lib/a2ui/catalog";

import {
  countNights,
  formatDateRange,
  RESERVATION_STATUS_PRESENTATION,
} from "./format";

/** Catalog note: "Renderer defaults to 'Your stays'." */
const DEFAULT_TITLE = "Your stays";

export function BookingsIndexList({ title, stays }: BookingsIndexListProps) {
  return (
    <Card data-a2ui-component="BookingsIndexList">
      <CardHeader>
        <CardTitle>{title ?? DEFAULT_TITLE}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul>
          {stays.map((stay) => {
            const status = RESERVATION_STATUS_PRESENTATION[stay.status];
            const nights = countNights(stay.checkIn, stay.checkOut);
            return (
              <li
                key={stay.bookingId}
                data-booking-id={stay.bookingId}
                className="flex items-center justify-between gap-3 border-b border-divider py-3 first:pt-0 last:border-b-0 last:pb-0"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {stay.propertyName}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                    {formatDateRange(stay.checkIn, stay.checkOut)} ·{" "}
                    {nights} {nights === 1 ? "night" : "nights"}
                  </p>
                </div>
                <Badge variant={status.variant} className="shrink-0">
                  {status.label}
                </Badge>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

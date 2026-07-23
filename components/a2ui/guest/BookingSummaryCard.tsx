/**
 * `BookingSummaryCard` — Track F / D3, guest spec §5.5 / §8.
 *
 * One stay, compactly: cover photo with the floating status pill, property +
 * unit heading, then the dates · nights · guests · total metadata rows. Props
 * are exactly `bookingSummaryCardProps` from the frozen catalog.
 */
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { CatalogComponentProps } from "@/components/a2ui/registry";

import { CoverPhoto } from "./CoverPhoto";
import { DetailList, DetailRow } from "./DetailRow";
import {
  formatCurrency,
  formatDateRange,
  formatGuests,
  formatNights,
} from "./format";
import { ReservationStatusPill } from "./ReservationStatusPill";

export function BookingSummaryCard({
  bookingId,
  propertyName,
  unitLabel,
  coverPhotoUrl,
  status,
  checkIn,
  checkOut,
  guests,
  totalCents,
}: CatalogComponentProps<"BookingSummaryCard">) {
  const nights = formatNights(checkIn, checkOut);
  return (
    <Card
      data-a2ui-component="BookingSummaryCard"
      data-booking-id={bookingId}
      className={coverPhotoUrl ? "pt-0" : undefined}
    >
      {coverPhotoUrl ? (
        <CoverPhoto
          src={coverPhotoUrl}
          alt={propertyName}
          overlay={<ReservationStatusPill status={status} />}
        />
      ) : null}
      <CardHeader>
        <CardTitle>{propertyName}</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {unitLabel ? (
            <span className="text-xs text-muted-foreground">{unitLabel}</span>
          ) : null}
          {coverPhotoUrl ? null : <ReservationStatusPill status={status} />}
        </div>
      </CardHeader>
      <CardContent>
        <DetailList>
          <DetailRow label="Dates">
            {formatDateRange(checkIn, checkOut)}
            {nights ? ` · ${nights}` : null}
          </DetailRow>
          <DetailRow label="Guests">{formatGuests(guests)}</DetailRow>
          <DetailRow label="Total">{formatCurrency(totalCents)}</DetailRow>
        </DetailList>
      </CardContent>
    </Card>
  );
}

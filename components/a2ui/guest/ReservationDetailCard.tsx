"use client";

/**
 * `ReservationDetailCard` — Track F / D3, guest spec §5.1 / §3 (AC-UI-3).
 *
 * Cover photo with the floating status pill, location eyebrow, dates · nights
 * · bed/bath config · guests · total, check-in/out times, address, the listing
 * description (`ExpandableDescription`, clamped with a More/Less toggle), the
 * FEATURES + AMENITIES chip sections (`ChipSection`, null-guarded when empty),
 * the 24h-gated access block (`AccessInfoBlock` holds the locked/unlocked
 * invariant), then the badge-tab row — Photos · Location · House rules · House
 * manual — each expanding inline. Guestbook is cut from v1 (guest spec §9.7),
 * so there is no fifth tab.
 *
 * Client component: the badge tabs are interactive (Radix Tabs). Tabs with no
 * content are not rendered at all rather than rendered empty.
 */
import Image from "next/image";
import type { ReactNode } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChipSection } from "@/components/a2ui/ChipSection";
import type { CatalogComponentProps } from "@/components/a2ui/registry";

import { AccessInfoBlock } from "./AccessInfoBlock";
import { CoverPhoto } from "./CoverPhoto";
import { DetailList, DetailRow } from "./DetailRow";
import { ExpandableDescription } from "./ExpandableDescription";
import {
  formatBedBath,
  formatDateRange,
  formatGuests,
  formatMoney,
  formatNights,
} from "@/lib/format";
import { ReservationStatusPill } from "./ReservationStatusPill";
import { RulesList } from "./RulesList";

/** Badge-styled tab trigger (guest spec §5.1 "badge-tab row"). */
const TAB_TRIGGER_CLASSNAME =
  "h-7 flex-none rounded-4xl border-border px-3 text-xs font-medium data-active:border-transparent data-active:bg-accent-tint data-active:text-accent-strong data-active:shadow-none";

type TabPanel = { value: string; label: string; content: ReactNode };

function PhotoGrid({ photos, alt }: { photos: string[]; alt: string }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {photos.map((photo, index) => (
        <div
          key={photo}
          className="relative aspect-square overflow-hidden rounded-md bg-muted"
        >
          <Image
            src={photo}
            alt={`${alt} — photo ${index + 1}`}
            fill
            unoptimized
            sizes="120px"
            className="object-cover"
          />
        </div>
      ))}
    </div>
  );
}

export function ReservationDetailCard({
  bookingId,
  propertyName,
  unitLabel,
  coverPhotoUrl,
  status,
  locationEyebrow,
  checkIn,
  checkOut,
  checkInTime,
  checkOutTime,
  guests,
  totalCents,
  address,
  description,
  bedrooms,
  bathrooms,
  features,
  amenities,
  accessInfo,
  photos,
  mapImageUrl,
  houseRules,
  houseManual,
}: CatalogComponentProps<"ReservationDetailCard">) {
  const nights = formatNights(checkIn, checkOut);
  const config =
    bedrooms !== undefined && bathrooms !== undefined
      ? formatBedBath(bedrooms, bathrooms)
      : null;

  const tabs: TabPanel[] = [];
  if (photos.length > 0) {
    tabs.push({
      value: "photos",
      label: "Photos",
      content: <PhotoGrid photos={photos} alt={propertyName} />,
    });
  }
  if (mapImageUrl) {
    tabs.push({
      value: "location",
      label: "Location",
      content: (
        <div className="flex flex-col gap-2">
          <div className="relative aspect-3/2 w-full overflow-hidden rounded-md bg-muted">
            <Image
              src={mapImageUrl}
              alt={`Approximate area around ${propertyName}`}
              fill
              unoptimized
              sizes="(max-width: 640px) 100vw, 480px"
              className="object-cover"
            />
          </div>
          <p className="font-prose text-sm text-muted-foreground">{address}</p>
        </div>
      ),
    });
  }
  if (houseRules.length > 0) {
    tabs.push({
      value: "rules",
      label: "House rules",
      content: <RulesList rules={houseRules} />,
    });
  }
  if (houseManual) {
    tabs.push({
      value: "manual",
      label: "House manual",
      content: (
        <p className="font-prose text-sm whitespace-pre-line">{houseManual}</p>
      ),
    });
  }

  return (
    <Card
      data-a2ui-component="ReservationDetailCard"
      data-booking-id={bookingId}
      className="pt-0"
    >
      <CoverPhoto
        src={coverPhotoUrl}
        alt={propertyName}
        aspectClassName="aspect-3/2"
        overlay={<ReservationStatusPill status={status} />}
      />
      <CardHeader>
        <p className="font-heading text-xs font-bold tracking-wide text-muted-foreground uppercase">
          {locationEyebrow}
        </p>
        <CardTitle className="text-lg">{propertyName}</CardTitle>
        {unitLabel ? (
          <p className="text-xs text-muted-foreground">{unitLabel}</p>
        ) : null}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <DetailList>
          <DetailRow label="Dates">
            {formatDateRange(checkIn, checkOut)}
            {nights ? ` · ${nights}` : null}
          </DetailRow>
          <DetailRow label="Guests">
            {config ? `${config} · ` : null}
            {formatGuests(guests)}
          </DetailRow>
          <DetailRow label="Total">{formatMoney(totalCents)}</DetailRow>
          <DetailRow label="Check-in">{checkInTime}</DetailRow>
          <DetailRow label="Check-out">{checkOutTime}</DetailRow>
          <DetailRow label="Address">
            <span className="font-prose text-sm">{address}</span>
          </DetailRow>
        </DetailList>

        {description ? <ExpandableDescription text={description} /> : null}

        <ChipSection label="Features" items={features} />
        <ChipSection label="Amenities" items={amenities} />

        <AccessInfoBlock accessInfo={accessInfo} />

        {tabs.length > 0 ? (
          <Tabs defaultValue={tabs[0].value}>
            {/* Badge-tabs: the list is chrome-less (no track), the triggers
                carry the pill styling — guest spec §5.1. */}
            <TabsList className="h-auto! w-full flex-wrap justify-start gap-1.5 bg-transparent p-0">
              {tabs.map((tab) => (
                <TabsTrigger
                  key={tab.value}
                  value={tab.value}
                  className={TAB_TRIGGER_CLASSNAME}
                >
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
            {tabs.map((tab) => (
              <TabsContent key={tab.value} value={tab.value} className="pt-1">
                {tab.content}
              </TabsContent>
            ))}
          </Tabs>
        ) : null}
      </CardContent>
    </Card>
  );
}

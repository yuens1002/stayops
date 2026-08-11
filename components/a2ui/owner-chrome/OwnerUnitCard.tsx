/**
 * `OwnerUnitCard` — one rentable unit on the owner property-detail page (M1
 * enhancement 2026-08-10; owner spec §5.1).
 *
 * Mirrors the guest `ReservationDetailCard` look — cover photo, title, config,
 * price, the full "About this space" description, feature/amenity chips, house
 * rules, and a photo strip — MINUS the booking-specific bits (no status pill,
 * dates, guests, total, access info, or reviews). This is how the owner sees a
 * unit the way a guest will: a multi-unit property (e.g. Silver Spring → Sofi +
 * Louis) shows one card per rentable unit; a single-unit property shows its one.
 *
 * Read-only (all CRUD is the agent's). Photos come from `unit.photos` (StayOps
 * Blob URLs); a not-yet-photographed unit renders a muted frame and omits the
 * strip. Server component — the only interactive descendant is
 * `ExpandableDescription`, itself a client component.
 */
import { ChipSection } from "@/components/a2ui/ChipSection";
import { CoverPhoto } from "@/components/a2ui/guest/CoverPhoto";
import { ExpandableDescription } from "@/components/a2ui/guest/ExpandableDescription";
import { PhotoGrid } from "@/components/a2ui/guest/PhotoGrid";
import { UNIT_TYPE_LABELS } from "@/components/a2ui/owner-chrome/fixtures";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Unit } from "@/lib/services/propertyService";
import { formatBedBath, formatRate, primaryRate } from "@/lib/format";

/** `bedrooms · bathrooms · maxGuests` → `"2BR/1BA · Sleeps 4"`. Bed/bath is
 * dropped when the unit carries no bed/bath config (both nullable) rather than
 * rendering "0BR/0BA". */
function formatUnitConfig(unit: Unit): string {
  const sleeps = `Sleeps ${unit.maxGuests}`;
  if (unit.bedrooms === null || unit.bathrooms === null) return sleeps;
  return `${formatBedBath(unit.bedrooms, unit.bathrooms)} · ${sleeps}`;
}

export function OwnerUnitCard({ unit }: { unit: Unit }) {
  const rate = primaryRate(unit.rates);
  const photoUrls = unit.photos.map((photo) => photo.url);

  return (
    <Card data-owner-unit={unit.id} className="pt-0">
      {unit.photos.length > 0 ? (
        <CoverPhoto
          src={unit.photos[0].url}
          alt={unit.photos[0].alt ?? unit.label}
          aspectClassName="aspect-3/2"
          overlay={<Badge variant="secondary">{UNIT_TYPE_LABELS[unit.unitType]}</Badge>}
        />
      ) : (
        <div className="relative aspect-3/2 w-full bg-muted">
          <div className="absolute top-3 right-3">
            <Badge variant="secondary">{UNIT_TYPE_LABELS[unit.unitType]}</Badge>
          </div>
        </div>
      )}

      <CardHeader>
        <CardTitle className="text-lg">{unit.label}</CardTitle>
        <p className="text-xs text-muted-foreground">{formatUnitConfig(unit)}</p>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        <p className="text-sm font-medium text-foreground">
          {rate ? formatRate(rate) : "No rate set"}
        </p>

        {unit.description ? (
          <ExpandableDescription text={unit.description} />
        ) : null}

        <ChipSection label="Features" items={unit.features} />
        <ChipSection label="Amenities" items={unit.amenities} />

        {/* House rules — the unit column is a single prose blob (no code
            splitter exists; the guest path hands the raw string to the agent),
            so it renders as one labeled serif paragraph, not an invented list. */}
        {unit.houseRules ? (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              House rules
            </h3>
            <p className="font-prose text-sm whitespace-pre-line text-muted-foreground">
              {unit.houseRules}
            </p>
          </div>
        ) : null}

        {photoUrls.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
              Photos
            </h3>
            <PhotoGrid photos={photoUrls} alt={unit.label} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/**
 * Properties page — Track F / D6 (owner spec §5.1); enriched in Design Pass D3;
 * repointed to live services in M1 / D6.
 *
 * Portfolio list: per property, name + status pill, type summary, address,
 * bed/bath-sleeps config, listing description, FEATURES + AMENITIES chip
 * sections, nightly rate, and — under an explicit "Next" label — the next
 * upcoming calendar event (checkout / check-in / turnover). Read-only: all CRUD
 * runs through the agent (owner spec §1), marked by the header's lock chip.
 *
 * Live reads now back the page (was `OWNER_PROPERTIES` fixture): a property card
 * aggregates its units (`propertyService.listProperties` + `listUnits`) — the
 * space-detail fields (description/features/amenities/bedrooms/bathrooms) live on
 * the units. The "Next" event is derived from upcoming bookings + turnovers and
 * is OPTIONAL: a freshly-imported portfolio has units but no bookings yet, so a
 * property with nothing scheduled renders without the chip rather than crashing.
 *
 * Server component; dynamic (a live read of portfolio state, never prerendered).
 */
import { CalendarClockIcon, MapPinIcon } from "lucide-react";

import { ChipSection } from "@/components/a2ui/ChipSection";
import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import type {
  OwnerProperty,
  PropertyConfig,
  PropertyNextEvent,
  PropertyStatus,
} from "@/components/a2ui/owner-chrome/fixtures";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import type { UnitRate } from "@/lib/db/schema";
import {
  formatBedBath,
  formatRate,
  formatShortDate,
  primaryRate,
} from "@/lib/format";
import { listBookingsInRange } from "@/lib/services/bookingService";
import {
  listProperties,
  listUnits,
  type Unit,
} from "@/lib/services/propertyService";
import { listWorkOrders } from "@/lib/services/workOrderService";

export const dynamic = "force-dynamic";

/** ms in a day — window width for the "next upcoming event" lookahead. */
const MS_PER_DAY = 86_400_000;

/** Unit type → owner-facing summary word (single-unit properties). */
const UNIT_TYPE_LABELS: Record<Unit["unitType"], string> = {
  whole_property: "Whole home",
  adu: "ADU",
  private_room: "Private room",
  shared_room: "Shared room",
};

/** `{ bedrooms: 3, bathrooms: 3, sleeps: 9 }` → `"3BR/3BA · Sleeps 9"`. */
function formatConfig({ bedrooms, bathrooms, sleeps }: PropertyConfig): string {
  return `${formatBedBath(bedrooms, bathrooms)} · Sleeps ${sleeps}`;
}

/** Dedupe chip labels across a property's units, preserving first-seen order. */
function dedupe(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** Subtitle: a single-unit property names its type; multi-unit shows the count. */
function typeSummaryOf(units: readonly Unit[]): string {
  if (units.length === 1) return UNIT_TYPE_LABELS[units[0].unitType];
  return `${units.length} units`;
}

function PropertyCard({ property }: { property: OwnerProperty }) {
  return (
    <Card data-owner-property={property.id}>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-heading text-base font-bold text-foreground">
              {property.name}
            </h2>
            <p className="mt-0.5 font-prose text-sm text-muted-foreground">
              {property.typeSummary}
            </p>
          </div>
          <Badge variant={property.status === "active" ? "success" : "outline"}>
            {property.status === "active" ? "Active" : "Inactive"}
          </Badge>
        </div>

        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <MapPinIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
          {property.address}
        </p>

        {/* Bed/bath/sleeps config — sans key/value line (§8). */}
        <p className="text-sm font-medium text-foreground">
          {formatConfig(property.config)}
        </p>

        {/* Listing prose — serif body (typography rule). */}
        <p className="font-prose text-sm text-muted-foreground">
          {property.description}
        </p>

        <ChipSection label="Features" items={property.features} />
        <ChipSection label="Amenities" items={property.amenities} />

        <div className="flex items-center justify-between gap-3 border-t border-divider pt-3">
          {/* Rendered from the typed rate (per_night or per_month); omitted
              when no unit is priced yet — a unit may carry zero rates. */}
          <span className="text-sm">
            {property.fromRate ? (
              <>
                from <span>{formatRate(property.fromRate)}</span>
              </>
            ) : (
              <span className="text-muted-foreground">No rate set</span>
            )}
          </span>
          {/* Explicit "Next" label so the value cannot be misread as last
              activity (Design Pass D3). Omitted when nothing is scheduled — a
              just-imported portfolio has no bookings yet. */}
          {property.nextEvent ? (
            <span className="flex items-baseline gap-1.5 text-xs">
              <span className="text-[11px] tracking-wide text-muted-foreground uppercase">
                Next
              </span>
              <span className="flex items-center gap-1 text-foreground">
                <CalendarClockIcon
                  className="size-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                {property.nextEvent.label} ·{" "}
                {formatShortDate(property.nextEvent.date)}
              </span>
            </span>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * The earliest upcoming event across a property's units: a future check-in or
 * checkout (guest/lease stays; owner blocks are not guest events) or a scheduled
 * turnover clean. Returns `undefined` when nothing is scheduled ahead.
 */
function nextEventFor(
  unitIds: ReadonlySet<string>,
  bookings: Awaited<ReturnType<typeof listBookingsInRange>>,
  turnovers: Awaited<ReturnType<typeof listWorkOrders>>,
  now: Date,
): PropertyNextEvent | undefined {
  const iso10 = (d: Date) => d.toISOString().slice(0, 10);
  let best: { at: Date; event: PropertyNextEvent } | undefined;
  const consider = (at: Date, event: PropertyNextEvent) => {
    if (at.getTime() <= now.getTime()) return;
    if (!best || at.getTime() < best.at.getTime()) best = { at, event };
  };

  for (const booking of bookings) {
    if (!unitIds.has(booking.unitId) || booking.kind === "block") continue;
    consider(booking.checkIn, {
      kind: "checkin",
      label: "Check-in",
      date: iso10(booking.checkIn),
    });
    consider(booking.checkOut, {
      kind: "checkout",
      label: "Checkout",
      date: iso10(booking.checkOut),
    });
  }
  for (const wo of turnovers) {
    if (wo.type !== "cleaning" || !wo.scheduledAt) continue;
    if (!unitIds.has(wo.unitId)) continue;
    consider(wo.scheduledAt, {
      kind: "turnover",
      label: "Turnover",
      date: iso10(wo.scheduledAt),
    });
  }
  return best?.event;
}

export default async function PropertiesPage() {
  const now = new Date();
  const [properties, units, upcomingBookings, upcomingTurnovers] =
    await Promise.all([
      listProperties(),
      listUnits(),
      listBookingsInRange({
        from: now,
        to: new Date(now.getTime() + 365 * MS_PER_DAY),
      }),
      listWorkOrders({ scheduledFrom: now }),
    ]);

  const unitsByProperty = new Map<string, Unit[]>();
  for (const unit of units) {
    const list = unitsByProperty.get(unit.propertyId) ?? [];
    list.push(unit);
    unitsByProperty.set(unit.propertyId, list);
  }

  const ownerProperties: OwnerProperty[] = properties.map((property) => {
    const propertyUnits = unitsByProperty.get(property.id) ?? [];
    const unitIds = new Set(propertyUnits.map((u) => u.id));
    const status: PropertyStatus = propertyUnits.some(
      (u) => u.status === "active",
    )
      ? "active"
      : "inactive";
    const config: PropertyConfig = {
      bedrooms: propertyUnits.reduce((sum, u) => sum + (u.bedrooms ?? 0), 0),
      bathrooms: propertyUnits.reduce((sum, u) => sum + (u.bathrooms ?? 0), 0),
      sleeps: propertyUnits.reduce((sum, u) => sum + u.maxGuests, 0),
    };
    // Headline "from" rate: the cheapest unit's primary rate across the
    // property. primaryRate prefers per_night, so a mixed portfolio naturally
    // headlines its nightly price; a property with no priced unit has none.
    const primaryRates = propertyUnits
      .map((u) => primaryRate(u.rates))
      .filter((rate): rate is UnitRate => rate !== null);
    const fromRate =
      primaryRates.length > 0
        ? primaryRates.reduce((cheapest, rate) =>
            rate.amountCents < cheapest.amountCents ? rate : cheapest,
          )
        : null;

    return {
      id: property.id,
      name: property.name,
      status,
      address: property.address,
      typeSummary: typeSummaryOf(propertyUnits),
      config,
      description:
        property.description ??
        propertyUnits.find((u) => u.description)?.description ??
        "",
      features: dedupe(propertyUnits.flatMap((u) => u.features)),
      amenities: dedupe(propertyUnits.flatMap((u) => u.amenities)),
      fromRate,
      nextEvent: nextEventFor(unitIds, upcomingBookings, upcomingTurnovers, now),
    };
  });

  return (
    <div className="flex flex-col gap-5">
      <OwnerPageHeader
        title="Properties"
        subtitle={`${ownerProperties.length} properties in your portfolio`}
      />
      <div className="flex flex-col gap-3">
        {ownerProperties.map((property) => (
          <PropertyCard key={property.id} property={property} />
        ))}
      </div>
    </div>
  );
}

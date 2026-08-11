/**
 * Properties page — Track F / D6 (owner spec §5.1); enriched in Design Pass D3;
 * repointed to live services in M1 / D6; list→detail flow added M1 (2026-08-10).
 *
 * Portfolio list: per property, a hero photo + status pill, name, unit-count /
 * type summary, address, bed/bath·sleeps config, a "from $X" rate, and — under
 * an explicit "Next" label — the next upcoming calendar event. Each card is a
 * link into `/properties/<id>`, where every rentable unit expands into its own
 * rich detail card (the way guests see the listing). Read-only: all CRUD runs
 * through the agent (owner spec §1), marked by the header's lock chip.
 *
 * Live reads back the page: a property card aggregates its units
 * (`propertyService.listProperties` + `listUnits`) — config/rate/status derive
 * from the units, and the hero is the first unit's first photo (`properties` has
 * no photos column). The full listing prose, features, and amenities are NOT on
 * the list card; they live on each unit's detail card. The "Next" event is
 * derived from upcoming bookings + turnovers and is OPTIONAL: a freshly-imported
 * portfolio has units but no bookings yet, so a property with nothing scheduled
 * renders without the chip rather than crashing.
 *
 * Server component; dynamic (a live read of portfolio state, never prerendered).
 */
import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import { OwnerPropertyCard } from "@/components/a2ui/owner-chrome/OwnerPropertyCard";
import {
  UNIT_TYPE_LABELS,
  type OwnerProperty,
  type PropertyConfig,
  type PropertyNextEvent,
  type PropertyStatus,
} from "@/components/a2ui/owner-chrome/fixtures";
import type { UnitRate } from "@/lib/db/schema";
import { primaryRate } from "@/lib/format";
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

/** Subtitle: a single-unit property names its type; multi-unit shows the count. */
function typeSummaryOf(units: readonly Unit[]): string {
  if (units.length === 1) return UNIT_TYPE_LABELS[units[0].unitType];
  return `${units.length} units`;
}

/** The property's hero: its first unit's first photo, or undefined when none. */
function heroPhotoOf(units: readonly Unit[]): OwnerProperty["heroPhoto"] {
  for (const unit of units) {
    if (unit.photos.length > 0) return unit.photos[0];
  }
  return undefined;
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
  // Both lookaheads share one bounded window: the "next event" only needs the
  // nearest upcoming item, so scanning all future-scheduled turnovers is waste.
  // Bound work orders to the same 1-year horizon as bookings (half-open
  // [scheduledFrom, scheduledTo)) so the query stays predictable as the dataset
  // grows — a turnover a year out is not a "next" chip anyone acts on.
  const lookaheadTo = new Date(now.getTime() + 365 * MS_PER_DAY);
  const [properties, units, upcomingBookings, upcomingTurnovers] =
    await Promise.all([
      listProperties(),
      listUnits(),
      listBookingsInRange({ from: now, to: lookaheadTo }),
      listWorkOrders({ scheduledFrom: now, scheduledTo: lookaheadTo }),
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
      heroPhoto: heroPhotoOf(propertyUnits),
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
          <OwnerPropertyCard key={property.id} property={property} />
        ))}
      </div>
    </div>
  );
}

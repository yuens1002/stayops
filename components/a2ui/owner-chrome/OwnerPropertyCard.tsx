/**
 * `OwnerPropertyCard` — the owner Properties list card (owner spec §5.1; M1
 * enhancement 2026-08-10).
 *
 * A compact, tappable listing card that mirrors the public booking cards guests
 * see: a hero photo, the property name + Active/Inactive pill, address, a
 * bed/bath·sleeps config line, the unit-count / type summary, a "from $X" rate,
 * and — under an explicit "Next" label — the next upcoming calendar event. The
 * WHOLE card is a link to `/properties/<id>`, where each rentable unit expands
 * into its own rich detail card; the list itself stays lean (the full listing
 * prose, features, and amenities live on the detail page, not here).
 *
 * Read-only: the card is a navigation target, never an edit affordance — all
 * CRUD runs through the agent (the page header's lock chip marks this). The hero
 * is the property's first unit's first photo (`properties` has no photos of its
 * own); a property with no photographed unit renders a muted frame so the card
 * never collapses.
 *
 * Server component.
 */
import { CalendarClockIcon, MapPinIcon } from "lucide-react";
import Link from "next/link";

import { CoverPhoto } from "@/components/a2ui/guest/CoverPhoto";
import type { OwnerProperty } from "@/components/a2ui/owner-chrome/fixtures";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { formatBedBath, formatRate, formatShortDate } from "@/lib/format";

/** `{ bedrooms: 3, bathrooms: 3, sleeps: 9 }` → `"3BR/3BA · Sleeps 9"`. */
function formatConfig({
  bedrooms,
  bathrooms,
  sleeps,
}: OwnerProperty["config"]): string {
  return `${formatBedBath(bedrooms, bathrooms)} · Sleeps ${sleeps}`;
}

export function OwnerPropertyCard({ property }: { property: OwnerProperty }) {
  return (
    <Link
      href={`/properties/${property.id}`}
      aria-label={`View ${property.name}`}
      className="block rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Card
        data-owner-property={property.id}
        className="pt-0 transition-shadow hover:ring-2 hover:ring-card-border"
      >
        {property.heroPhoto ? (
          <CoverPhoto
            src={property.heroPhoto.url}
            alt={property.heroPhoto.alt ?? property.name}
            aspectClassName="aspect-16/9"
            overlay={
              <Badge
                variant={property.status === "active" ? "success" : "outline"}
              >
                {property.status === "active" ? "Active" : "Inactive"}
              </Badge>
            }
          />
        ) : (
          <div className="relative aspect-16/9 w-full bg-muted">
            <div className="absolute top-3 right-3">
              <Badge
                variant={property.status === "active" ? "success" : "outline"}
              >
                {property.status === "active" ? "Active" : "Inactive"}
              </Badge>
            </div>
          </div>
        )}

        <CardContent className="flex flex-col gap-3">
          <div className="min-w-0">
            <h2 className="font-heading text-base font-bold text-foreground">
              {property.name}
            </h2>
            <p className="mt-0.5 font-prose text-sm text-muted-foreground">
              {property.typeSummary}
            </p>
          </div>

          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <MapPinIcon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
            {property.address}
          </p>

          {/* Bed/bath/sleeps config — sans key/value line (§8). */}
          <p className="text-sm font-medium text-foreground">
            {formatConfig(property.config)}
          </p>

          <div className="flex items-center justify-between gap-3 border-t border-divider pt-3">
            {/* Rendered from the typed rate (per_night or per_month); a property
                with no priced unit shows "No rate set" rather than nothing. */}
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
                activity (Design Pass D3). Omitted when nothing is scheduled. */}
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
    </Link>
  );
}

/**
 * Properties page — Track F / D6 (owner spec §5.1); enriched in Design Pass D3.
 *
 * Portfolio list: per property, name + status pill, type summary, address,
 * bed/bath-sleeps config, listing description, FEATURES + AMENITIES chip
 * sections, nightly rate, and — under an explicit "Next" label — the next
 * upcoming calendar event (checkout / check-in / turnover). Read-only: all CRUD
 * runs through the agent (owner spec §1), marked by the header's lock chip.
 * Fixture data (`OWNER_PROPERTIES`), zero backend.
 *
 * Server component.
 */
import { CalendarClockIcon, MapPinIcon } from "lucide-react";

import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import {
  OWNER_PROPERTIES,
  type OwnerProperty,
  type PropertyConfig,
} from "@/components/a2ui/owner-chrome/fixtures";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { formatMoney, formatShortDate } from "@/lib/format";

/** `{ bedrooms: 3, bathrooms: 3, sleeps: 9 }` → `"3BR/3BA · Sleeps 9"`. */
function formatConfig({ bedrooms, bathrooms, sleeps }: PropertyConfig): string {
  return `${bedrooms}BR/${bathrooms}BA · Sleeps ${sleeps}`;
}

/** Labelled chip section — FEATURES / AMENITIES (sans label, outline chips). */
function ChipSection({ label, items }: { label: string; items: readonly string[] }) {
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
          <span className="text-sm">
            from {formatMoney(property.fromNightlyRateCents)}
            <span className="text-muted-foreground"> / night</span>
          </span>
          {/* Explicit "Next" label so the value cannot be misread as last
              activity (Design Pass D3). */}
          <span className="flex items-baseline gap-1.5 text-xs">
            <span className="text-[11px] tracking-wide text-muted-foreground uppercase">
              Next
            </span>
            <span className="flex items-center gap-1 text-foreground">
              <CalendarClockIcon
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              {property.nextEvent.label} · {formatShortDate(property.nextEvent.date)}
            </span>
          </span>
        </div>
      </CardContent>
    </Card>
  );
}

export default function PropertiesPage() {
  return (
    <div className="flex flex-col gap-5">
      <OwnerPageHeader
        title="Properties"
        subtitle={`${OWNER_PROPERTIES.length} properties in your portfolio`}
      />
      <div className="flex flex-col gap-3">
        {OWNER_PROPERTIES.map((property) => (
          <PropertyCard key={property.id} property={property} />
        ))}
      </div>
    </div>
  );
}

/**
 * Properties page — Track F / D6 (owner spec §5.1).
 *
 * Portfolio list: per property, name + status pill, address, type · config,
 * nightly rate, and the next event (checkout / check-in / turnover). Read-only
 * — all CRUD runs through the agent (owner spec §1), marked by the header's
 * lock chip. Fixture data (`OWNER_PROPERTIES`), zero backend.
 *
 * Server component.
 */
import { ArrowRightIcon, MapPinIcon } from "lucide-react";

import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import {
  OWNER_PROPERTIES,
  type OwnerProperty,
} from "@/components/a2ui/owner-chrome/fixtures";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { formatMoney, formatShortDate } from "@/lib/format";

function PropertyCard({ property }: { property: OwnerProperty }) {
  return (
    <Card data-owner-property={property.id}>
      <CardContent className="flex flex-col gap-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-heading text-base font-bold text-foreground">
              {property.name}
            </h2>
            <p className="mt-0.5 font-serif text-sm text-muted-foreground">
              {property.typeConfig}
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

        <div className="flex items-center justify-between gap-3 border-t border-divider pt-3">
          <span className="font-mono text-sm">
            from {formatMoney(property.fromNightlyRateCents)}
            <span className="text-muted-foreground"> / night</span>
          </span>
          <span className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <ArrowRightIcon className="size-3.5" aria-hidden="true" />
            {property.nextEvent.label} {formatShortDate(property.nextEvent.date)}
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

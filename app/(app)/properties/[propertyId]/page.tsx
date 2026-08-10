/**
 * Property detail — the owner's list→detail drill (M1 enhancement 2026-08-10;
 * owner spec §5.1).
 *
 * The `/properties` list card links here. The page shows the property header
 * (name + address via `OwnerPageHeader`, so the read-only lock chip stays) and
 * the property-level description, then renders EACH rentable unit as its own
 * rich `OwnerUnitCard` — cover photo, config, rate, the full "About this space"
 * description, features/amenities, house rules, and a photo strip. A multi-unit
 * property (e.g. Silver Spring → Sofi + Louis) drills into one card per unit; a
 * single-unit property shows its one. Read-only: all CRUD is the agent's.
 *
 * Server component; dynamic (a live read of a property, never prerendered). An
 * unknown or malformed id → `notFound()` (getProperty has no uuid guard, so a
 * non-uuid segment is rejected before it reaches Postgres).
 */
import { ArrowLeftIcon } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";

import { OwnerPageHeader } from "@/components/a2ui/owner-chrome/OwnerPageHeader";
import { OwnerUnitCard } from "@/components/a2ui/owner-chrome/OwnerUnitCard";
import { getProperty, listUnits } from "@/lib/services/propertyService";

export const dynamic = "force-dynamic";

export default async function PropertyDetailPage({
  params,
}: {
  params: Promise<{ propertyId: string }>;
}) {
  const { propertyId } = await params;
  // A non-uuid segment can't match the uuid column (and would surface a Postgres
  // cast error); reject it as a 404 before querying, mirroring the token guard
  // in propertyService.getUnitByIcalExportToken.
  if (!z.uuid().safeParse(propertyId).success) notFound();

  const [property, units] = await Promise.all([
    getProperty(propertyId),
    listUnits({ propertyId }),
  ]);
  if (!property) notFound();

  return (
    <div className="flex flex-col gap-5">
      <Link
        href="/properties"
        className="flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon className="size-3.5 shrink-0" aria-hidden="true" />
        All properties
      </Link>

      <OwnerPageHeader title={property.name} subtitle={property.address} />

      {property.description ? (
        <p className="font-prose text-sm text-muted-foreground">
          {property.description}
        </p>
      ) : null}

      <div className="flex flex-col gap-4">
        {units.map((unit) => (
          <OwnerUnitCard key={unit.id} unit={unit} />
        ))}
      </div>
    </div>
  );
}

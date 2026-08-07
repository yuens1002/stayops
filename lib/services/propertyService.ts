/**
 * Property service — properties/units CRUD + iCal export-token rotation.
 *
 * Track B D1 (docs/features/track-b/plan.md). Business rules live here, not in
 * route handlers or agent tools; inputs are Zod-validated at this boundary and
 * row types derive from the frozen Drizzle schema (`lib/db/schema/properties`).
 *
 * Token model (PLAN.md "Data model" → units.ical_export_token): the unit's
 * export feed URL embeds the token as a capability. Consumers resolve the
 * token via {@link getUnitByIcalExportToken}; {@link rotateIcalExportToken}
 * replaces the stored value, so the previous token no longer resolves and the
 * old feed URL is dead (AC-FN-1, AC-FN-7).
 */
import { randomUUID } from "node:crypto";

import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  properties,
  rateTypeEnum,
  units,
  unitStatusEnum,
  unitTypeEnum,
} from "@/lib/db/schema";

// ---------------------------------------------------------------------------
// Row types (derived from the frozen schema — never hand-duplicated)
// ---------------------------------------------------------------------------

export type Property = typeof properties.$inferSelect;
export type Unit = typeof units.$inferSelect;

// ---------------------------------------------------------------------------
// Input schemas (Zod v4) — validation boundary for routes and agent tools
// ---------------------------------------------------------------------------

export const createPropertyInputSchema = z.strictObject({
  name: z.string().trim().min(1),
  address: z.string().trim().min(1),
});
export type CreatePropertyInput = z.infer<typeof createPropertyInputSchema>;

export const updatePropertyInputSchema = createPropertyInputSchema
  .partial()
  .refine((patch) => Object.values(patch).some((v) => v !== undefined), {
    message: "update requires at least one field",
  });
export type UpdatePropertyInput = z.infer<typeof updatePropertyInputSchema>;

export const createUnitInputSchema = z.strictObject({
  propertyId: z.uuid(),
  label: z.string().trim().min(1),
  unitType: z.enum(unitTypeEnum.enumValues),
  // Typed rate collection (per_night and/or per_month). OPTIONAL, not
  // defaulted: the DB column default ([]) covers an omitted rates on create,
  // and — crucially — leaving it `undefined` means the partial() update schema
  // ignores an absent `rates` instead of clobbering the stored collection with
  // []. The same rate type may not appear twice. `.optional()` is outermost so
  // the refine never runs against `undefined`.
  rates: z
    .array(
      z.object({
        rateType: z.enum(rateTypeEnum.enumValues),
        amountCents: z.int().nonnegative(),
      }),
    )
    .superRefine((rates, ctx) => {
      const seen = new Set<string>();
      rates.forEach((rate, i) => {
        if (seen.has(rate.rateType)) {
          ctx.addIssue({
            code: "custom",
            message: `duplicate rate type "${rate.rateType}"`,
            path: [i, "rateType"],
          });
        } else {
          seen.add(rate.rateType);
        }
      });
    })
    .optional(),
  maxGuests: z.int().positive(),
  status: z.enum(unitStatusEnum.enumValues).optional(),
  // Nullable copy fields: omit to leave unset, null to clear (on update).
  houseRules: z.string().nullish(),
  wifiNetwork: z.string().nullish(),
  wifiPassword: z.string().nullish(),
  doorCode: z.string().nullish(),
  houseManual: z.string().nullish(),
  cancellationPolicy: z.string().nullish(),
});
export type CreateUnitInput = z.infer<typeof createUnitInputSchema>;

/**
 * Update patch for a unit. `propertyId` is intentionally excluded (units do
 * not move between properties) and `icalExportToken` is never client-writable
 * — rotation happens only via {@link rotateIcalExportToken}.
 */
export const updateUnitInputSchema = createUnitInputSchema
  .omit({ propertyId: true })
  .partial()
  .refine((patch) => Object.values(patch).some((v) => v !== undefined), {
    message: "update requires at least one field",
  });
export type UpdateUnitInput = z.infer<typeof updateUnitInputSchema>;

// ---------------------------------------------------------------------------
// Properties CRUD
// ---------------------------------------------------------------------------

export async function createProperty(
  input: CreatePropertyInput,
): Promise<Property> {
  const values = createPropertyInputSchema.parse(input);
  const [row] = await db.insert(properties).values(values).returning();
  return row;
}

export async function getProperty(id: string): Promise<Property | null> {
  const [row] = await db.select().from(properties).where(eq(properties.id, id));
  return row ?? null;
}

export async function listProperties(): Promise<Property[]> {
  return db.select().from(properties).orderBy(properties.name);
}

export async function updateProperty(
  id: string,
  patch: UpdatePropertyInput,
): Promise<Property> {
  const values = updatePropertyInputSchema.parse(patch);
  const [row] = await db
    .update(properties)
    .set(values)
    .where(eq(properties.id, id))
    .returning();
  if (!row) throw new Error(`updateProperty: property not found: ${id}`);
  return row;
}

/**
 * Deletes a property. Fails (FK violation) while units still reference it —
 * delete or move the units first; no cascading destruction of booking data.
 */
export async function deleteProperty(id: string): Promise<void> {
  const deleted = await db
    .delete(properties)
    .where(eq(properties.id, id))
    .returning({ id: properties.id });
  if (deleted.length === 0)
    throw new Error(`deleteProperty: property not found: ${id}`);
}

// ---------------------------------------------------------------------------
// Units CRUD
// ---------------------------------------------------------------------------

export async function createUnit(input: CreateUnitInput): Promise<Unit> {
  const values = createUnitInputSchema.parse(input);
  const [row] = await db.insert(units).values(values).returning();
  return row;
}

export async function getUnit(id: string): Promise<Unit | null> {
  const [row] = await db.select().from(units).where(eq(units.id, id));
  return row ?? null;
}

export async function listUnits(filter?: {
  propertyId?: string;
  status?: (typeof unitStatusEnum.enumValues)[number];
}): Promise<Unit[]> {
  const conditions = [
    filter?.propertyId ? eq(units.propertyId, filter.propertyId) : undefined,
    filter?.status ? eq(units.status, filter.status) : undefined,
  ].filter((c) => c !== undefined);
  return db
    .select()
    .from(units)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(units.label);
}

export async function updateUnit(
  id: string,
  patch: UpdateUnitInput,
): Promise<Unit> {
  const values = updateUnitInputSchema.parse(patch);
  const [row] = await db
    .update(units)
    .set(values)
    .where(eq(units.id, id))
    .returning();
  if (!row) throw new Error(`updateUnit: unit not found: ${id}`);
  return row;
}

/**
 * Deletes a unit. Attached `calendar_feeds` rows cascade (schema-level);
 * bookings/work orders referencing the unit make the delete fail instead of
 * destroying history.
 */
export async function deleteUnit(id: string): Promise<void> {
  const deleted = await db
    .delete(units)
    .where(eq(units.id, id))
    .returning({ id: units.id });
  if (deleted.length === 0)
    throw new Error(`deleteUnit: unit not found: ${id}`);
}

// ---------------------------------------------------------------------------
// iCal export token (capability for /api/ical/[token] — Track B D7 consumes)
// ---------------------------------------------------------------------------

/**
 * Resolves an export-feed token to its unit. Returns null for unknown —
 * including rotated-away — tokens; the export route maps null to 404.
 */
export async function getUnitByIcalExportToken(
  token: string,
): Promise<Unit | null> {
  // Guard: a malformed token can't match the uuid column; skip the query
  // rather than surface a Postgres cast error to the caller.
  if (!z.uuid().safeParse(token).success) return null;
  const [row] = await db
    .select()
    .from(units)
    .where(eq(units.icalExportToken, token));
  return row ?? null;
}

/**
 * Replaces the unit's export-feed token with a fresh random UUID and returns
 * the new value. The previous token stops resolving the moment this commits —
 * rotation IS revocation of the old feed URL (AC-FN-1).
 */
export async function rotateIcalExportToken(unitId: string): Promise<string> {
  const [row] = await db
    .update(units)
    .set({ icalExportToken: randomUUID() })
    .where(eq(units.id, unitId))
    .returning({ icalExportToken: units.icalExportToken });
  if (!row)
    throw new Error(`rotateIcalExportToken: unit not found: ${unitId}`);
  return row.icalExportToken;
}

/**
 * Routine series + visit logging — monthly-retainer work (pool, landscaping).
 *
 * Source: docs/PLAN.md "Data model" → routine_series / routine_visits;
 * Track B plan D4 (AC-FN-4). Billed monthly, logged per visit.
 *
 * INVARIANT (owner spec §5.3/§6): routine visits NEVER generate work orders.
 * `logRoutineVisit` writes a `routine_visits` row and nothing else — it has
 * no code path that touches `work_orders`.
 */
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { routineSeries, routineSeriesStatusEnum, routineVisits } from "@/lib/db/schema";

export type RoutineSeries = typeof routineSeries.$inferSelect;
export type RoutineVisit = typeof routineVisits.$inferSelect;
export type RoutineSeriesStatus =
  (typeof routineSeriesStatusEnum.enumValues)[number];

export const createRoutineSeriesInputSchema = z.object({
  propertyId: z.uuid(),
  contactId: z.uuid(),
  title: z.string().min(1),
  /** Display copy (e.g. "Monthly retainer"), not an enum — schema comment. */
  cadence: z.string().min(1),
  visitsPerMonth: z.int().positive(),
  monthlyCostCents: z.int().nonnegative(),
});
export type CreateRoutineSeriesInput = z.input<
  typeof createRoutineSeriesInputSchema
>;

export const logRoutineVisitInputSchema = z.object({
  seriesId: z.uuid(),
  visitedAt: z.coerce.date(),
  note: z.string().min(1).optional(),
  photoUrl: z.url().optional(),
});
export type LogRoutineVisitInput = z.input<typeof logRoutineVisitInputSchema>;

export async function createRoutineSeries(
  input: CreateRoutineSeriesInput,
): Promise<RoutineSeries> {
  const values = createRoutineSeriesInputSchema.parse(input);
  const [row] = await db.insert(routineSeries).values(values).returning();
  return row;
}

export async function getRoutineSeries(
  id: string,
): Promise<RoutineSeries | undefined> {
  return db.query.routineSeries.findFirst({
    where: eq(routineSeries.id, z.uuid().parse(id)),
  });
}

export async function listRoutineSeries(filter?: {
  propertyId?: string;
  contactId?: string;
  status?: RoutineSeriesStatus;
}): Promise<RoutineSeries[]> {
  const conditions = [
    filter?.propertyId
      ? eq(routineSeries.propertyId, z.uuid().parse(filter.propertyId))
      : undefined,
    filter?.contactId
      ? eq(routineSeries.contactId, z.uuid().parse(filter.contactId))
      : undefined,
    filter?.status ? eq(routineSeries.status, filter.status) : undefined,
  ].filter((c) => c !== undefined);
  return db
    .select()
    .from(routineSeries)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(routineSeries.createdAt));
}

/** active | paused | ended — owner-driven lifecycle, no transition rules. */
export async function setRoutineSeriesStatus(
  id: string,
  status: RoutineSeriesStatus,
): Promise<RoutineSeries | undefined> {
  const seriesId = z.uuid().parse(id);
  const parsedStatus = z.enum(routineSeriesStatusEnum.enumValues).parse(status);
  const [row] = await db
    .update(routineSeries)
    .set({ status: parsedStatus })
    .where(eq(routineSeries.id, seriesId))
    .returning();
  return row;
}

/**
 * Logs a retainer visit against its series. Inserts ONE `routine_visits`
 * row — never a work order (see module invariant).
 */
export async function logRoutineVisit(
  input: LogRoutineVisitInput,
): Promise<RoutineVisit> {
  const values = logRoutineVisitInputSchema.parse(input);
  const [row] = await db.insert(routineVisits).values(values).returning();
  return row;
}

/**
 * Visits for a series, newest first. `from`/`to` bound `visited_at`
 * (inclusive) — e.g. a month window for the "n of m visits this month"
 * progress line (contractor spec §5.7).
 */
export async function listRoutineVisits(filter: {
  seriesId: string;
  from?: Date;
  to?: Date;
}): Promise<RoutineVisit[]> {
  const conditions = [
    eq(routineVisits.seriesId, z.uuid().parse(filter.seriesId)),
    filter.from ? gte(routineVisits.visitedAt, filter.from) : undefined,
    filter.to ? lte(routineVisits.visitedAt, filter.to) : undefined,
  ].filter((c) => c !== undefined);
  return db
    .select()
    .from(routineVisits)
    .where(and(...conditions))
    .orderBy(desc(routineVisits.visitedAt));
}

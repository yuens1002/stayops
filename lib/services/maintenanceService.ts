/**
 * Maintenance schedules + due-item computation for turnover folding.
 *
 * Source: docs/PLAN.md "Data model" → maintenance_schedules; contractor spec
 * §5.2 (maintenance steps folded into the turnover checklist with a
 * `Maintenance · quarterly · due by … · last done …` meta-line); Track B plan
 * D4 (AC-FN-4).
 *
 * The calendar-sync turnover generator (D6) calls `listDueMaintenanceItems`
 * with the turnover's scheduled date to merge due items into the generated
 * checklist; completing the folded step stamps `last_done_at` via
 * `markMaintenanceDone`.
 */
import { asc, eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { maintenanceCadenceEnum, maintenanceSchedules } from "@/lib/db/schema";

export type MaintenanceSchedule = typeof maintenanceSchedules.$inferSelect;
export type MaintenanceCadence =
  (typeof maintenanceCadenceEnum.enumValues)[number];

/** Cadence → interval in months (docs/PLAN.md maintenance_schedules cadence). */
export const MAINTENANCE_CADENCE_MONTHS = {
  monthly: 1,
  quarterly: 3,
  biannual: 6,
  annual: 12,
} as const satisfies Record<MaintenanceCadence, number>;

export const createMaintenanceScheduleInputSchema = z.object({
  unitId: z.uuid(),
  label: z.string().min(1),
  cadence: z.enum(maintenanceCadenceEnum.enumValues),
  lastDoneAt: z.coerce.date().optional(),
  note: z.string().min(1).optional(),
});
export type CreateMaintenanceScheduleInput = z.input<
  typeof createMaintenanceScheduleInputSchema
>;

export const listDueMaintenanceItemsInputSchema = z.object({
  unitId: z.uuid(),
  /**
   * End of the turnover window — the turnover's scheduled date (checkout
   * day). Items whose next due date falls on or before it are due.
   */
  dueBy: z.coerce.date(),
});
export type ListDueMaintenanceItemsInput = z.input<
  typeof listDueMaintenanceItemsInputSchema
>;

/** Due-by / last-done meta for a folded maintenance checklist step. */
export type DueMaintenanceItem = {
  schedule: MaintenanceSchedule;
  dueAt: Date;
  lastDoneAt: Date | null;
};

/** Calendar-month addition; JS Date clamps overflow by rolling forward. */
function addMonths(date: Date, months: number): Date {
  const next = new Date(date.getTime());
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

/**
 * Next due date: `last_done_at + cadence`; an item never done is due since
 * its creation (no baseline exists to defer it from — it folds into the
 * next turnover regardless of the window, see `listDueMaintenanceItems`).
 */
export function computeNextDueAt(
  schedule: Pick<MaintenanceSchedule, "cadence" | "lastDoneAt" | "createdAt">,
): Date {
  if (!schedule.lastDoneAt) return schedule.createdAt;
  return addMonths(
    schedule.lastDoneAt,
    MAINTENANCE_CADENCE_MONTHS[schedule.cadence],
  );
}

export async function createMaintenanceSchedule(
  input: CreateMaintenanceScheduleInput,
): Promise<MaintenanceSchedule> {
  const values = createMaintenanceScheduleInputSchema.parse(input);
  const [row] = await db
    .insert(maintenanceSchedules)
    .values(values)
    .returning();
  return row;
}

export async function listMaintenanceSchedules(
  unitId: string,
): Promise<MaintenanceSchedule[]> {
  return db
    .select()
    .from(maintenanceSchedules)
    .where(eq(maintenanceSchedules.unitId, z.uuid().parse(unitId)))
    .orderBy(asc(maintenanceSchedules.createdAt));
}

/**
 * Items due within the turnover window (next due date <= `dueBy`), most
 * overdue first — the set the turnover generator folds into the checklist.
 * A never-done schedule is always included: it has no baseline until its
 * first folded completion stamps one.
 */
export async function listDueMaintenanceItems(
  input: ListDueMaintenanceItemsInput,
): Promise<DueMaintenanceItem[]> {
  const { unitId, dueBy } = listDueMaintenanceItemsInputSchema.parse(input);
  const schedules = await db
    .select()
    .from(maintenanceSchedules)
    .where(eq(maintenanceSchedules.unitId, unitId));
  return schedules
    .map((schedule) => ({
      schedule,
      dueAt: computeNextDueAt(schedule),
      lastDoneAt: schedule.lastDoneAt,
    }))
    .filter(
      (item) =>
        item.lastDoneAt === null || item.dueAt.getTime() <= dueBy.getTime(),
    )
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}

/**
 * Stamps `last_done_at` — called when the folded maintenance step's
 * completion is recorded (contractor spec §5.2). Returns the updated row,
 * or undefined when no schedule has that id.
 */
export async function markMaintenanceDone(
  id: string,
  doneAt: Date = new Date(),
): Promise<MaintenanceSchedule | undefined> {
  const scheduleId = z.uuid().parse(id);
  const [row] = await db
    .update(maintenanceSchedules)
    .set({ lastDoneAt: doneAt })
    .where(eq(maintenanceSchedules.id, scheduleId))
    .returning();
  return row;
}

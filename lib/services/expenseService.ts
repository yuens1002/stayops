/**
 * Expense queries — reporting over work-order costs (mirrored on approval by
 * the work-order service, D3) and non-work-order costs (insurance, taxes).
 *
 * Source: docs/PLAN.md "Data model" → expenses; Track B plan D4. Per the D4
 * deliverable text this service is QUERIES only — the sole in-track write
 * path into `expenses` is the D3 approval mirror.
 */
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { expenses } from "@/lib/db/schema";

export type Expense = typeof expenses.$inferSelect;

export const expenseFiltersSchema = z.object({
  propertyId: z.uuid().optional(),
  unitId: z.uuid().optional(),
  workOrderId: z.uuid().optional(),
  category: z.string().min(1).optional(),
  /** Inclusive bounds on `incurred_at`. */
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
export type ExpenseFilters = z.input<typeof expenseFiltersSchema>;

function filterConditions(filters: z.output<typeof expenseFiltersSchema>) {
  return [
    filters.propertyId ? eq(expenses.propertyId, filters.propertyId) : undefined,
    filters.unitId ? eq(expenses.unitId, filters.unitId) : undefined,
    filters.workOrderId
      ? eq(expenses.workOrderId, filters.workOrderId)
      : undefined,
    filters.category ? eq(expenses.category, filters.category) : undefined,
    filters.from ? gte(expenses.incurredAt, filters.from) : undefined,
    filters.to ? lte(expenses.incurredAt, filters.to) : undefined,
  ].filter((c) => c !== undefined);
}

/** Expenses matching the filters, most recently incurred first. */
export async function listExpenses(
  filters: ExpenseFilters = {},
): Promise<Expense[]> {
  const conditions = filterConditions(expenseFiltersSchema.parse(filters));
  return db
    .select()
    .from(expenses)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(expenses.incurredAt));
}

export type ExpenseSummary = {
  totalCents: number;
  byCategory: Record<string, number>;
};

/** Total + per-category totals for the same filter set (reporting views). */
export async function summarizeExpenses(
  filters: ExpenseFilters = {},
): Promise<ExpenseSummary> {
  const conditions = filterConditions(expenseFiltersSchema.parse(filters));
  const rows = await db
    .select({
      category: expenses.category,
      totalCents: sql<number>`coalesce(sum(${expenses.amountCents}), 0)::int`,
    })
    .from(expenses)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .groupBy(expenses.category);
  const byCategory: Record<string, number> = {};
  let totalCents = 0;
  for (const row of rows) {
    byCategory[row.category] = row.totalCents;
    totalCents += row.totalCents;
  }
  return { totalCents, byCategory };
}

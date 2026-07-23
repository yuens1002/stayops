/**
 * Contacts CRUD — the owner's own cleaner/contractor contact list.
 *
 * Source: docs/PLAN.md "Data model" → contacts; Track B plan D4 (AC-FN-4).
 * No marketplace — just the user's known people. Contact-scoped access
 * tokens (`contact_tokens`) are owned by `lib/tokens.ts` (D5), not here.
 */
import { asc, eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { contacts, contactTypeEnum } from "@/lib/db/schema";

export type Contact = typeof contacts.$inferSelect;
export type ContactType = (typeof contactTypeEnum.enumValues)[number];

export const createContactInputSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(1).optional(),
  email: z.email().optional(),
  type: z.enum(contactTypeEnum.enumValues),
  defaultRateCents: z.int().nonnegative().optional(),
});
export type CreateContactInput = z.input<typeof createContactInputSchema>;

/**
 * Every column optional; nullable columns accept `null` to clear the value.
 * At least one field must be present.
 */
export const updateContactInputSchema = z
  .object({
    name: z.string().min(1),
    phone: z.string().min(1).nullable(),
    email: z.email().nullable(),
    type: z.enum(contactTypeEnum.enumValues),
    defaultRateCents: z.int().nonnegative().nullable(),
  })
  .partial()
  .refine((patch) => Object.values(patch).some((v) => v !== undefined), {
    message: "update requires at least one field",
  });
export type UpdateContactInput = z.input<typeof updateContactInputSchema>;

export async function createContact(
  input: CreateContactInput,
): Promise<Contact> {
  const values = createContactInputSchema.parse(input);
  const [row] = await db.insert(contacts).values(values).returning();
  return row;
}

export async function getContact(id: string): Promise<Contact | undefined> {
  return db.query.contacts.findFirst({
    where: eq(contacts.id, z.uuid().parse(id)),
  });
}

export async function listContacts(filter?: {
  type?: ContactType;
}): Promise<Contact[]> {
  return db
    .select()
    .from(contacts)
    .where(filter?.type ? eq(contacts.type, filter.type) : undefined)
    .orderBy(asc(contacts.name));
}

/** Returns the updated row, or undefined when no contact has that id. */
export async function updateContact(
  id: string,
  patch: UpdateContactInput,
): Promise<Contact | undefined> {
  const contactId = z.uuid().parse(id);
  const values = updateContactInputSchema.parse(patch);
  const [row] = await db
    .update(contacts)
    .set(values)
    .where(eq(contacts.id, contactId))
    .returning();
  return row;
}

/**
 * Deletes a contact. Returns true when a row was removed. A contact still
 * referenced by work orders or routine series fails the FK check — the DB
 * error propagates; callers decide how to surface it.
 */
export async function deleteContact(id: string): Promise<boolean> {
  const contactId = z.uuid().parse(id);
  const deleted = await db
    .delete(contacts)
    .where(eq(contacts.id, contactId))
    .returning({ id: contacts.id });
  return deleted.length > 0;
}

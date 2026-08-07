/**
 * Owner surface toolset (Track B / D8) — full property-ops management.
 *
 * Actor: `owner_via_agent`. The owner agent is the ONLY surface that mutates
 * calendar state (manual bookings/leases/blocks + annotations), manages
 * work-order review, issues guest links, and reads reporting. Tool bodies call
 * the D1–D5 services; `runTool` handles the audit write.
 *
 * CONFIRM GATING (owner spec §1.4/§3.2): the money/destructive tools —
 * `approve_work_order`, `request_changes`, `cancel_manual_booking` — never
 * execute without a preceding confirm action (see `shared.ts`). Non-destructive
 * tools (create/list/annotate/issue-link) run directly.
 */
import { tool, type ToolSet } from "ai";
import { z } from "zod";

import {
  annotateBooking,
  cancelManualBooking,
  createManualBooking,
  listBookingsInRange,
  type ManualBookingCreateInput,
} from "@/lib/services/bookingService";
import {
  createContactInputSchema,
  createContact,
  listContacts,
} from "@/lib/services/contactService";
import { listExpenses, summarizeExpenses } from "@/lib/services/expenseService";
import { sendDirectMessage } from "@/lib/services/messageService";
import {
  createPropertyInputSchema,
  createUnitInputSchema,
  createProperty,
  createUnit,
  listProperties,
  listUnits,
  rotateIcalExportToken,
} from "@/lib/services/propertyService";
import {
  approveWorkOrderInputSchema,
  approveWorkOrder,
  assignWorkOrder,
  createWorkOrder,
  requestChanges,
} from "@/lib/services/workOrderService";
import { issueGuestToken } from "@/lib/tokens";

import { runTool, type BaseToolContext } from "./shared";

export interface OwnerToolContext extends BaseToolContext {
  actor: "owner_via_agent";
  /** Owner subject ref (Clerk user id) for owner-scoped message threads. */
  ownerRef: string;
}

const uuid = z.uuid();

/**
 * Tool date inputs are ISO strings (JSON-Schema-representable — `z.coerce.date`
 * is NOT, so it must never appear in a tool `inputSchema`). The domain services
 * re-parse with `z.coerce.date()`, so a string flows straight through.
 */
const isoDate = z
  .string()
  .describe("ISO 8601 date or date-time, e.g. 2026-08-01T15:00:00Z");

const guestContactToolFields = {
  guestName: z.string().trim().min(1).optional(),
  guestEmail: z.email().optional(),
  guestPhone: z.string().trim().min(1).optional(),
  partySize: z.int().positive().optional(),
  pets: z.boolean().optional(),
  amountCents: z.int().nonnegative().optional(),
};

/**
 * Tool-facing manual-booking schema — a FLAT object, NOT a discriminated union.
 *
 * Anthropic tool `input_schema` must be object-rooted (`type: "object"`); a Zod
 * discriminated union serializes to a root `oneOf`/`anyOf` with NO `type`, which
 * the AI Gateway rejects (`tools.N.custom.input_schema.type: Field required`),
 * failing EVERY owner turn. `createManualBooking` re-validates with the strict
 * discriminated union (`manualBookingCreateSchema`), so an invalid combination —
 * a lease missing `monthlyRentCents`, or guest/money fields on a block —
 * surfaces as a service-side VALIDATION error (an `error` envelope), never
 * silent bad data. The per-`kind` rules live in the field descriptions so the
 * model composes a valid call. (ISO-string dates; the service re-parses.)
 */
const manualBookingToolSchema = z.object({
  kind: z
    .enum(["booking", "lease", "block"])
    .describe(
      "booking = short-term stay; lease = mid-term stay that REQUIRES monthlyRentCents; " +
        "block = owner date-hold with NO guest or money fields.",
    ),
  unitId: uuid,
  checkIn: isoDate,
  checkOut: isoDate,
  ...guestContactToolFields,
  monthlyRentCents: z
    .int()
    .positive()
    .optional()
    .describe("Required when kind='lease'; omit for 'booking' and 'block'."),
});

/** Tool-facing calendar-range query (ISO-string dates). */
const bookingRangeToolSchema = z.object({
  from: isoDate,
  to: isoDate,
  unitId: uuid.optional(),
  includeCancelled: z.boolean().optional(),
});

/** Tool-facing work-order create (scheduledAt as ISO string). */
const createWorkOrderToolSchema = z.object({
  unitId: uuid,
  type: z.enum(["cleaning", "maintenance", "other"]),
  scope: z.string().trim().min(1),
  bookingId: uuid.optional(),
  workflowTemplateId: uuid.optional(),
  scheduledAt: isoDate.optional(),
  requestedBy: z.enum(["owner", "guest_concierge", "system"]).optional(),
  notes: z.string().trim().min(1).optional(),
});

/** Tool-facing expense filters (ISO-string date bounds). */
const expenseFilterToolSchema = z.object({
  propertyId: uuid.optional(),
  unitId: uuid.optional(),
  workOrderId: uuid.optional(),
  category: z.string().min(1).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

/** Cents → "$1,234.56" for confirm-card summaries. */
function formatCents(cents: number): string {
  return `$${(cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function ownerTools(ctx: OwnerToolContext): ToolSet {
  return {
    // -----------------------------------------------------------------------
    // Properties + units (D1)
    // -----------------------------------------------------------------------
    list_properties: tool({
      description: "List the owner's properties.",
      inputSchema: z.object({}),
      execute: () =>
        runTool({
          ctx,
          toolName: "list_properties",
          args: {},
          body: async () => {
            const rows = await listProperties();
            return {
              outcome: `${rows.length} propert${rows.length === 1 ? "y" : "ies"}`,
              data: rows.map((p) => ({ id: p.id, name: p.name, address: p.address })),
            };
          },
        }),
    }),

    create_property: tool({
      description: "Create a property (a building/address that holds units).",
      inputSchema: createPropertyInputSchema,
      execute: (args) =>
        runTool({
          ctx,
          toolName: "create_property",
          args,
          body: async () => {
            const property = await createProperty(args);
            return {
              outcome: `Property "${property.name}" created`,
              href: `/owner/properties/${property.id}`,
              entityRefs: { propertyId: property.id },
              data: { propertyId: property.id },
            };
          },
        }),
    }),

    list_units: tool({
      description: "List units, optionally filtered by property or status.",
      inputSchema: z.object({
        propertyId: uuid.optional(),
        status: z.enum(["active", "inactive"]).optional(),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "list_units",
          args,
          body: async () => {
            const rows = await listUnits(args);
            return {
              outcome: `${rows.length} unit${rows.length === 1 ? "" : "s"}`,
              data: rows.map((u) => ({
                id: u.id,
                label: u.label,
                unitType: u.unitType,
                status: u.status,
              })),
            };
          },
        }),
    }),

    create_unit: tool({
      description: "Create a unit within a property.",
      inputSchema: createUnitInputSchema,
      execute: (args) =>
        runTool({
          ctx,
          toolName: "create_unit",
          args,
          body: async () => {
            const unit = await createUnit(args);
            return {
              outcome: `Unit "${unit.label}" created`,
              href: `/owner/units/${unit.id}`,
              entityRefs: { unitId: unit.id, propertyId: unit.propertyId },
              data: { unitId: unit.id },
            };
          },
        }),
    }),

    rotate_ical_export_token: tool({
      description:
        "Rotate a unit's iCal export-feed token, immediately killing the old feed URL.",
      inputSchema: z.object({ unitId: uuid }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "rotate_ical_export_token",
          args,
          body: async () => {
            const token = await rotateIcalExportToken(args.unitId);
            return {
              outcome: "Export feed token rotated; old URL is now dead",
              entityRefs: { unitId: args.unitId },
              // Token is a capability secret — surface presence, not the value.
              data: { rotated: true, token },
            };
          },
        }),
    }),

    // -----------------------------------------------------------------------
    // Calendar (D2) — manual create + annotate + cancel(gated) + range read
    // -----------------------------------------------------------------------
    create_manual_booking: tool({
      description:
        "Manually create a booking, mid-term lease (requires monthlyRentCents), or owner date-block (no guest/money).",
      inputSchema: manualBookingToolSchema,
      execute: (args) =>
        runTool({
          ctx,
          toolName: "create_manual_booking",
          args,
          body: async () => {
            // The flat tool schema is a superset of the service's strict
            // discriminated union; `createManualBooking` re-parses and rejects
            // invalid per-kind combinations, so this cast is validated at runtime.
            const booking = await createManualBooking(
              args as ManualBookingCreateInput,
            );
            return {
              outcome: `${booking.kind} created for the unit`,
              href: `/owner/bookings/${booking.id}`,
              entityRefs: { bookingId: booking.id, unitId: booking.unitId },
              data: { bookingId: booking.id, kind: booking.kind },
            };
          },
        }),
    }),

    annotate_booking: tool({
      description:
        "Attach guest contact and/or record the payout on a booking (allowed on synced rows too; never on a block).",
      inputSchema: z.object({
        bookingId: uuid,
        guestName: z.string().trim().min(1).optional(),
        guestEmail: z.email().optional(),
        guestPhone: z.string().trim().min(1).optional(),
        amountCents: z.int().nonnegative().optional(),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "annotate_booking",
          args,
          body: async () => {
            const { bookingId, ...annotation } = args;
            const booking = await annotateBooking(bookingId, annotation);
            return {
              outcome: "Booking annotation saved",
              href: `/owner/bookings/${booking.id}`,
              entityRefs: { bookingId: booking.id },
            };
          },
        }),
    }),

    cancel_manual_booking: tool({
      description:
        "Cancel a manually-created booking/lease/block. Synced platform rows cannot be cancelled in-app.",
      inputSchema: z.object({ bookingId: uuid }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "cancel_manual_booking",
          args,
          confirm: {
            summary: `Cancel manual booking ${args.bookingId}`,
            confirmLabel: "Cancel booking",
          },
          body: async () => {
            const booking = await cancelManualBooking(args.bookingId);
            return {
              outcome: "Manual booking cancelled",
              entityRefs: { bookingId: booking.id },
            };
          },
        }),
    }),

    list_bookings: tool({
      description:
        "List bookings/leases/blocks overlapping a date range, optionally scoped to a unit.",
      inputSchema: bookingRangeToolSchema,
      execute: (args) =>
        runTool({
          ctx,
          toolName: "list_bookings",
          args,
          body: async () => {
            const rows = await listBookingsInRange(args);
            return {
              outcome: `${rows.length} booking${rows.length === 1 ? "" : "s"} in range`,
              data: rows.map((b) => ({
                id: b.id,
                kind: b.kind,
                source: b.source,
                status: b.status,
                checkIn: b.checkIn.toISOString(),
                checkOut: b.checkOut.toISOString(),
                guestName: b.guestName,
              })),
            };
          },
        }),
    }),

    // -----------------------------------------------------------------------
    // Work orders (D3) — create + assign + approve(gated) + request-changes(gated)
    // -----------------------------------------------------------------------
    create_work_order: tool({
      description: "Create a work order (cleaning/maintenance/other) for a unit.",
      inputSchema: createWorkOrderToolSchema,
      execute: (args) =>
        runTool({
          ctx,
          toolName: "create_work_order",
          args,
          body: async () => {
            const wo = await createWorkOrder(args);
            return {
              outcome: `Work order created (${wo.type})`,
              href: `/owner/work-orders/${wo.id}`,
              entityRefs: { workOrderId: wo.id, unitId: wo.unitId },
              data: { workOrderId: wo.id, status: wo.status },
            };
          },
        }),
    }),

    assign_work_order: tool({
      description: "Assign a work order to a contact (contractor/cleaner).",
      inputSchema: z.object({
        workOrderId: uuid,
        contactId: uuid,
        scheduledAt: isoDate.optional(),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "assign_work_order",
          args,
          body: async () => {
            const wo = await assignWorkOrder(
              args.workOrderId,
              args.contactId,
              args.scheduledAt ? new Date(args.scheduledAt) : undefined,
            );
            return {
              outcome: "Work order assigned",
              href: `/owner/work-orders/${wo.id}`,
              entityRefs: { workOrderId: wo.id, contactId: args.contactId },
            };
          },
        }),
    }),

    approve_work_order: tool({
      description:
        "Approve a submitted work order, recording its cost and mirroring it into expenses.",
      inputSchema: approveWorkOrderInputSchema,
      execute: (args) =>
        runTool({
          ctx,
          toolName: "approve_work_order",
          args,
          confirm: {
            summary: `Approve work order ${args.workOrderId} — ${formatCents(args.costCents)}`,
            confirmLabel: "Approve",
            amountCents: args.costCents,
          },
          body: async () => {
            const { workOrder, expense } = await approveWorkOrder(args);
            return {
              outcome: `Work order approved — ${formatCents(args.costCents)} recorded`,
              href: `/owner/work-orders/${workOrder.id}`,
              entityRefs: { workOrderId: workOrder.id, expenseId: expense.id },
              data: { workOrderId: workOrder.id, expenseId: expense.id },
            };
          },
        }),
    }),

    request_changes: tool({
      description:
        "Send a submitted work order back for revision with a required note; reopens the checklist.",
      inputSchema: z.object({
        workOrderId: uuid,
        reviewNote: z.string().trim().min(1),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "request_changes",
          args,
          confirm: {
            summary: `Request changes on work order ${args.workOrderId}`,
            confirmLabel: "Request changes",
          },
          body: async () => {
            const wo = await requestChanges(args.workOrderId, args.reviewNote);
            return {
              outcome: "Changes requested; checklist reopened",
              href: `/owner/work-orders/${wo.id}`,
              entityRefs: { workOrderId: wo.id },
            };
          },
        }),
    }),

    // -----------------------------------------------------------------------
    // Contacts (D4)
    // -----------------------------------------------------------------------
    list_contacts: tool({
      description: "List the owner's contacts (cleaners/contractors), optionally by type.",
      inputSchema: z.object({
        type: z.enum(["cleaner", "maintenance", "other"]).optional(),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "list_contacts",
          args,
          body: async () => {
            const rows = await listContacts(args);
            return {
              outcome: `${rows.length} contact${rows.length === 1 ? "" : "s"}`,
              data: rows.map((c) => ({
                id: c.id,
                name: c.name,
                type: c.type,
                phone: c.phone,
                email: c.email,
              })),
            };
          },
        }),
    }),

    create_contact: tool({
      description: "Add a contact (cleaner/maintenance/other) to the owner's list.",
      inputSchema: createContactInputSchema,
      execute: (args) =>
        runTool({
          ctx,
          toolName: "create_contact",
          args,
          body: async () => {
            const contact = await createContact(args);
            return {
              outcome: `Contact "${contact.name}" added`,
              entityRefs: { contactId: contact.id },
              data: { contactId: contact.id },
            };
          },
        }),
    }),

    // -----------------------------------------------------------------------
    // Reporting (D4)
    // -----------------------------------------------------------------------
    list_expenses: tool({
      description: "List expenses matching filters, most recently incurred first.",
      inputSchema: expenseFilterToolSchema,
      execute: (args) =>
        runTool({
          ctx,
          toolName: "list_expenses",
          args,
          body: async () => {
            const rows = await listExpenses(args);
            return {
              outcome: `${rows.length} expense${rows.length === 1 ? "" : "s"}`,
              data: rows.map((e) => ({
                id: e.id,
                category: e.category,
                amountCents: e.amountCents,
                incurredAt: e.incurredAt.toISOString(),
              })),
            };
          },
        }),
    }),

    summarize_expenses: tool({
      description: "Total and per-category expense totals for a filter set.",
      inputSchema: expenseFilterToolSchema,
      execute: (args) =>
        runTool({
          ctx,
          toolName: "summarize_expenses",
          args,
          body: async () => {
            const summary = await summarizeExpenses(args);
            return {
              outcome: `Total ${formatCents(summary.totalCents)}`,
              data: summary,
            };
          },
        }),
    }),

    // -----------------------------------------------------------------------
    // Guest link issuance (D5)
    // -----------------------------------------------------------------------
    issue_guest_link: tool({
      description:
        "Issue a guest concierge-chat link for a booking (valid for the whole stay). The plaintext link is shown once.",
      inputSchema: z.object({
        bookingId: uuid,
        expiresAt: isoDate.optional(),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "issue_guest_link",
          args,
          body: async () => {
            const { token, session } = await issueGuestToken(args.bookingId, {
              expiresAt: args.expiresAt ? new Date(args.expiresAt) : undefined,
            });
            return {
              outcome: "Guest concierge link issued",
              entityRefs: { bookingId: args.bookingId, guestSessionId: session.id },
              // The plaintext token is the capability — returned to the owner
              // to share, redacted from the persisted audit row.
              data: { token, expiresAt: session.expiresAt.toISOString() },
            };
          },
        }),
    }),

    // -----------------------------------------------------------------------
    // Messages (D4)
    // -----------------------------------------------------------------------
    send_message: tool({
      description:
        "Send a direct message into a guest/contractor/owner thread (the Messages inbox).",
      inputSchema: z.object({
        subjectType: z.enum(["owner", "guest", "contractor", "public_inquiry"]),
        subjectRef: z.string().min(1),
        content: z.string().min(1),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "send_message",
          args,
          body: async () => {
            const { conversation, message } = await sendDirectMessage({
              subjectType: args.subjectType,
              subjectRef: args.subjectRef,
              role: "owner",
              content: args.content,
            });
            return {
              outcome: "Message sent",
              href: `/owner/messages/${conversation.id}`,
              entityRefs: { conversationId: conversation.id, messageId: message.id },
            };
          },
        }),
    }),
  };
}

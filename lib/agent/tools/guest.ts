/**
 * Guest surface toolset (Track B / D8) — "know everything about my stay".
 *
 * Actor: `guest`. Scoped to ONE booking (`ctx.bookingId`, resolved upstream
 * from the guest-session token, D5). Guests never mutate the calendar and
 * never see another stay: no tool accepts a booking id — they all operate on
 * the context booking.
 *
 * Plan-listed tools (PLAN.md "Guest concierge chat"): own-booking lookup,
 * space info WITH the 24h-before-check-in access gate, report-a-problem
 * (creates a maintenance work order, `requested_by=guest_concierge`),
 * late-checkout request flag (a flag, not a purchase), and message-the-host.
 */
import { tool, type ToolSet } from "ai";
import { z } from "zod";

import { getBooking } from "@/lib/services/bookingService";
import { sendDirectMessage } from "@/lib/services/messageService";
import { getUnit } from "@/lib/services/propertyService";
import { createWorkOrder } from "@/lib/services/workOrderService";

import { runTool, type BaseToolContext } from "./shared";

export interface GuestToolContext extends BaseToolContext {
  actor: "guest";
  /** The one booking this guest session is scoped to (D5 token resolution). */
  bookingId: string;
}

/**
 * Access info (Wi-Fi / door code / house manual) unlocks 24h before check-in
 * (guest spec §3). Before that the credentials are never sent to the client.
 */
const ACCESS_UNLOCK_LEAD_MS = 24 * 60 * 60 * 1000;

/** Thrown so runTool records an audit row + returns a clean error result. */
class GuestToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "GuestToolError";
  }
}

export function guestTools(ctx: GuestToolContext): ToolSet {
  return {
    get_my_booking: tool({
      description:
        "Look up the guest's own booking/lease — unit, dates, party size, status.",
      inputSchema: z.object({}),
      execute: () =>
        runTool({
          ctx,
          toolName: "get_my_booking",
          args: {},
          body: async () => {
            const booking = await getBooking(ctx.bookingId);
            if (!booking) {
              throw new GuestToolError("BOOKING_NOT_FOUND", "Booking not found.");
            }
            const unit = await getUnit(booking.unitId);
            return {
              outcome: "Booking details retrieved",
              entityRefs: { bookingId: booking.id, unitId: booking.unitId },
              data: {
                bookingId: booking.id,
                kind: booking.kind,
                status: booking.status,
                checkIn: booking.checkIn.toISOString(),
                checkOut: booking.checkOut.toISOString(),
                partySize: booking.partySize,
                pets: booking.pets,
                unitLabel: unit?.label ?? null,
                houseRules: unit?.houseRules ?? null,
              },
            };
          },
        }),
    }),

    get_space_info: tool({
      description:
        "Get the stay's access info (Wi-Fi, door code, house manual). Locked until 24h before check-in.",
      inputSchema: z.object({}),
      execute: () =>
        runTool({
          ctx,
          toolName: "get_space_info",
          args: {},
          body: async () => {
            const booking = await getBooking(ctx.bookingId);
            if (!booking) {
              throw new GuestToolError("BOOKING_NOT_FOUND", "Booking not found.");
            }
            const unlocksAt = new Date(
              booking.checkIn.getTime() - ACCESS_UNLOCK_LEAD_MS,
            );
            const locked = ctx.now.getTime() < unlocksAt.getTime();
            const unit = await getUnit(booking.unitId);

            if (locked) {
              // Refuse: credentials are omitted server-side, never sent.
              return {
                outcome: "Access info is still locked (unlocks 24h before check-in)",
                entityRefs: { bookingId: booking.id, unitId: booking.unitId },
                data: {
                  locked: true,
                  unlocksAt: unlocksAt.toISOString(),
                  wifiNetwork: null,
                  wifiPassword: null,
                  doorCode: null,
                  houseManual: null,
                },
              };
            }
            return {
              outcome: "Access info unlocked",
              entityRefs: { bookingId: booking.id, unitId: booking.unitId },
              data: {
                locked: false,
                unlocksAt: unlocksAt.toISOString(),
                wifiNetwork: unit?.wifiNetwork ?? null,
                wifiPassword: unit?.wifiPassword ?? null,
                doorCode: unit?.doorCode ?? null,
                houseManual: unit?.houseManual ?? null,
              },
            };
          },
        }),
    }),

    report_a_problem: tool({
      description:
        "Report a problem with the stay (e.g. broken AC) — creates a maintenance work order for the owner.",
      inputSchema: z.object({
        issue: z.string().trim().min(1),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "report_a_problem",
          args,
          body: async () => {
            const booking = await getBooking(ctx.bookingId);
            if (!booking) {
              throw new GuestToolError("BOOKING_NOT_FOUND", "Booking not found.");
            }
            const wo = await createWorkOrder({
              unitId: booking.unitId,
              bookingId: booking.id,
              type: "maintenance",
              scope: args.issue,
              requestedBy: "guest_concierge",
            });
            return {
              outcome: `Problem reported — work order created (${wo.type})`,
              entityRefs: { workOrderId: wo.id, bookingId: booking.id },
              data: { workOrderId: wo.id, status: wo.status },
            };
          },
        }),
    }),

    request_late_checkout: tool({
      description:
        "Request a late checkout for the owner to review (a request flag, not a paid upgrade).",
      inputSchema: z.object({
        requestedTime: z.string().trim().min(1),
        note: z.string().trim().min(1).optional(),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "request_late_checkout",
          args,
          body: async () => {
            const booking = await getBooking(ctx.bookingId);
            if (!booking) {
              throw new GuestToolError("BOOKING_NOT_FOUND", "Booking not found.");
            }
            const text = args.note
              ? `Late-checkout request: ${args.requestedTime}. ${args.note}`
              : `Late-checkout request: ${args.requestedTime}.`;
            // The flag lands in the owner's Messages (guest thread) + audit log.
            const { conversation, message } = await sendDirectMessage({
              subjectType: "guest",
              subjectRef: ctx.bookingId,
              role: "user",
              content: text,
            });
            return {
              outcome: "Late-checkout request sent for owner review",
              entityRefs: {
                bookingId: booking.id,
                conversationId: conversation.id,
                messageId: message.id,
              },
            };
          },
        }),
    }),

    message_host: tool({
      description: "Send a message to the host (property owner).",
      inputSchema: z.object({
        content: z.string().trim().min(1),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "message_host",
          args,
          body: async () => {
            const { conversation, message } = await sendDirectMessage({
              subjectType: "guest",
              subjectRef: ctx.bookingId,
              role: "user",
              content: args.content,
            });
            return {
              outcome: "Message sent to host",
              entityRefs: {
                conversationId: conversation.id,
                messageId: message.id,
              },
            };
          },
        }),
    }),
  };
}

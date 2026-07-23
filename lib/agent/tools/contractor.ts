/**
 * Contractor surface toolset (Track B / D8) — the prescribed-workflow checklist.
 *
 * Actor: `contractor`. Scoped to ONE contact (`ctx.contactId`, resolved
 * upstream from the contact token, D5). Every job tool re-checks per-entity
 * ownership (`getContactWorkOrder`) so a contractor can only ever act on their
 * OWN book of work — a deep-linked id for someone else's job resolves to a
 * NOT_AUTHORIZED error, never an action.
 *
 * `complete_step` and `submit_for_review` call the D3 service unchanged, so the
 * checklist enforces the SAME requirement gate + submit gate as the UI
 * (AC-FN-9): a required photo/note/stock answer missing ⇒ the service throws.
 */
import { tool, type ToolSet } from "ai";
import { z } from "zod";

import { getRoutineSeries, logRoutineVisit } from "@/lib/services/routineService";
import { sendDirectMessage } from "@/lib/services/messageService";
import {
  acceptWorkOrder,
  getWorkOrderChecklist,
  listWorkOrdersByContact,
  recordStepCompletion,
  startWorkOrder,
  submitForReview,
  type WorkOrder,
} from "@/lib/services/workOrderService";
import { getContactWorkOrder } from "@/lib/tokens";

import { runTool, type BaseToolContext } from "./shared";

export interface ContractorToolContext extends BaseToolContext {
  actor: "contractor";
  /** The contact this token unlocks — the scope for every job query. */
  contactId: string;
}

/** Thrown so runTool records an audit row + returns a clean error result. */
class ContractorToolError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ContractorToolError";
  }
}

const stockLevel = z.enum(["stocked", "low", "out"]);

export function contractorTools(ctx: ContractorToolContext): ToolSet {
  /** Per-entity ownership guard: only the token holder's own jobs pass. */
  async function requireOwnedJob(workOrderId: string): Promise<WorkOrder> {
    const wo = await getContactWorkOrder(ctx.contactId, workOrderId);
    if (!wo) {
      throw new ContractorToolError(
        "NOT_AUTHORIZED",
        `Work order ${workOrderId} is not assigned to you.`,
      );
    }
    return wo;
  }

  return {
    list_my_jobs: tool({
      description: "List the contractor's assigned jobs, newest first.",
      inputSchema: z.object({}),
      execute: () =>
        runTool({
          ctx,
          toolName: "list_my_jobs",
          args: {},
          body: async () => {
            const jobs = await listWorkOrdersByContact(ctx.contactId);
            return {
              outcome: `${jobs.length} job${jobs.length === 1 ? "" : "s"}`,
              entityRefs: { contactId: ctx.contactId },
              data: jobs.map((j) => ({
                id: j.id,
                type: j.type,
                status: j.status,
                scope: j.scope,
                scheduledAt: j.scheduledAt?.toISOString() ?? null,
              })),
            };
          },
        }),
    }),

    get_checklist: tool({
      description:
        "Get a job's checklist — prescribed steps, requirements, and recorded completions.",
      inputSchema: z.object({ workOrderId: z.uuid() }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "get_checklist",
          args,
          body: async () => {
            await requireOwnedJob(args.workOrderId);
            const checklist = await getWorkOrderChecklist(args.workOrderId);
            return {
              outcome: `${checklist.steps.length} step${checklist.steps.length === 1 ? "" : "s"}`,
              entityRefs: { workOrderId: args.workOrderId },
              data: {
                status: checklist.workOrder.status,
                steps: checklist.steps.map((s) => ({
                  stepId: s.id,
                  label: s.label,
                  requiresPhoto: s.requiresPhoto,
                  requiresNote: s.requiresNote,
                  stockItems: s.stockItems ?? [],
                })),
                completedStepIds: checklist.completions.map((c) => c.stepId),
              },
            };
          },
        }),
    }),

    accept_job: tool({
      description: "Accept an assigned job, moving it into your active list.",
      inputSchema: z.object({ workOrderId: z.uuid() }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "accept_job",
          args,
          body: async () => {
            await requireOwnedJob(args.workOrderId);
            const wo = await acceptWorkOrder(args.workOrderId);
            return {
              outcome: "Job accepted",
              href: `/contractor/jobs/${wo.id}`,
              entityRefs: { workOrderId: wo.id },
            };
          },
        }),
    }),

    start_job: tool({
      description: "Start an accepted job (moves it to in-progress).",
      inputSchema: z.object({ workOrderId: z.uuid() }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "start_job",
          args,
          body: async () => {
            await requireOwnedJob(args.workOrderId);
            const wo = await startWorkOrder(args.workOrderId);
            return {
              outcome: "Job started",
              href: `/contractor/jobs/${wo.id}`,
              entityRefs: { workOrderId: wo.id },
            };
          },
        }),
    }),

    complete_step: tool({
      description:
        "Mark a checklist step complete with its evidence (photo URLs, note, stock levels). Rejected if the step's requirements are unmet.",
      inputSchema: z.object({
        workOrderId: z.uuid(),
        stepId: z.uuid(),
        note: z.string().trim().min(1).optional(),
        photoUrls: z.array(z.url()).optional(),
        stockLevels: z.record(z.string(), stockLevel).optional(),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "complete_step",
          args,
          body: async () => {
            await requireOwnedJob(args.workOrderId);
            // The D3 service enforces the per-step requirement gate.
            const completion = await recordStepCompletion(args);
            return {
              outcome: "Step marked complete",
              entityRefs: {
                workOrderId: args.workOrderId,
                stepId: args.stepId,
                completionId: completion.id,
              },
            };
          },
        }),
    }),

    submit_for_review: tool({
      description:
        "Submit the job for owner review. Rejected server-side unless every required step is complete.",
      inputSchema: z.object({ workOrderId: z.uuid() }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "submit_for_review",
          args,
          body: async () => {
            await requireOwnedJob(args.workOrderId);
            // The D3 submit gate throws if any required step is incomplete.
            const wo = await submitForReview(args.workOrderId);
            return {
              outcome: "Job submitted for review",
              href: `/contractor/jobs/${wo.id}`,
              entityRefs: { workOrderId: wo.id },
            };
          },
        }),
    }),

    log_visit: tool({
      description:
        "Log a routine-retainer visit (pool/landscaping). Never creates a work order.",
      inputSchema: z.object({
        seriesId: z.uuid(),
        // ISO string (JSON-Schema-representable); logRoutineVisit coerces it.
        visitedAt: z
          .string()
          .describe("ISO 8601 date-time of the visit, e.g. 2026-08-01T14:00:00Z"),
        note: z.string().trim().min(1).optional(),
        photoUrl: z.url().optional(),
      }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "log_visit",
          args,
          body: async () => {
            const series = await getRoutineSeries(args.seriesId);
            if (!series || series.contactId !== ctx.contactId) {
              throw new ContractorToolError(
                "NOT_AUTHORIZED",
                `Routine series ${args.seriesId} is not assigned to you.`,
              );
            }
            const visit = await logRoutineVisit(args);
            return {
              outcome: "Routine visit logged",
              entityRefs: { seriesId: args.seriesId, visitId: visit.id },
            };
          },
        }),
    }),

    message_owner: tool({
      description: "Send a message to the property owner.",
      inputSchema: z.object({ content: z.string().trim().min(1) }),
      execute: (args) =>
        runTool({
          ctx,
          toolName: "message_owner",
          args,
          body: async () => {
            const { conversation, message } = await sendDirectMessage({
              subjectType: "contractor",
              subjectRef: ctx.contactId,
              role: "user",
              content: args.content,
            });
            return {
              outcome: "Message sent to owner",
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

"use client";

/**
 * `ReviseSubmission` — Iteration 2B / D10, carries **AC-UI-7**.
 *
 * The window-aware "Revise submission" affordance in the contractor drill-down
 * chrome (contractor spec §5.5: a submitted job is a read-only mirror). It sits
 * in the drill-down's action slot — where the composer is on the landing but is
 * dropped on a work-order view (D9) — so it reads as this job's one action.
 *
 * WINDOW-AWARE, never present-but-failing (AC-UI-7): the control is enabled ONLY
 * while the order is genuinely editable, and otherwise stays visible but DISABLED
 * WITH THE REASON. The editable/closed decision is the server's
 * (`reviseAffordance` → the frozen `isWorkOrderEditable`); this component only
 * renders the resulting plain state, so the affordance can never diverge from
 * what {@link reopenSubmittedWorkOrder} would actually accept.
 *
 * STUB TRANSPORT (contractor (public) surface is fixture-replayed until M1): the
 * enabled control stages the revise intent through `onRevise` — it NEVER calls
 * `reopenSubmittedWorkOrder` inline. A read-only mirror that mutated on click
 * would be a second control surface (the launcher invariant, AC-FN-1). At M1
 * `onRevise` fires the contractor `reopen_work_order` tool call over live SSE.
 */
import { LockIcon, PencilLineIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

import { useContractorNav } from "./ContractorNavContext";

/** The control label — sans (Button's `font-heading`), per the typography rule. */
const REVISE_LABEL = "Revise submission";

export function ReviseSubmission({
  editable,
  closedReason,
  onRevise,
}: {
  /** Whether the edit window is genuinely open (server-derived). */
  editable: boolean;
  /** When not editable, the reason to show; ignored while editable. */
  closedReason: string | null;
  /** Stage the revise intent (stub until M1); only wired while editable. */
  onRevise?: () => void;
}) {
  return (
    <div
      data-testid="revise-affordance"
      data-editable={editable}
      className="shrink-0 border-t border-divider bg-surface-paper px-4 py-3"
    >
      <Button
        size="lg"
        variant="outline"
        className="w-full"
        data-testid="revise-submission"
        disabled={!editable}
        onClick={editable ? onRevise : undefined}
      >
        <PencilLineIcon data-icon="inline-start" />
        {REVISE_LABEL}
      </Button>
      {editable ? (
        <p className="mt-1.5 text-center font-prose text-xs text-muted-foreground">
          Still open — pull this back and revise it until the job&rsquo;s due time.
        </p>
      ) : (
        <p
          data-testid="revise-closed-reason"
          className="mt-1.5 flex items-center justify-center gap-1 text-center font-prose text-xs text-muted-foreground"
        >
          <LockIcon aria-hidden="true" className="size-3 shrink-0" />
          {closedReason}
        </p>
      )}
    </div>
  );
}

/**
 * Container — reads the ACTIVE work order's server-computed edit window from the
 * contractor nav and renders the affordance for it. Returns nothing for a work
 * order with no review-point window (the job is still being worked), so the bar
 * appears only where a submission actually exists to revise.
 */
export function ContractorReviseBar() {
  const { workOrders, activeWorkOrderId } = useContractorNav();
  const active =
    workOrders.find((wo) => wo.id === activeWorkOrderId) ?? workOrders[0];
  const editWindow = active?.editWindow;
  if (!editWindow?.visible) return null;

  return (
    <ReviseSubmission
      editable={editWindow.editable}
      closedReason={editWindow.closedReason}
      // Documented stub — see file header. The enabled path stages the revise
      // intent for the live transport at M1; it must never mutate inline here.
      onRevise={() => {
        /* M1: fire the contractor `reopen_work_order` tool call over live SSE. */
      }}
    />
  );
}

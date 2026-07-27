"use client";

/**
 * `WorkOrderChecklist` — Track F / D4, carries **AC-UI-4** (contractor spec
 * §5.2–§5.6).
 *
 * The checklist *is* the contract (contractor spec §1): steps group into
 * collapsible areas; every step's checkbox stays disabled until its required
 * photo / note / stock answers exist; the progress bar advances as steps
 * complete; the submit button unlocks only when every step is complete; and a
 * `needs_work` job re-opens editable with the owner's review note pinned.
 *
 * State: seeded from the catalog props and edited locally. Track F ships zero
 * backend, so nothing persists — M1 replaces the local reducer with
 * `complete_step` / `submit_for_review` tool calls, which re-run this exact
 * gate server-side (contractor spec §4, §6). The gate math lives in
 * `./checklist-state` so tests and any agent-side mirror share it verbatim.
 *
 * Read-only mirror: `submitted` / `approved` / `paid` (and the moment after a
 * local submit) render check marks with no inputs (contractor spec §5.5).
 */
import { useId, useState, type ReactNode } from "react";
import {
  CameraIcon,
  CheckIcon,
  ChevronDownIcon,
  PencilLineIcon,
  PackageIcon,
  TriangleAlertIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  STOCK_LEVELS,
  type ContractorJobStatus,
  type StockLevel,
  type WorkOrderChecklistProps,
} from "@/lib/a2ui/catalog";
import { cn } from "@/lib/utils";

import {
  areaProgress,
  checklistProgress,
  initialChecklistState,
  isChecklistComplete,
  missingRequirements,
  stepRequirementsMet,
  type ChecklistState,
  type ChecklistStep,
  type ChecklistStepState,
} from "./checklist-state";
import { formatShortDate, formatWorkOrderNumber } from "@/lib/format";
import { StepPhotoStrip } from "./StepPhotoStrip";
import {
  CONTRACTOR_STATUS_META,
  isReadOnlyStatus,
  NEEDS_WORK_ACTION_LABEL,
} from "./status";

type ChecklistArea = WorkOrderChecklistProps["areas"][number];

/** Contractor-facing stock answers (contractor spec §5.2). */
const STOCK_LEVEL_LABELS: Record<StockLevel, string> = {
  stocked: "Stocked",
  low: "Low",
  out: "Out of stock",
};

/** Banner copy once the checklist is locked (contractor spec §5.4–§5.5). */
const LOCKED_BANNER_COPY: Partial<Record<ContractorJobStatus, string>> = {
  submitted: "Submitted — owner has been notified.",
  approved: "Approved — thanks! Payment is handled outside the app.",
  paid: "Paid — this job is closed.",
};

// ---------------------------------------------------------------------------
// Step row
// ---------------------------------------------------------------------------

type StepRowProps = {
  step: ChecklistStep;
  stepState: ChecklistStepState;
  readOnly: boolean;
  onToggle: (completed: boolean) => void;
  onNoteChange: (note: string) => void;
  onStockChange: (item: string, level: StockLevel) => void;
  onAddPhoto: (url: string) => void;
  onRemovePhoto: (url: string) => void;
};

function maintenanceLine(step: ChecklistStep): string | null {
  if (!step.maintenance) return null;
  const parts = ["Maintenance", step.maintenance.cadence];
  if (step.maintenance.dueBy) {
    parts.push(`due by ${formatShortDate(step.maintenance.dueBy)}`);
  }
  if (step.maintenance.lastDoneAt) {
    parts.push(`last done ${formatShortDate(step.maintenance.lastDoneAt)}`);
  }
  return parts.join(" · ");
}

/** `["a"]`→`"a"`, `["a","b"]`→`"a and b"`, `["a","b","c"]`→`"a, b and c"`. */
function joinClauses(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * Per-step instruction line (D7 / AC-UI-7): imperative guidance under the step
 * label spelling out what THIS step needs before its checkbox unlocks. Derived
 * from the step's own requirement flags rather than a new catalog field
 * (contracts frozen), so it can never drift from the gate that
 * `missingRequirements` enforces. Renders sans-serif — the typography rule
 * files "instructions/steps" under the heading role, which is the base UI face.
 */
function stepInstruction(step: ChecklistStep): string {
  const actions: string[] = [];
  if (step.requiresPhoto) actions.push("add a photo of the finished work");
  if (step.requiresNote) actions.push("leave a note on what you did");
  if (step.stockItems?.length) {
    actions.push("set the stock level for each supply");
  }
  return actions.length === 0
    ? "Check this off once the step is done."
    : `Before you check this off, ${joinClauses(actions)}.`;
}

function RequirementChips({
  step,
  stepState,
}: {
  step: ChecklistStep;
  stepState: ChecklistStepState;
}) {
  const chips = [
    step.requiresPhoto
      ? {
          key: "photo",
          label: "photo",
          icon: CameraIcon,
          met: stepState.photoUrls.length > 0,
        }
      : null,
    step.requiresNote
      ? {
          key: "note",
          label: "note",
          icon: PencilLineIcon,
          met: stepState.note.trim().length > 0,
        }
      : null,
    step.stockItems?.length
      ? {
          key: "stock",
          label: "stock",
          icon: PackageIcon,
          met: step.stockItems.every(
            (item) => stepState.stockLevels[item] !== undefined,
          ),
        }
      : null,
  ].filter((chip) => chip !== null);

  if (chips.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      {chips.map(({ key, label, icon: Icon, met }) => (
        <Badge key={key} variant={met ? "outline" : "attention"}>
          <Icon data-icon="inline-start" />
          {label}
        </Badge>
      ))}
    </div>
  );
}

function StepRow({
  step,
  stepState,
  readOnly,
  onToggle,
  onNoteChange,
  onStockChange,
  onAddPhoto,
  onRemovePhoto,
}: StepRowProps) {
  const rowId = useId();
  const checkboxId = `${rowId}-check`;
  const hintId = `${rowId}-hint`;
  const missing = missingRequirements(step, stepState);
  // The gate (AC-UI-4): an incomplete step whose requirements are unmet cannot
  // be checked. A complete step can always be un-checked.
  const gated = !stepState.completed && missing.length > 0;
  const maintenance = maintenanceLine(step);

  return (
    <li
      data-testid={`step-${step.stepId}`}
      data-step-complete={stepState.completed}
      data-step-gated={gated}
      className="flex items-start gap-3 border-b border-divider py-3 last:border-b-0"
    >
      {readOnly ? (
        <span
          aria-hidden
          className={cn(
            "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full",
            stepState.completed
              ? "bg-primary text-primary-foreground"
              : "border border-input bg-surface-paper",
          )}
        >
          {stepState.completed ? <CheckIcon className="size-3" /> : null}
        </span>
      ) : (
        <input
          id={checkboxId}
          type="checkbox"
          data-testid={`step-checkbox-${step.stepId}`}
          className="mt-0.5 size-5 shrink-0 accent-primary disabled:cursor-not-allowed disabled:opacity-40"
          checked={stepState.completed}
          disabled={gated}
          aria-describedby={missing.length > 0 ? hintId : undefined}
          onChange={(event) => onToggle(event.target.checked)}
        />
      )}

      <div className="min-w-0 flex-1">
        {readOnly ? (
          <p
            className={cn(
              "text-sm font-medium",
              stepState.completed && "text-muted-foreground line-through",
            )}
          >
            {step.label}
          </p>
        ) : (
          <label
            htmlFor={checkboxId}
            className={cn(
              "text-sm font-medium",
              gated && "text-muted-foreground",
            )}
          >
            {step.label}
          </label>
        )}

        {maintenance ? (
          <p className="mt-0.5 text-[11px] text-status-maintenance-strong">
            {maintenance}
          </p>
        ) : null}

        {readOnly ? null : (
          <p
            data-testid={`step-instruction-${step.stepId}`}
            className="mt-0.5 text-xs text-muted-foreground"
          >
            {stepInstruction(step)}
          </p>
        )}

        {readOnly ? null : (
          <RequirementChips step={step} stepState={stepState} />
        )}

        {step.requiresPhoto || step.examplePhotoUrl ? (
          <StepPhotoStrip
            stepLabel={step.label}
            examplePhotoUrl={step.examplePhotoUrl}
            photoUrls={stepState.photoUrls}
            readOnly={readOnly}
            onAdd={onAddPhoto}
            onRemove={onRemovePhoto}
          />
        ) : null}

        {step.requiresNote ? (
          readOnly ? (
            stepState.note ? (
              <p className="mt-2 border-l-2 border-divider pl-2 font-prose text-sm text-muted-foreground">
                {stepState.note}
              </p>
            ) : null
          ) : (
            <input
              type="text"
              data-testid={`step-note-${step.stepId}`}
              aria-label={`Note for ${step.label}`}
              placeholder="Note required…"
              value={stepState.note}
              onChange={(event) => onNoteChange(event.target.value)}
              className="mt-2 w-full rounded-md border border-input bg-surface-paper px-2.5 py-1.5 font-prose text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          )
        ) : null}

        {step.stockItems?.length ? (
          <ul className="mt-2 flex flex-col gap-1.5">
            {step.stockItems.map((item) => {
              const level = stepState.stockLevels[item];
              return (
                <li
                  key={item}
                  className="flex items-center justify-between gap-2"
                >
                  {readOnly ? (
                    <>
                      <span className="text-xs">{item}</span>
                      <span className="text-xs text-muted-foreground">
                        {level ? STOCK_LEVEL_LABELS[level] : "—"}
                      </span>
                    </>
                  ) : (
                    <label className="flex w-full items-center justify-between gap-2">
                      <span className="text-xs">{item}</span>
                      <select
                        data-testid={`step-stock-${step.stepId}-${item}`}
                        value={level ?? ""}
                        onChange={(event) =>
                          onStockChange(item, event.target.value as StockLevel)
                        }
                        className="h-7 rounded-md border border-input bg-surface-paper pl-2 pr-7 font-heading text-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <option value="" disabled>
                          Set level…
                        </option>
                        {STOCK_LEVELS.map((stockLevel) => (
                          <option key={stockLevel} value={stockLevel}>
                            {STOCK_LEVEL_LABELS[stockLevel]}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        ) : null}

        {!readOnly && missing.length > 0 ? (
          <p
            id={hintId}
            data-testid={`step-gate-${step.stepId}`}
            className="mt-1.5 text-xs text-muted-foreground"
          >
            {missing.join(" · ")}
          </p>
        ) : null}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Collapsible area
// ---------------------------------------------------------------------------

type AreaSectionProps = {
  area: ChecklistArea;
  state: ChecklistState;
  renderStep: (step: ChecklistStep) => ReactNode;
};

function AreaSection({ area, state, renderStep }: AreaSectionProps) {
  const panelId = useId();
  const [open, setOpen] = useState(true);
  const progress = areaProgress(area, state);

  return (
    <section
      data-testid={`checklist-area-${area.name}`}
      className="rounded-lg bg-surface-paper px-3 py-1"
    >
      <h3>
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex w-full items-center justify-between gap-2 py-2 text-left"
        >
          <span className="font-heading text-xs font-bold tracking-wide uppercase">
            {area.name}
          </span>
          <span className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {progress.complete} of {progress.total}
            </span>
            <ChevronDownIcon
              aria-hidden
              className={cn(
                "size-4 text-muted-foreground transition-transform",
                !open && "-rotate-90",
              )}
            />
          </span>
        </button>
      </h3>
      <ul id={panelId} hidden={!open} className={cn(!open && "hidden")}>
        {area.steps.map((step) => renderStep(step))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------

export function WorkOrderChecklist({
  workOrderId,
  status,
  reviewNote,
  areas,
}: WorkOrderChecklistProps) {
  const [state, setState] = useState<ChecklistState>(() =>
    initialChecklistState(areas),
  );
  const [locallySubmitted, setLocallySubmitted] = useState(false);

  const readOnly = isReadOnlyStatus(status) || locallySubmitted;
  const progress = checklistProgress(areas, state);
  const complete = isChecklistComplete(areas, state);
  const effectiveStatus: ContractorJobStatus = locallySubmitted
    ? "submitted"
    : status;
  const meta = CONTRACTOR_STATUS_META[effectiveStatus];
  const lockedCopy = LOCKED_BANNER_COPY[effectiveStatus];
  const submitLabel =
    status === "needs_work" ? NEEDS_WORK_ACTION_LABEL : "Submit for review";
  const remaining = progress.total - progress.complete;

  /**
   * All edits funnel through here. The patch is a function of the *current*
   * step state so rapid interactions (add photo → check off) never read a
   * stale render closure.
   */
  function updateStep(
    step: ChecklistStep,
    patch: (current: ChecklistStepState) => Partial<ChecklistStepState>,
  ) {
    setState((previous) => {
      const current = previous[step.stepId];
      const next = { ...current, ...patch(current) };
      // Requirements can be revoked after the fact (photo deleted, note
      // cleared): the step drops back to incomplete rather than staying
      // complete with a broken requirement.
      if (next.completed && !stepRequirementsMet(step, next)) {
        next.completed = false;
      }
      return { ...previous, [step.stepId]: next };
    });
  }

  return (
    <Card
      data-a2ui-component="WorkOrderChecklist"
      data-work-order-id={workOrderId}
    >
      <CardHeader>
        <p className="text-xs text-muted-foreground">
          {formatWorkOrderNumber(workOrderId)}
        </p>
        <CardTitle>Checklist</CardTitle>
        <CardAction>
          <Badge variant={meta.badgeVariant}>{meta.label}</Badge>
        </CardAction>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        {status === "needs_work" && reviewNote ? (
          <div
            role="note"
            data-testid="checklist-review-note"
            className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3"
          >
            <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
            <div>
              <p className="font-heading text-xs font-bold text-destructive">
                Owner flagged this job
              </p>
              <p className="mt-0.5 font-prose text-sm">{reviewNote}</p>
            </div>
          </div>
        ) : null}

        {lockedCopy ? (
          <div
            role="status"
            data-testid="checklist-locked-banner"
            className="flex items-center gap-2 rounded-lg bg-status-success-tint p-3 text-status-success-strong"
          >
            <CheckIcon className="size-4 shrink-0" />
            <p className="font-prose text-sm">{lockedCopy}</p>
          </div>
        ) : null}

        <div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs">
              {progress.complete} of {progress.total} steps complete
            </span>
            <span className="text-xs text-muted-foreground">
              {readOnly ? "Locked" : "✓ All changes saved"}
            </span>
          </div>
          <div
            role="progressbar"
            data-testid="checklist-progress"
            data-percent={progress.percent}
            aria-label="Checklist progress"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.complete}
            className="mt-1.5 h-[5px] w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>

        {areas.map((area) => (
          <AreaSection
            key={area.name}
            area={area}
            state={state}
            renderStep={(step) => (
              <StepRow
                key={step.stepId}
                step={step}
                stepState={state[step.stepId]}
                readOnly={readOnly}
                onToggle={(completed) => updateStep(step, () => ({ completed }))}
                onNoteChange={(note) => updateStep(step, () => ({ note }))}
                onStockChange={(item, level) =>
                  updateStep(step, (current) => ({
                    stockLevels: { ...current.stockLevels, [item]: level },
                  }))
                }
                onAddPhoto={(url) =>
                  updateStep(step, (current) => ({
                    photoUrls: [...current.photoUrls, url],
                  }))
                }
                onRemovePhoto={(url) =>
                  updateStep(step, (current) => ({
                    photoUrls: current.photoUrls.filter(
                      (photoUrl) => photoUrl !== url,
                    ),
                  }))
                }
              />
            )}
          />
        ))}
      </CardContent>

      {readOnly ? null : (
        <CardFooter className="flex-col items-stretch gap-1.5">
          <Button
            size="lg"
            data-testid="checklist-submit"
            disabled={!complete}
            onClick={() => setLocallySubmitted(true)}
          >
            {submitLabel}
          </Button>
          {complete ? null : (
            <p className="text-center text-xs text-muted-foreground">
              {remaining} {remaining === 1 ? "step" : "steps"} left before you
              can submit
            </p>
          )}
        </CardFooter>
      )}
    </Card>
  );
}

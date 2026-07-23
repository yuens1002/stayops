/**
 * Checklist requirement gate + progress math — Track F / D4 (AC-UI-4).
 *
 * Pure functions, no React: the gate is the product (contractor spec §1 tenet
 * 2 — "the checklist is the contract"), so it lives in a module the component,
 * the D8 tests, and any future agent-side mirror can all import. The server
 * re-validates the same rules on `complete_step` / `submit_for_review`
 * (contractor spec §4, §6) — this is the client affordance, not the authority.
 */
import type { StockLevel, WorkOrderChecklistProps } from "@/lib/a2ui/catalog";

type ChecklistArea = WorkOrderChecklistProps["areas"][number];

/** One step exactly as the frozen catalog shapes it. */
export type ChecklistStep = ChecklistArea["steps"][number];

/** Locally edited state for one step (seeded from its catalog props). */
export type ChecklistStepState = {
  completed: boolean;
  note: string;
  /** Server photos plus anything captured this session. */
  photoUrls: string[];
  /** Answers keyed by stock item; missing key = unanswered. */
  stockLevels: Record<string, StockLevel>;
};

/** Whole-checklist state, keyed by `stepId`. */
export type ChecklistState = Record<string, ChecklistStepState>;

/** Every step across every area, in wire order. */
export function checklistSteps(areas: ChecklistArea[]): ChecklistStep[] {
  return areas.flatMap((area) => area.steps);
}

export function initialChecklistState(areas: ChecklistArea[]): ChecklistState {
  const state: ChecklistState = {};
  for (const step of checklistSteps(areas)) {
    state[step.stepId] = {
      completed: step.completed,
      note: step.note ?? "",
      photoUrls: [...step.photoUrls],
      stockLevels: { ...step.stockLevels },
    };
  }
  return state;
}

/**
 * Requirements still unsatisfied for one step, as contractor-facing copy
 * (contractor spec §5.2: photo / note / every stock item answered). Empty
 * array = the step may be checked off.
 */
export function missingRequirements(
  step: ChecklistStep,
  stepState: ChecklistStepState,
): string[] {
  const missing: string[] = [];
  if (step.requiresPhoto && stepState.photoUrls.length === 0) {
    missing.push("Photo required");
  }
  if (step.requiresNote && stepState.note.trim().length === 0) {
    missing.push("Note required");
  }
  const unanswered = (step.stockItems ?? []).filter(
    (item) => stepState.stockLevels[item] === undefined,
  );
  if (unanswered.length > 0) {
    missing.push(
      unanswered.length === 1
        ? `Stock level required: ${unanswered[0]}`
        : `Stock levels required: ${unanswered.join(", ")}`,
    );
  }
  return missing;
}

/** The gate itself: may this step's checkbox be enabled? */
export function stepRequirementsMet(
  step: ChecklistStep,
  stepState: ChecklistStepState,
): boolean {
  return missingRequirements(step, stepState).length === 0;
}

export type ChecklistProgress = {
  complete: number;
  total: number;
  /** 0–100, rounded — drives the §8 progress bar width. */
  percent: number;
};

function progressOver(
  steps: ChecklistStep[],
  state: ChecklistState,
): ChecklistProgress {
  const total = steps.length;
  const complete = steps.filter(
    (step) => state[step.stepId]?.completed ?? false,
  ).length;
  return {
    complete,
    total,
    percent: total === 0 ? 0 : Math.round((complete / total) * 100),
  };
}

/** "n of m steps complete" for the whole checklist. */
export function checklistProgress(
  areas: ChecklistArea[],
  state: ChecklistState,
): ChecklistProgress {
  return progressOver(checklistSteps(areas), state);
}

/** "n of m" for one collapsible area header. */
export function areaProgress(
  area: ChecklistArea,
  state: ChecklistState,
): ChecklistProgress {
  return progressOver(area.steps, state);
}

/** Submit gate (contractor spec §5.4): every step complete. */
export function isChecklistComplete(
  areas: ChecklistArea[],
  state: ChecklistState,
): boolean {
  const { complete, total } = checklistProgress(areas, state);
  return total > 0 && complete === total;
}

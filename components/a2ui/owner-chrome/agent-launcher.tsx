"use client";

/**
 * Agent launcher — Iteration 2B / D7 (AC-FN-1). THE load-bearing mechanism.
 *
 * ONE shared affordance by which a NEEDS-YOU row (or any actionable tile) opens
 * the owner agent sheet with its request PRE-STAGED and its entity in context —
 * and mutates NOTHING inline. The sheet's open state and the currently-staged
 * request live here, lifted above both the page content and the `OwnerChrome`
 * so a tile rendered anywhere under the `(app)` layout can summon the same one
 * agent sheet the FAB opens.
 *
 * The invariant (plan.md's load-bearing rule): `launch` takes a
 * `StagedAgentRequest` — pure data, no callback — so a tile can only ever hand
 * the launcher an *ask*, never a *do*. There is no code path from a tile to a
 * mutating service; the owner sends the staged prompt from the sheet, and the
 * agent (not the tile) is what acts. A tile that mutates would make the
 * "read-only · changes via agent" lock chip a lie; this shape makes that a
 * compile error, not a code-review catch.
 *
 * Opening via the FAB carries no staged request (a fresh conversation);
 * dismissing the sheet clears any staged request so the next open starts clean.
 */
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import type { StagedAgentRequest } from "@/lib/agent/stagedRequest";

export interface AgentLauncherValue {
  /** Whether the agent sheet is open (controlled by the FAB and by launches). */
  sheetOpen: boolean;
  /** Open/close the sheet; closing also clears the staged request. */
  setSheetOpen: (open: boolean) => void;
  /** The request staged by the last launch, or null when opened cold. */
  stagedRequest: StagedAgentRequest | null;
  /** Open the sheet with `descriptor` pre-staged and its entity in context. */
  launch: (descriptor: StagedAgentRequest) => void;
}

/**
 * Inert default so a chrome component (`OwnerChrome`) can mount outside the
 * provider — e.g. a jsdom test that renders just the nav — without crashing.
 * The real app always wraps in `AgentLauncherProvider` (the `(app)` layout), so
 * this default is never the live launcher; a provider-less `launch` simply
 * no-ops. It does NOT weaken the load-bearing invariant, which is structural:
 * `launch` accepts a data descriptor (never a callback) and no tile imports a
 * mutating service — true regardless of whether a provider is present.
 */
const INERT_LAUNCHER: AgentLauncherValue = {
  sheetOpen: false,
  setSheetOpen: () => {},
  stagedRequest: null,
  launch: () => {},
};

const AgentLauncherContext =
  createContext<AgentLauncherValue>(INERT_LAUNCHER);

export function AgentLauncherProvider({ children }: { children: ReactNode }) {
  const [sheetOpen, setSheetOpenState] = useState(false);
  const [stagedRequest, setStagedRequest] =
    useState<StagedAgentRequest | null>(null);

  const setSheetOpen = useCallback((open: boolean) => {
    setSheetOpenState(open);
    // Dismissing the sheet drops the staged ask so a later FAB-open starts cold.
    if (!open) setStagedRequest(null);
  }, []);

  const launch = useCallback((descriptor: StagedAgentRequest) => {
    setStagedRequest(descriptor);
    setSheetOpenState(true);
  }, []);

  const value = useMemo<AgentLauncherValue>(
    () => ({ sheetOpen, setSheetOpen, stagedRequest, launch }),
    [sheetOpen, setSheetOpen, stagedRequest, launch],
  );

  return (
    <AgentLauncherContext.Provider value={value}>
      {children}
    </AgentLauncherContext.Provider>
  );
}

/**
 * Access the launcher. Outside a provider it returns the inert default (the
 * app always supplies a provider via the `(app)` layout).
 */
export function useAgentLauncher(): AgentLauncherValue {
  return useContext(AgentLauncherContext);
}

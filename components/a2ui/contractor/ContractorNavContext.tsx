"use client";

/**
 * `ContractorNavContext` — the contractor's book-of-work navigation state
 * (design pass / D9, AC-UI-9).
 *
 * The work-order drill-down needs one shared piece of state: which work order is
 * active. It is owned at the transport seam (`<AgentSurface />`), which selects
 * that work order's stream to replay, and read by the drill-down breadcrumb
 * (`<JobBreadcrumb />`) to render the sibling list and switch between them. This
 * context is the wire between the two — no component below the seam touches the
 * transport, so the M1 real-SSE swap (AC-FN-3) is untouched: at M1 the same
 * `activeWorkOrderId` drives which stream the SSE client subscribes to.
 */
import { createContext, useContext, type ReactNode } from "react";

import type { WorkOrderNav } from "@/lib/a2ui/session";

export interface ContractorNavValue {
  /** The contractor's whole book of work (contact-scoped, contractor spec §3). */
  workOrders: WorkOrderNav[];
  /** The work order currently shown in the drill-down. */
  activeWorkOrderId: string;
  /** Switch the drill-down to a sibling work order. */
  setActiveWorkOrderId: (id: string) => void;
}

const ContractorNavContext = createContext<ContractorNavValue | null>(null);

export function ContractorNavProvider({
  value,
  children,
}: {
  value: ContractorNavValue;
  children: ReactNode;
}) {
  return (
    <ContractorNavContext.Provider value={value}>
      {children}
    </ContractorNavContext.Provider>
  );
}

export function useContractorNav(): ContractorNavValue {
  const value = useContext(ContractorNavContext);
  if (!value) {
    throw new Error("useContractorNav must be used within a ContractorNavProvider");
  }
  return value;
}

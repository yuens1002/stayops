"use client";

/**
 * `<JobBreadcrumb />` — the contractor drill-down header (design pass / D9,
 * AC-UI-9; contractor spec §2 "home / section ▾ dropdown — no tab bar").
 *
 * Replaces the landing header on a work-order view with `⌂ / Jobs ⌄ / WO #482 ⌄`.
 * The home crumb returns to the landing hub; the Jobs and WO crumbs are
 * dropdowns that switch sibling items — the Jobs crumb between the utility
 * sections (Messages · Calendar · Jobs, which live on the hub), the WO crumb
 * between the contractor's work orders (read from `useContractorNav`, which also
 * drives which stream the seam replays).
 */
import { useState } from "react";

import { ChevronDownIcon, HomeIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { useContractorNav } from "./ContractorNavContext";

/** Utility sections reachable from the hub (contractor spec §2). */
const SECTIONS = ["Messages", "Calendar", "Jobs"] as const;
const CURRENT_SECTION = "Jobs";

interface CrumbItem {
  key: string;
  label: string;
  sublabel?: string;
  current?: boolean;
  onSelect: () => void;
}

function CrumbDropdown({
  label,
  items,
  open,
  onToggle,
  onClose,
}: {
  label: string;
  items: CrumbItem[];
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  return (
    <div className="relative flex items-center gap-1.5">
      <span aria-hidden="true" className="text-muted-foreground">
        /
      </span>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
        className="relative z-20 flex items-center gap-1 rounded font-heading text-xs font-semibold text-foreground"
      >
        {label}
        <ChevronDownIcon aria-hidden="true" className="size-3 text-muted-foreground" />
      </button>
      {open ? (
        <div
          role="menu"
          className="absolute top-8 left-3 z-20 min-w-[10.5rem] rounded-lg border border-card-border bg-surface-card p-1.5 shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              aria-current={item.current ? "true" : undefined}
              onClick={() => {
                item.onSelect();
                onClose();
              }}
              className={cn(
                "flex w-full flex-col rounded-md px-2.5 py-1.5 text-left",
                item.current ? "bg-accent-tint" : "hover:bg-surface-paper",
              )}
            >
              <span
                className={cn(
                  "font-heading text-xs font-semibold",
                  item.current ? "text-accent-strong" : "text-foreground",
                )}
              >
                {item.label}
              </span>
              {item.sublabel ? (
                <span className="font-prose text-[0.7rem] text-muted-foreground">
                  {item.sublabel}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function JobBreadcrumb({ onHome }: { onHome: () => void }) {
  const { workOrders, activeWorkOrderId, setActiveWorkOrderId } =
    useContractorNav();
  const active =
    workOrders.find((wo) => wo.id === activeWorkOrderId) ?? workOrders[0];
  const [openKey, setOpenKey] = useState<"section" | "wo" | null>(null);

  const toggle = (key: "section" | "wo") =>
    setOpenKey((prev) => (prev === key ? null : key));
  const close = () => setOpenKey(null);

  const sectionItems: CrumbItem[] = SECTIONS.map((label) => ({
    key: label,
    label,
    current: label === CURRENT_SECTION,
    // Messages/Calendar live on the hub; selecting one returns there (2B fills
    // in their own surfaces). Jobs is the current section.
    onSelect: () => {
      if (label !== CURRENT_SECTION) onHome();
    },
  }));

  const workOrderItems: CrumbItem[] = workOrders.map((wo) => ({
    key: wo.id,
    label: wo.ref,
    sublabel: wo.title,
    current: wo.id === active?.id,
    onSelect: () => setActiveWorkOrderId(wo.id),
  }));

  return (
    <header className="relative flex shrink-0 items-center gap-1.5 border-b border-divider bg-surface-paper px-4 py-3">
      {openKey ? (
        // Click-away backdrop; sits beneath the crumb buttons/menus (z-20).
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          onClick={close}
          className="fixed inset-0 z-10 cursor-default"
        />
      ) : null}

      <button
        type="button"
        onClick={onHome}
        aria-label="Home"
        className="relative z-20 flex items-center rounded p-0.5 text-muted-foreground hover:text-foreground"
      >
        <HomeIcon aria-hidden="true" className="size-4" />
      </button>

      <CrumbDropdown
        label={CURRENT_SECTION}
        items={sectionItems}
        open={openKey === "section"}
        onToggle={() => toggle("section")}
        onClose={close}
      />

      {active ? (
        <CrumbDropdown
          label={active.ref}
          items={workOrderItems}
          open={openKey === "wo"}
          onToggle={() => toggle("wo")}
          onClose={close}
        />
      ) : null}
    </header>
  );
}

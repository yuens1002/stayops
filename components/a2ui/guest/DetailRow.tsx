/**
 * Guest-card metadata row — Track F / D3.
 *
 * Owner spec §8 row anatomy: label left, value right, `--divider` rule between
 * rows and never after the last one. Key/value pairs render sans-serif (the base
 * UI face) per the typography rule — mono numerals are retired (PLAN.md); prose
 * values (address, email) pass their own `font-prose` wrapper.
 */
import type { ReactNode } from "react";

export function DetailList({ children }: { children: ReactNode }) {
  return <dl>{children}</dl>;
}

export function DetailRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-divider py-2 last:border-b-0">
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="text-right text-xs">{children}</dd>
    </div>
  );
}

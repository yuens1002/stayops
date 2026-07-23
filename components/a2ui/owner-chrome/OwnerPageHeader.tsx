/**
 * `OwnerPageHeader` — Track F / D6.
 *
 * Shared header for the four owner pages: page title (Montserrat, §8), an
 * optional subtitle, and the `LockChip` that marks the page read-only (owner
 * spec §2). One header, four pages — the lock chip and title treatment never
 * diverge between Properties / Calendar / Jobs / Messages.
 *
 * Server component.
 */
import type { ReactNode } from "react";

import { LockChip } from "./LockChip";

export function OwnerPageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  /** Page-specific header affordance (e.g. Messages "New message"). */
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
          {title}
        </h1>
        {actions}
      </div>
      {subtitle ? (
        <p className="font-serif text-sm text-muted-foreground">{subtitle}</p>
      ) : null}
      <LockChip />
    </header>
  );
}

/**
 * `ThreadHeader` — the owner thread view's header (Iteration 3 / D5; owner spec:
 * "Header with participant, stay date range and unit"). The counterparty leads;
 * a meta line carries the role, the stay's date range, and the unit, each shown
 * only when it resolves (a contractor thread has no stay; a public inquiry has
 * neither stay nor unit).
 *
 * Presentational server component. The name is UI chrome (sans base face); no
 * per-node font class.
 */
export interface ThreadHeaderContext {
  /** Counterparty display name — guest name, contact name, or the raw ref. */
  participantName: string;
  /** Role label: "Guest", "Contractor", …. */
  roleLabel: string;
  /** Stay date range ("Aug 14 – 18, 2026"), or null for a non-stay thread. */
  stayRange: string | null;
  /** Unit label ("Main Cabin"), or null when the thread has no unit context. */
  unitLabel: string | null;
  /** Property name, shown alongside the unit when it resolves. */
  propertyName: string | null;
}

export function ThreadHeader({
  participantName,
  roleLabel,
  stayRange,
  unitLabel,
  propertyName,
}: ThreadHeaderContext) {
  const unitLine = [unitLabel, propertyName].filter(Boolean).join(" · ");
  const meta = [roleLabel, stayRange, unitLine || null].filter(Boolean);

  return (
    <header className="flex flex-col gap-1 border-b border-divider pb-4">
      <h1 className="font-heading text-xl font-bold tracking-tight text-foreground">
        {participantName}
      </h1>
      {meta.length > 0 ? (
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-muted-foreground">
          {meta.map((part, i) => (
            <span key={part} className="flex items-center gap-1.5">
              {i > 0 ? <span aria-hidden="true">·</span> : null}
              {part}
            </span>
          ))}
        </p>
      ) : null}
    </header>
  );
}

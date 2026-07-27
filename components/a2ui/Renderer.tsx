/**
 * A2UI renderer — Track F / D2 (AC-FN-2, AC-UI-2).
 *
 * `<Renderer />` takes one untrusted wire component instance (`{ id, type,
 * props }` per `surfaceComponentSchema`), validates it with the frozen
 * catalog's `safeParseComponent()`, and dispatches to the registered
 * implementation (`components/a2ui/registry.ts`).
 *
 * Failure modes (never a crash/throw):
 * - unknown type or invalid props → `<UnknownComponentFallback />`
 *   (`data-a2ui="fallback"`);
 * - valid but not yet registered (D3–D5 pending) →
 *   `<NotYetImplementedPlaceholder />` (`data-a2ui="placeholder"`),
 *   structurally distinct from the fallback.
 *
 * Shared component (no "use client"): renders server-side in pages and
 * client-side once D7's `<AgentSurface />` consumes streamed envelopes.
 */
import type { ComponentType, ReactNode } from "react";
import { z } from "zod";

import {
  safeParseComponent,
  UnknownCatalogComponentError,
  type CatalogComponent,
} from "@/lib/a2ui/catalog";
import type { SurfaceEnvelope } from "@/lib/a2ui/protocol";

import { getA2uiImplementation } from "./registry";

/** Best-effort `type` extraction from an instance that failed validation. */
function attemptedType(input: unknown): string | undefined {
  if (input !== null && typeof input === "object" && "type" in input) {
    const candidate = (input as { type: unknown }).type;
    if (typeof candidate === "string") return candidate;
  }
  return undefined;
}

function describeParseError(
  error: z.ZodError | UnknownCatalogComponentError,
): string {
  return error instanceof UnknownCatalogComponentError
    ? error.message
    : z.prettifyError(error);
}

/**
 * Safe fallback card for an instance the catalog rejects (unknown type or
 * invalid props). Deliberately terse: the wire payload is untrusted, so only
 * the attempted type name and the validation error are surfaced.
 */
function UnknownComponentFallback({
  input,
  error,
}: {
  input: unknown;
  error: z.ZodError | UnknownCatalogComponentError;
}) {
  const type = attemptedType(input);
  return (
    <div
      data-a2ui="fallback"
      role="note"
      className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
    >
      <p className="font-medium text-destructive">
        This part of the conversation could not be displayed.
      </p>
      {type ? (
        <p className="mt-1 font-system text-xs text-muted-foreground">{type}</p>
      ) : null}
      <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-2 font-system text-xs text-muted-foreground">
        {describeParseError(error)}
      </pre>
    </div>
  );
}

/**
 * Placeholder for a catalog-valid component whose implementation has not been
 * registered yet (waves D3–D5). Dashed chrome + PLACEHOLDER eyebrow keep it
 * visually and structurally distinct from the fallback card above.
 */
function NotYetImplementedPlaceholder({
  component,
}: {
  component: CatalogComponent;
}) {
  return (
    <div
      data-a2ui="placeholder"
      data-a2ui-type={component.type}
      className="rounded-lg border-2 border-dashed border-border bg-card p-4 text-card-foreground"
    >
      <p className="text-[10px] font-semibold tracking-widest text-muted-foreground uppercase">
        Placeholder — not yet implemented
      </p>
      <p className="mt-1 font-system text-sm font-medium">{component.type}</p>
      <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-muted p-2 font-system text-xs text-muted-foreground">
        {JSON.stringify(component.props, null, 2)}
      </pre>
    </div>
  );
}

function renderRegistered(component: CatalogComponent): ReactNode | null {
  const implementation = getA2uiImplementation(component.type);
  if (!implementation) return null;
  // `CatalogComponent` is a correlated union — `props` always matches `type`'s
  // implementation (both come from the same catalog entry via
  // `parseComponent()`), but TypeScript cannot track the correlation through
  // the registry lookup, hence the single widening cast.
  const Implementation = implementation as ComponentType<
    CatalogComponent["props"]
  >;
  return <Implementation {...component.props} />;
}

/** Render one untrusted wire component instance. Never throws (AC-FN-2). */
export function Renderer({ component }: { component: unknown }) {
  const result = safeParseComponent(component);
  if (!result.success) {
    return <UnknownComponentFallback input={component} error={result.error} />;
  }
  return (
    renderRegistered(result.component) ?? (
      <NotYetImplementedPlaceholder component={result.component} />
    )
  );
}

/** Render every component of a validated `surface` envelope, in wire order. */
export function SurfaceRenderer({ envelope }: { envelope: SurfaceEnvelope }) {
  return (
    <div
      data-a2ui="surface"
      data-a2ui-surface-id={envelope.surfaceId}
      className="flex flex-col gap-4"
    >
      {envelope.components.map((component) => (
        <Renderer key={component.id} component={component} />
      ))}
    </div>
  );
}

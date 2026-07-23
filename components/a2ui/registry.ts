/**
 * A2UI dispatch registry — Track F / D2.
 *
 * Maps each frozen catalog component name (`lib/a2ui/catalog.ts`) to its React
 * implementation. Implementations land in waves D3–D5: each wave imports its
 * components here and calls `registerA2uiComponent()` at module scope, e.g.
 *
 *   import { HouseRulesCard } from "./guest/HouseRulesCard";
 *   registerA2uiComponent("HouseRulesCard", HouseRulesCard);
 *
 * Until a type is registered, `<Renderer />` shows its not-yet-implemented
 * placeholder (structurally distinct from the unknown-type fallback card).
 */
import type { ComponentType } from "react";
import type { z } from "zod";

import type {
  CatalogComponentName,
  catalogPropSchemas,
} from "@/lib/a2ui/catalog";

/** Validated props for one catalog component, straight from its Zod schema. */
export type CatalogComponentProps<N extends CatalogComponentName> = z.infer<
  (typeof catalogPropSchemas)[N]
>;

/** A catalog component's implementation takes exactly its catalog props. */
export type A2uiComponentImplementation<N extends CatalogComponentName> =
  ComponentType<CatalogComponentProps<N>>;

const registry: {
  [N in CatalogComponentName]?: A2uiComponentImplementation<N>;
} = {};

export function registerA2uiComponent<N extends CatalogComponentName>(
  name: N,
  implementation: A2uiComponentImplementation<N>,
): void {
  // TS cannot prove the generic write into the mapped type (the class-component
  // half of ComponentType is contravariant in props); the pair is correlated by
  // construction, so narrow the write site.
  (registry as Record<N, A2uiComponentImplementation<N>>)[name] = implementation;
}

export function getA2uiImplementation<N extends CatalogComponentName>(
  name: N,
): A2uiComponentImplementation<N> | undefined {
  return registry[name];
}

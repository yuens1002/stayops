"use client";

/**
 * `PublicViewContext` — lets a nested `<Composer />` nav chip switch the
 * tokenized public surface's top-level view (Iteration 3 / D9).
 *
 * `<PublicSurface />` owns the landing / chat / messages view state; the Messages
 * nav chip that opens the single-thread view lives deep inside the composer, so
 * this context is how the chip reaches that state without prop-drilling through
 * the landing + stream shells. The value is nullable: a composer rendered outside
 * a `<PublicSurface />` simply gets no navigation and leaves the chip disabled.
 */
import { createContext, useContext } from "react";

export interface PublicViewApi {
  /** Switch the surface to the guest/contractor single-thread view. */
  openMessages: () => void;
}

const PublicViewContext = createContext<PublicViewApi | null>(null);

export const PublicViewProvider = PublicViewContext.Provider;

/** The surface's view navigation, or null outside a `<PublicSurface />`. */
export function usePublicView(): PublicViewApi | null {
  return useContext(PublicViewContext);
}

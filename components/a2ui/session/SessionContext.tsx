"use client";

/**
 * Session context — Track F / D7.
 *
 * Carries the resolved `Session` (guest or contractor) for the current
 * tokenized surface. Consumers read it via `useSession()`; they never receive
 * the raw token any other way, so the swap from the fixture stub to the real
 * token resolver (M1) is invisible to the UI.
 */
import { createContext, useContext, type ReactNode } from "react";

import type { Session } from "@/lib/a2ui/session";

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({
  session,
  children,
}: {
  session: Session;
  children: ReactNode;
}) {
  return (
    <SessionContext.Provider value={session}>
      {children}
    </SessionContext.Provider>
  );
}

/** The active surface session. Throws outside a `<SessionProvider>`. */
export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) {
    throw new Error("useSession must be used within a <SessionProvider>");
  }
  return session;
}

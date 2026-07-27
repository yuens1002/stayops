"use client";

/**
 * `<GuestLanding />` — the default view of the guest concierge surface
 * (`/g/[token]`, Iteration 2A D8; guest spec §2 arrival state).
 *
 * Hero photo → "staying, made conversational" eyebrow → dotted sans title →
 * accent rule → serif subtitle → tokenized-link fine print → a single
 * "My reservation" CTA that is the explicit transition into the chat stream.
 * Composer + footer come from `<LandingShell />`.
 */
import { useSession } from "../session/SessionContext";

import { LandingHeader } from "./LandingHeader";
import { LandingShell } from "./LandingShell";

export function GuestLanding({ onEnterChat }: { onEnterChat: () => void }) {
  const session = useSession();
  if (session.kind !== "guest") return null;

  return (
    <LandingShell onEnterChat={onEnterChat}>
      {/* Hero photo — placeholder region until real imagery lands. */}
      <div className="relative -mx-4 -mt-5 mb-4 min-h-[160px] flex-none bg-muted">
        <span className="absolute bottom-2 left-4 font-heading text-[0.65rem] text-muted-foreground">
          hero photo · ridge at golden hour
        </span>
      </div>

      <div className="mb-3 text-right">
        <span className="inline-block rounded-[10px_10px_3px_10px] bg-accent px-2.5 py-1 font-heading text-[0.65rem] font-semibold tracking-wider text-accent-foreground uppercase">
          Staying, made conversational
        </span>
      </div>

      <LandingHeader
        title={`Hi ${session.guestName}`}
        subtitle={`${session.propertyName} — your concierge is live for the whole stay.`}
      />

      <p className="mx-auto mt-3 max-w-[26rem] text-center font-heading text-[0.7rem] text-muted-foreground">
        Tokenized guest link — no account, no password. Expires after checkout.
      </p>

      <div className="mt-5 flex justify-center">
        <button
          type="button"
          onClick={onEnterChat}
          className="rounded-full bg-accent px-5 py-2.5 font-heading text-sm font-semibold text-accent-foreground shadow-sm"
        >
          My reservation
        </button>
      </div>
    </LandingShell>
  );
}

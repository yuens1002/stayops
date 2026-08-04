"use client";

/**
 * `ThreadSummaryCard` — the AI thread summary at the top of the owner thread
 * view (Iteration 3 / D5 lays the presentational base; D6 enriches it).
 *
 * The summary is an INDEX INTO the thread, never a replacement for it: it opens
 * expanded with the full thread visible underneath (owner spec: "the record is
 * never hidden"), and every claim taps through to the source message it cites.
 * A claim whose cited message has been tombstoned degrades to a "message
 * removed" note rather than a dangling jump (AC-FN-8, resolved server-side).
 *
 * D5 laid the base: render the claims expanded-by-default, collapsible, and
 * scroll a claim's cited source message into view on tap. D6 (this pass) adds
 * (a) the brief source-message highlight after the scroll (AC-UI-2) so the eye
 * lands on the cited message, and (b) the staged action affordances below the
 * claims — buttons that open the agent sheet with an agent-drafted ask
 * pre-loaded via the shared launcher, never an inline mutation (AC-FN-1). The
 * card imports the launcher hook and the pure `threadStagedActions` mapper only;
 * it has no path to a mutating service.
 */
import { useState } from "react";
import {
  ChevronDownIcon,
  SparklesIcon,
  WandSparklesIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  threadStagedActions,
  type ThreadSummaryContext,
} from "@/lib/agent/stagedRequest";
import { useAgentLauncher } from "@/components/a2ui/owner-chrome/agent-launcher";

/** A claim's citation as resolved server-side: a live source, or a tombstone. */
export interface SummaryCitationView {
  messageId: string;
  status: "resolved" | "removed";
}

/** One summary claim for the card — text plus its resolved citations. */
export interface SummaryClaimView {
  text: string;
  citations: SummaryCitationView[];
}

/** How long a jumped-to message stays highlighted before the wash clears. */
const HIGHLIGHT_DURATION_MS = 1600;

/**
 * The message currently wearing the highlight, and the timer that clears it.
 * Module-scoped so a fresh tap cancels a still-fading previous highlight (rapid
 * taps never leave two messages lit or clear the new one early). Client-only —
 * this file is `"use client"`.
 */
let activeHighlight: { el: Element; timer: number } | null = null;

/** Toggle the transient highlight on a message anchor (styled by `MessageBubble`
 * via `data-[highlighted]`), clearing itself — and any prior highlight — so the
 * eye lands on the cited source after the scroll. */
function highlightMessage(el: Element): void {
  if (activeHighlight) {
    window.clearTimeout(activeHighlight.timer);
    activeHighlight.el.removeAttribute("data-highlighted");
  }
  el.setAttribute("data-highlighted", "true");
  const timer = window.setTimeout(() => {
    el.removeAttribute("data-highlighted");
    activeHighlight = null;
  }, HIGHLIGHT_DURATION_MS);
  activeHighlight = { el, timer };
}

/** Scroll a cited message into view, then briefly highlight it (D6, AC-UI-2). */
function jumpToMessage(messageId: string): void {
  const el = document.getElementById(`msg-${messageId}`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  highlightMessage(el);
}

function ClaimRow({ claim }: { claim: SummaryClaimView }) {
  const firstResolved = claim.citations.find((c) => c.status === "resolved");
  const allRemoved =
    claim.citations.length > 0 && firstResolved === undefined;

  return (
    <li className="border-b border-divider py-2 first:pt-0 last:border-b-0 last:pb-0">
      {firstResolved ? (
        <button
          type="button"
          onClick={() => jumpToMessage(firstResolved.messageId)}
          className="group/claim flex w-full items-start gap-2 text-left"
        >
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-accent-strong" />
          <span className="font-prose text-sm leading-relaxed text-foreground group-hover/claim:underline">
            {claim.text}
          </span>
        </button>
      ) : (
        <div className="flex items-start gap-2">
          <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
          <span className="font-prose text-sm leading-relaxed text-foreground">
            {claim.text}
            {allRemoved ? (
              <span className="ml-1.5 text-xs text-muted-foreground italic">
                (source message removed)
              </span>
            ) : null}
          </span>
        </div>
      )}
    </li>
  );
}

/**
 * Staged action affordances (D6). Rendered below the claims; each opens the
 * agent sheet with an agent-drafted ask PRE-LOADED via the shared launcher —
 * never an inline mutation. The card imports the launcher hook and the pure
 * `threadStagedActions` mapper only; it has no path to a mutating service,
 * which is the load-bearing invariant the whole surface depends on (AC-FN-1).
 */
function SummaryActionRow({ context }: { context: ThreadSummaryContext }) {
  const { launch } = useAgentLauncher();
  const actions = threadStagedActions(context);

  return (
    <div
      data-thread-summary-actions
      className="mt-3 flex flex-wrap gap-2 border-t border-divider pt-3"
    >
      {actions.map((staged) => (
        <Button
          key={staged.label}
          type="button"
          variant="outline"
          size="sm"
          data-staged-action={staged.request.kind}
          onClick={() => launch(staged)}
        >
          <WandSparklesIcon aria-hidden="true" />
          {staged.label}
        </Button>
      ))}
    </div>
  );
}

export function ThreadSummaryCard({
  claims,
  actionContext,
}: {
  claims: SummaryClaimView[];
  /** Thread context for the staged action row (owner-only). Omitted → no row,
   * so the card still renders standalone (e.g. in isolation tests). */
  actionContext?: ThreadSummaryContext;
}) {
  const [expanded, setExpanded] = useState(true);

  return (
    <Card
      data-thread-summary
      className="gap-0 bg-surface-paper py-0 ring-accent-strong/15"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex items-center justify-between gap-2 px-4 py-3"
      >
        <span className="flex items-center gap-2">
          <SparklesIcon className="size-4 text-accent-strong" aria-hidden="true" />
          <span className="font-heading text-sm font-semibold text-foreground">
            Thread summary
          </span>
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className={cn(
            "size-4 text-muted-foreground transition-transform",
            expanded && "rotate-180",
          )}
        />
      </button>

      {expanded ? (
        <div className="px-4 pb-4">
          {claims.length > 0 ? (
            <ul>
              {claims.map((claim, i) => (
                <ClaimRow key={i} claim={claim} />
              ))}
            </ul>
          ) : (
            <p className="font-prose text-sm text-muted-foreground italic">
              Nothing to summarize yet.
            </p>
          )}
          {actionContext ? <SummaryActionRow context={actionContext} /> : null}
        </div>
      ) : null}
    </Card>
  );
}

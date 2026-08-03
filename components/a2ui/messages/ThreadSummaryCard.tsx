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
 * D5 SCOPE (this file): render the claims expanded-by-default, collapsible, and
 * scroll a claim's cited source message into view on tap. D6 EXTENDS this file
 * with (a) the brief source-message highlight pulse (AC-UI-2) and (b) the staged
 * action affordances that open the agent sheet with the request pre-loaded via
 * the launcher — never an inline mutation. The action row is intentionally left
 * as a marked extension point below; D5 wires no mutation.
 */
import { useState } from "react";
import { ChevronDownIcon, SparklesIcon } from "lucide-react";

import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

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

/** Scroll a cited message into view. The highlight pulse is added by D6. */
function jumpToMessage(messageId: string): void {
  const el = document.getElementById(`msg-${messageId}`);
  el?.scrollIntoView({ behavior: "smooth", block: "center" });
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

export function ThreadSummaryCard({ claims }: { claims: SummaryClaimView[] }) {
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
          {/* D6 extension point: staged action affordances (launcher pattern) —
              buttons that open the agent sheet with a request pre-loaded, never
              an inline mutation. Intentionally not rendered in D5. */}
        </div>
      ) : null}
    </Card>
  );
}

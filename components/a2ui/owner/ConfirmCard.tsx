/**
 * `ConfirmCard` — Track F / D5, carries AC-UI-5.
 *
 * Confirm-before-commit gate for money/destructive tool calls (owner spec §1.4,
 * §4 risk table, §5.3 "Approve & pay"). Four lifecycle states from the frozen
 * catalog's `CONFIRM_CARD_STATES`:
 *
 * - `pending`   — confirm + cancel actions are live;
 * - `confirmed` — resolved, actions replaced by the outcome line;
 * - `cancelled` — resolved, nothing ran;
 * - `expired`   — the card outlived its session (owner spec §3.2): actions
 *   still render (so the owner sees what expired) but are INERT — `disabled`
 *   buttons inside an `inert` footer — plus the "re-ask to renew" hint.
 *
 * Server component: the catalog exposes no callback props, so the confirm and
 * cancel taps are wired by D7's transport, not from inside the card.
 */
import { CircleCheckIcon, CircleXIcon, TimerOffIcon } from "lucide-react";
import type { ComponentProps } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type { ConfirmCardProps, ConfirmCardState } from "@/lib/a2ui/catalog";

import { formatMoney } from "@/lib/format";

type StatePresentation = {
  /** Status pill copy + §8 variant. */
  badgeLabel: string;
  badgeVariant: ComponentProps<typeof Badge>["variant"];
  /** Whether confirm/cancel render at all (resolved states show an outcome). */
  showActions: boolean;
  /** Expired keeps the actions visible but non-interactive (owner spec §3.2). */
  actionsInert: boolean;
  /** Outcome line for resolved states. */
  resolution?: { Icon: typeof CircleCheckIcon; text: string };
  /** Expired-only hint. */
  hint?: string;
};

const CONFIRM_STATE_PRESENTATION = {
  pending: {
    badgeLabel: "Needs you",
    badgeVariant: "attention",
    showActions: true,
    actionsInert: false,
  },
  confirmed: {
    badgeLabel: "Confirmed",
    badgeVariant: "success",
    showActions: false,
    actionsInert: false,
    resolution: { Icon: CircleCheckIcon, text: "Confirmed — the agent ran it." },
  },
  cancelled: {
    badgeLabel: "Cancelled",
    badgeVariant: "outline",
    showActions: false,
    actionsInert: false,
    resolution: { Icon: CircleXIcon, text: "Cancelled — nothing ran." },
  },
  expired: {
    badgeLabel: "Expired",
    badgeVariant: "outline",
    showActions: true,
    actionsInert: true,
    hint: "This confirmation expired with its session. Re-ask the agent to renew it.",
  },
} as const satisfies Record<ConfirmCardState, StatePresentation>;

export function ConfirmCard({
  toolName,
  summary,
  confirmLabel,
  cancelLabel,
  amountCents,
  state,
}: ConfirmCardProps) {
  const presentation: StatePresentation = CONFIRM_STATE_PRESENTATION[state];
  const { actionsInert, resolution } = presentation;
  const isResolved = state === "confirmed" || state === "cancelled";

  return (
    <Card
      data-a2ui-component="ConfirmCard"
      data-state={state}
      data-inert={actionsInert ? "true" : undefined}
      className={actionsInert ? "opacity-70" : undefined}
    >
      <CardHeader>
        <CardTitle className="font-system text-sm font-medium text-muted-foreground">
          {toolName}
        </CardTitle>
        <CardAction>
          <Badge variant={presentation.badgeVariant}>
            {actionsInert ? (
              <TimerOffIcon data-icon="inline-start" aria-hidden="true" />
            ) : null}
            {presentation.badgeLabel}
          </Badge>
        </CardAction>
        <CardDescription
          className={
            isResolved
              ? "font-prose text-sm text-muted-foreground"
              : "font-prose text-sm text-card-foreground"
          }
        >
          {summary}
        </CardDescription>
      </CardHeader>

      {amountCents === undefined ? null : (
        <CardContent>
          <p className="text-2xl font-bold tracking-tight">
            {formatMoney(amountCents)}
          </p>
        </CardContent>
      )}

      {presentation.hint ? (
        <CardContent>
          <p className="rounded-lg bg-surface-paper px-3 py-2 font-prose text-sm text-muted-foreground">
            {presentation.hint}
          </p>
        </CardContent>
      ) : null}

      {presentation.showActions ? (
        // `inert` (React 19) removes the whole footer from the a11y/interaction
        // tree; `disabled` on each button is the assertable jsdom signal.
        <CardFooter className="gap-2" inert={actionsInert}>
          <Button
            className="flex-1"
            disabled={actionsInert}
            data-confirm-action="confirm"
          >
            {confirmLabel}
          </Button>
          <Button
            variant="secondary"
            disabled={actionsInert}
            data-confirm-action="cancel"
          >
            {cancelLabel ?? "Cancel"}
          </Button>
        </CardFooter>
      ) : resolution ? (
        <CardFooter className="gap-2 text-sm text-muted-foreground">
          <resolution.Icon className="size-4 shrink-0" aria-hidden="true" />
          <span>{resolution.text}</span>
        </CardFooter>
      ) : null}
    </Card>
  );
}

/**
 * `ToolReceipt` — Track F / D5.
 *
 * Owner spec §4 receipt anatomy: bolt icon · monospace tool name · one-line
 * outcome (`WO #483 created`) · `View` deep-link to the affected entity. A
 * chat-stream view into the `tool_invocations` audit log (§3.3) — never a
 * mutation surface, so it renders as a server component with no handlers.
 *
 * Props come verbatim from `toolReceiptProps` in the frozen catalog.
 */
import Link from "next/link";
import { ArrowUpRightIcon, CircleAlertIcon, ZapIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ToolReceiptProps } from "@/lib/a2ui/catalog";
import { cn } from "@/lib/utils";

import { formatTimestamp } from "@/lib/format";

/** Icon + chip treatment per `RECEIPT_STATUSES` (protocol.ts). */
const RECEIPT_STATUS_PRESENTATION = {
  done: {
    Icon: ZapIcon,
    chipClassName: "bg-accent-tint text-accent-strong",
    srLabel: "Tool call succeeded",
  },
  error: {
    Icon: CircleAlertIcon,
    chipClassName: "bg-destructive/10 text-destructive",
    srLabel: "Tool call failed",
  },
} as const;

export function ToolReceipt({
  toolInvocationId,
  toolName,
  status,
  outcome,
  href,
  timestamp,
}: ToolReceiptProps) {
  const { Icon, chipClassName, srLabel } = RECEIPT_STATUS_PRESENTATION[status];

  return (
    <Card
      size="sm"
      data-a2ui-component="ToolReceipt"
      data-status={status}
      data-tool-invocation-id={toolInvocationId}
      className="bg-surface-paper"
    >
      <CardContent className="flex items-start gap-3">
        <span
          className={cn(
            "mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full",
            chipClassName,
          )}
        >
          <Icon className="size-3.5" aria-hidden="true" />
          <span className="sr-only">{srLabel}</span>
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-xs text-muted-foreground">
            {toolName}
          </p>
          <p
            className={cn(
              "mt-0.5 text-sm font-medium",
              status === "error" && "text-destructive",
            )}
          >
            {outcome}
          </p>
          {timestamp ? (
            <p className="mt-1 font-mono text-[11px] text-muted-foreground">
              {formatTimestamp(timestamp)}
            </p>
          ) : null}
        </div>

        {href ? (
          <Button asChild variant="link" size="sm" className="-mr-1 shrink-0">
            <Link href={href}>
              View
              <ArrowUpRightIcon data-icon="inline-end" aria-hidden="true" />
            </Link>
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

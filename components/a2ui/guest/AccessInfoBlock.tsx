/**
 * Access-info block (Wi-Fi + door code) — Track F / D3, AC-UI-3.
 *
 * Guest spec §3: Wi-Fi and door code are **locked until 24 hours before
 * check-in**. The invariant this component exists to hold:
 *
 *   while `locked`, the credentials are NOT IN THE DOM AT ALL — not hidden,
 *   not blurred, not `aria-hidden`. The locked branch renders the padlock
 *   chip and the unlock date and nothing else. (The server already omits the
 *   values per the catalog, but the component never trusts that: it branches
 *   on `locked`, so a payload that leaks credentials still renders nothing.)
 *
 * `data-access="locked" | "unlocked"` is the assertion hook for D8/AC-UI-3.
 */
import { KeyRoundIcon, LockIcon, LockOpenIcon, WifiIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import type { CatalogComponentProps } from "@/components/a2ui/registry";

import { formatShortDate } from "@/lib/format";

type AccessInfo = CatalogComponentProps<"ReservationDetailCard">["accessInfo"];

function AccessCredential({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-divider py-2 last:border-b-0">
      <dt className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        <span className="text-muted-foreground [&_svg]:size-3.5">{icon}</span>
        {label}
      </dt>
      {/* Wi-Fi password / door code are credentials transcribed character-for-
          character — genuine code strings, the one case where mono survives the
          numeral retirement (PLAN.md "Typography rule"). */}
      <dd className="text-right font-system text-sm font-medium break-all">
        {value}
      </dd>
    </div>
  );
}

export function AccessInfoBlock({ accessInfo }: { accessInfo: AccessInfo }) {
  const hasCredentials = Boolean(
    accessInfo.wifiNetwork || accessInfo.wifiPassword || accessInfo.doorCode,
  );

  if (accessInfo.locked) {
    // `unlocksAt` is a date-time; only its calendar date is shown — a clock
    // time would need the property's timezone, which the catalog does not carry.
    const unlocksOn = accessInfo.unlocksAt
      ? formatShortDate(accessInfo.unlocksAt)
      : null;
    return (
      <section
        data-access="locked"
        aria-label="Wi-Fi and door code"
        className="rounded-lg bg-surface-paper p-3 ring-1 ring-card-border"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="font-heading text-xs font-bold tracking-wide text-muted-foreground uppercase">
            Wi-Fi &amp; door code
          </h4>
          <Badge variant="outline">
            <LockIcon aria-hidden="true" /> Locked
          </Badge>
        </div>
        <p className="mt-1.5 font-prose text-sm text-muted-foreground">
          {unlocksOn
            ? `Unlocks ${unlocksOn} — 24 hours before check-in.`
            : "Unlocks 24 hours before check-in."}
        </p>
      </section>
    );
  }

  return (
    <section
      data-access="unlocked"
      aria-label="Wi-Fi and door code"
      className="rounded-lg bg-surface-paper p-3 ring-1 ring-card-border"
    >
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-heading text-xs font-bold tracking-wide text-muted-foreground uppercase">
          Wi-Fi &amp; door code
        </h4>
        <Badge variant="success">
          <LockOpenIcon aria-hidden="true" /> Unlocked
        </Badge>
      </div>
      <dl className="mt-1">
        {accessInfo.wifiNetwork ? (
          <AccessCredential
            icon={<WifiIcon />}
            label="Network"
            value={accessInfo.wifiNetwork}
          />
        ) : null}
        {accessInfo.wifiPassword ? (
          <AccessCredential
            icon={<WifiIcon />}
            label="Password"
            value={accessInfo.wifiPassword}
          />
        ) : null}
        {accessInfo.doorCode ? (
          <AccessCredential
            icon={<KeyRoundIcon />}
            label="Door code"
            value={accessInfo.doorCode}
          />
        ) : null}
      </dl>
      {hasCredentials ? null : (
        <p className="mt-1.5 font-prose text-sm text-muted-foreground">
          Your host hasn&apos;t added these yet — ask here and I&apos;ll chase
          them up.
        </p>
      )}
    </section>
  );
}

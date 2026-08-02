/**
 * Owner landing dashboard — Iteration 2B / D1 (AC-UI-1, AC-UI-2).
 *
 * Replaces the T0 scaffold as the app root. Route group `(app)` adds no URL
 * segment, so this file serves `/` AND inherits the owner chrome (nav + agent
 * FAB + sheet) from `app/(app)/layout.tsx`. The dashboard is the owner's triage
 * surface: greeting + portfolio line → NEEDS YOU → TODAY → THIS MONTH → RECENT
 * ACTIVITY (nav + composer come from the chrome).
 *
 * It reads the REAL seeded database through the D2–D5 resolvers — a server
 * component, one parallel fetch per section. Every section COLLAPSES GRACEFULLY
 * when empty: an empty NEEDS YOU is the good-news all-clear state (AC-UI-2), a
 * quiet TODAY says so, and the money/feed sections render zeros/"no activity"
 * rather than a blank box, spinner, or error.
 *
 * ── The load-bearing rule (AC-FN-1) ─────────────────────────────────────────
 * The NEEDS YOU tiles are agent LAUNCHERS (D7), never controls. Each is a
 * `TriageLauncherTile` — tapping it stages the item's agent request (carried by
 * triageService) and opens the agent sheet with that ask pre-loaded; NOTHING on
 * this page mutates. This server component never imports a mutating service,
 * and the client tile can only hand the launcher a data descriptor, never a
 * "do" — so the "read-only · changes via agent" lock chip stays honest.
 *
 * Dynamic: the dashboard is a live read of portfolio state, never prerendered.
 */
import {
  BanknoteIcon,
  CheckCircle2Icon,
  ClockIcon,
  InboxIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { ActivityFeed } from "@/components/a2ui/ActivityFeed";
import { LockChip } from "@/components/a2ui/owner-chrome/LockChip";
import { TriageLauncherTile } from "@/components/a2ui/owner-chrome/TriageLauncherTile";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  abbreviateName,
  formatMoney,
  formatShortDate,
  formatTimeOfDay,
} from "@/lib/format";
import { getActivityFeed } from "@/lib/services/activityService";
import {
  getMonthMoney,
  getTodayTimeline,
  type MonthMoney,
  type TimelineItem,
  type TimelineKind,
} from "@/lib/services/dashboardService";
import { listProperties, listUnits } from "@/lib/services/propertyService";
import { getTriageQueue, type TriageItem } from "@/lib/services/triageService";

export const dynamic = "force-dynamic";

// ---------------------------------------------------------------------------
// Greeting + portfolio line
// ---------------------------------------------------------------------------

/** UTC-bucketed greeting — consistent with the app-wide "render in UTC" rule. */
function greetingFor(now: Date): string {
  const hour = now.getUTCHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function pluralize(count: number, noun: string): string {
  if (count === 1) return `${count} ${noun}`;
  // consonant + y → -ies (property → properties), else append -s.
  const plural = /[^aeiou]y$/.test(noun) ? `${noun.slice(0, -1)}ies` : `${noun}s`;
  return `${count} ${plural}`;
}

// ---------------------------------------------------------------------------
// Shared section shell (one Card + titled header, four times)
// ---------------------------------------------------------------------------

function Section({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  /** Right-aligned header slot (count, month label, basis). */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card data-dashboard-section={id}>
      <CardHeader>
        <div className="flex items-baseline justify-between gap-3">
          <CardTitle className="text-xs font-bold tracking-wide text-muted-foreground uppercase">
            {title}
          </CardTitle>
          {aside ? (
            <span className="text-xs text-muted-foreground">{aside}</span>
          ) : null}
        </div>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// NEEDS YOU (D2 / triageService) — agent-launcher tiles (D7)
// ---------------------------------------------------------------------------

function NeedsYouAllClear() {
  return (
    <div
      data-needs-you-clear
      className="flex items-center gap-3 rounded-lg bg-status-success-tint px-3 py-3"
    >
      <CheckCircle2Icon
        className="size-5 shrink-0 text-status-success-strong"
        aria-hidden="true"
      />
      <div className="min-w-0">
        <p className="font-heading text-sm font-semibold text-status-success-strong">
          You&rsquo;re all caught up
        </p>
        <p className="font-prose text-sm text-muted-foreground">
          Nothing needs your attention right now.
        </p>
      </div>
    </div>
  );
}

function NeedsYouSection({ items }: { items: readonly TriageItem[] }) {
  const count = items.length;
  return (
    <Section
      id="needs-you"
      title="Needs you"
      aside={count > 0 ? pluralize(count, "item") : undefined}
    >
      {count === 0 ? (
        <NeedsYouAllClear />
      ) : (
        <ul>
          {items.map((item) => (
            <TriageLauncherTile key={item.id} item={item} />
          ))}
        </ul>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// TODAY (D3 / getTodayTimeline)
// ---------------------------------------------------------------------------

/** Timeline kind → row label + status-dot tone (never a color literal). */
const TIMELINE_KIND_META: Record<TimelineKind, { label: string; dot: string }> =
  {
    check_in: { label: "Check-in", dot: "bg-status-success" },
    check_out: { label: "Checkout", dot: "bg-muted-foreground" },
    turnover: { label: "Turnover", dot: "bg-status-routine" },
  };

/** Secondary line: the guest (abbreviated) for stays, the scope for turnovers. */
function timelineDetail(item: TimelineItem): string {
  if (item.kind === "turnover") return item.turnover.scope;
  return item.booking.guestName
    ? abbreviateName(item.booking.guestName)
    : "Guest";
}

function TodayRow({ item }: { item: TimelineItem }) {
  const meta = TIMELINE_KIND_META[item.kind];
  return (
    <li
      data-timeline-kind={item.kind}
      className="flex items-start gap-3 border-b border-divider py-3 first:pt-0 last:border-b-0 last:pb-0"
    >
      <span className="w-16 shrink-0 font-heading text-xs font-semibold text-muted-foreground tabular-nums">
        {formatTimeOfDay(item.at.toISOString())}
      </span>
      <span
        aria-hidden="true"
        className={`mt-1 size-1.5 shrink-0 rounded-full ${meta.dot}`}
      />
      <div className="min-w-0 flex-1">
        <p className="font-heading text-sm font-semibold text-foreground">
          {meta.label} · {item.unit.label}
        </p>
        <p className="font-prose text-sm text-muted-foreground">
          {timelineDetail(item)}
        </p>
      </div>
    </li>
  );
}

function TodaySection({
  items,
  dateLabel,
}: {
  items: readonly TimelineItem[];
  dateLabel: string;
}) {
  return (
    <Section id="today" title="Today" aside={dateLabel}>
      {items.length === 0 ? (
        <div className="flex items-center gap-2 py-1">
          <ClockIcon
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="font-prose text-sm text-muted-foreground">
            No arrivals, departures, or cleans today.
          </p>
        </div>
      ) : (
        <ul>
          {items.map((item, index) => (
            <TodayRow
              key={`${item.kind}:${item.unit.id}:${index}`}
              item={item}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// THIS MONTH (D4 / getMonthMoney)
// ---------------------------------------------------------------------------

function MoneyCell({
  label,
  amountCents,
  accent,
}: {
  label: string;
  amountCents: number;
  accent?: boolean;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </span>
      <span
        className={`font-heading text-xl font-bold tabular-nums ${
          accent ? "text-status-success-strong" : "text-foreground"
        }`}
      >
        {formatMoney(amountCents)}
      </span>
    </div>
  );
}

function ThisMonthSection({ money }: { money: MonthMoney }) {
  return (
    <Section id="this-month" title="This month" aside={money.monthLabel}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-8">
          <MoneyCell label="In" amountCents={money.inCents} accent />
          <MoneyCell label="Out" amountCents={money.outCents} />
        </div>
        <p className="flex items-center gap-1.5 font-prose text-xs text-muted-foreground">
          <BanknoteIcon className="size-3.5 shrink-0" aria-hidden="true" />
          {money.basis}
        </p>
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// RECENT ACTIVITY (D5 / getActivityFeed → D6 ActivityFeed)
// ---------------------------------------------------------------------------

function RecentActivitySection({
  feed,
}: {
  feed: Awaited<ReturnType<typeof getActivityFeed>>;
}) {
  return (
    <Section id="recent-activity" title="Recent activity">
      {feed.days.length === 0 ? (
        <div className="flex items-center gap-2 py-1">
          <InboxIcon
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="font-prose text-sm text-muted-foreground">
            Nothing has happened across your portfolio yet.
          </p>
        </div>
      ) : (
        <ActivityFeed days={feed.days} />
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default async function OwnerDashboardPage() {
  const now = new Date();

  const [properties, units, triage, timeline, money, feed] = await Promise.all([
    listProperties(),
    listUnits(),
    getTriageQueue(),
    getTodayTimeline(now),
    getMonthMoney(now),
    getActivityFeed({ limit: 12 }),
  ]);

  const portfolioLine = `${pluralize(properties.length, "property")} · ${pluralize(
    units.length,
    "unit",
  )}`;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
          {greetingFor(now)}
        </h1>
        <p className="font-prose text-sm text-muted-foreground">
          {portfolioLine}
        </p>
        <LockChip />
      </header>

      <NeedsYouSection items={triage} />
      <TodaySection
        items={timeline}
        dateLabel={formatShortDate(now.toISOString().slice(0, 10))}
      />
      <ThisMonthSection money={money} />
      <RecentActivitySection feed={feed} />
    </div>
  );
}

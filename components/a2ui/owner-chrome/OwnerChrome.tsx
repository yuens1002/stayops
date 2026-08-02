"use client";

/**
 * `OwnerChrome` — Track F / D6 (owner spec §2, carries AC-UI-6).
 *
 * The persistent owner-surface chrome, mounted once by `app/(app)/layout.tsx`
 * so it floats over every page and survives navigation between them:
 *
 * - **Page nav** (`OwnerNav`) — Properties · Calendar · Jobs · Messages (the
 *   agent is NOT a tab, §2). Active tab derives from the pathname. ONE fixed
 *   bar with responsive placement (design-pass D2 / AC-FN-2): docked to the
 *   BOTTOM and always visible on mobile, relocated to the TOP at `lg` — not
 *   two copies. Items stack (icon over label) on mobile and go inline on
 *   desktop.
 * - **Floating agent button (FAB)** — sparkle icon in the accent, anchored
 *   bottom-right ABOVE the nav on every page, carrying an unread-receipt badge
 *   and a transient receipt peek that retracts after a few seconds (§2).
 * - **Near-full-height agent sheet** — tapping the FAB opens the agent history
 *   + composer over the current page; the page and its URL stay underneath, so
 *   dismissing (X / overlay / Esc) returns exactly where you were — no
 *   navigation (AC-UI-6).
 *
 * Client component: owns the badge count and the peek timer; the sheet open
 * state and any staged agent request are lifted to `AgentLauncherProvider`
 * (D7), so a NEEDS-YOU tile and the FAB summon the SAME one sheet — the FAB
 * cold, a tile with its request pre-staged. Track F ships zero backend — the
 * conversation is fixture data.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2Icon,
  CalendarDaysIcon,
  ClipboardListIcon,
  MessageSquareIcon,
  SparklesIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

import { useAgentLauncher } from "./agent-launcher";
import { AgentSheetContent } from "./AgentSheetContent";
import { AGENT_LATEST_RECEIPT, AGENT_UNREAD_RECEIPTS } from "./fixtures";

type NavItem = { href: string; label: string; icon: LucideIcon };

const NAV_ITEMS: readonly NavItem[] = [
  { href: "/properties", label: "Properties", icon: Building2Icon },
  { href: "/calendar", label: "Calendar", icon: CalendarDaysIcon },
  { href: "/jobs", label: "Jobs", icon: ClipboardListIcon },
  { href: "/messages", label: "Messages", icon: MessageSquareIcon },
];

/** How long the receipt peek lingers beside the FAB before retracting (§2). */
const PEEK_DURATION_MS = 4500;

function pageLabelFor(pathname: string): string {
  const active = NAV_ITEMS.find((item) => pathname.startsWith(item.href));
  return active?.label ?? "StayOps";
}

/**
 * The page nav — one fixed bar, two placements (design-pass D2 / AC-FN-2).
 *
 * - Mobile: docked to the bottom (`fixed bottom-0`, `border-t`), always visible
 *   as the page scrolls; items stack icon-over-label across four equal columns.
 * - Desktop (`lg`): the same bar pins to the TOP (`lg:top-0 lg:bottom-auto`,
 *   `lg:border-b`) and its items go inline (icon beside label), left-aligned
 *   within the 1280px content cap.
 *
 * Nav labels are UI text → they inherit the sans base face (globals.css
 * typography rule); no per-node font class needed.
 */
function OwnerNav({ pathname }: { pathname: string }) {
  return (
    <nav
      data-owner-chrome="nav"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-card-border bg-surface-paper/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-sm lg:top-0 lg:bottom-auto lg:border-t-0 lg:border-b lg:pb-0"
    >
      <ul className="mx-auto grid max-w-7xl grid-cols-4 lg:flex lg:justify-start lg:gap-1 lg:px-4">
        {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = pathname.startsWith(href);
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors lg:h-14 lg:flex-row lg:gap-2 lg:px-4 lg:text-sm",
                  active
                    ? "text-primary"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-5" aria-hidden="true" />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export function OwnerChrome() {
  const pathname = usePathname();
  const { sheetOpen, setSheetOpen, stagedRequest } = useAgentLauncher();
  const [badge, setBadge] = useState(AGENT_UNREAD_RECEIPTS);
  const [peekVisible, setPeekVisible] = useState(true);

  // The peek slides out on mount (a receipt "just landed") then retracts.
  useEffect(() => {
    const timer = window.setTimeout(
      () => setPeekVisible(false),
      PEEK_DURATION_MS,
    );
    return () => window.clearTimeout(timer);
  }, []);

  function handleOpenChange(next: boolean) {
    setSheetOpen(next);
    // Opening the sheet clears the "receipts since last open" badge + peek (§2).
    if (next) {
      setBadge(0);
      setPeekVisible(false);
    }
  }

  const pageLabel = pageLabelFor(pathname);

  return (
    <>
      <OwnerNav pathname={pathname} />

      <Sheet open={sheetOpen} onOpenChange={handleOpenChange}>
        {/* FAB + peek: fixed bottom-right — above the docked nav on mobile, and
            clear of the (now top) nav on desktop (`lg:bottom-6`). */}
        <div className="fixed right-4 bottom-[calc(4rem+env(safe-area-inset-bottom)+1rem)] z-40 flex items-center gap-2 lg:bottom-6">
          <span
            data-owner-chrome="receipt-peek"
            aria-hidden={!peekVisible}
            className={cn(
              "flex items-center gap-1.5 rounded-full bg-card py-1.5 pr-3 pl-2 text-xs font-medium text-foreground shadow-md ring-1 ring-card-border transition-all duration-300",
              peekVisible
                ? "translate-x-0 opacity-100"
                : "pointer-events-none translate-x-2 opacity-0",
            )}
          >
            <span className="flex size-5 items-center justify-center rounded-full bg-accent-tint text-accent-strong">
              <ZapIcon className="size-3" aria-hidden="true" />
            </span>
            <span className="font-system">{AGENT_LATEST_RECEIPT.toolName}</span>
            <span className="text-muted-foreground">· {AGENT_LATEST_RECEIPT.status}</span>
          </span>

          <SheetTrigger asChild>
            <button
              type="button"
              data-owner-chrome="agent-fab"
              aria-label="Open your agent"
              className="relative flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg outline-none transition-transform focus-visible:ring-3 focus-visible:ring-ring/50 active:translate-y-px"
            >
              <SparklesIcon className="size-6" aria-hidden="true" />
              {badge > 0 ? (
                <span
                  data-owner-chrome="fab-badge"
                  className="absolute -top-1 -right-1 flex min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 py-0.5 text-[10px] font-bold text-background ring-2 ring-surface-cream"
                >
                  {badge}
                </span>
              ) : null}
            </button>
          </SheetTrigger>
        </div>

        <SheetContent
          side="bottom"
          data-owner-chrome="agent-sheet"
          className="flex h-[92dvh] flex-col gap-0 rounded-t-2xl p-0"
        >
          <SheetHeader className="border-b border-divider">
            <SheetTitle className="text-lg">Your agent</SheetTitle>
            <SheetDescription>
              Full history for this session. Every action runs as a tool call
              and leaves a receipt.
            </SheetDescription>
          </SheetHeader>
          <AgentSheetContent
            pageLabel={pageLabel}
            stagedRequest={stagedRequest}
          />
        </SheetContent>
      </Sheet>
    </>
  );
}

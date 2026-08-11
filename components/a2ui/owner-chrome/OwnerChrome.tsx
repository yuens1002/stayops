"use client";

/**
 * `OwnerChrome` — Track F / D6 (owner spec §2, carries AC-UI-6), made LIVE at
 * M1 / D4.
 *
 * The persistent owner-surface chrome, mounted once by `app/(app)/layout.tsx`
 * (via `OwnerAgentMount`) so it floats over every page and survives navigation:
 *
 * - **Page nav** (`OwnerNav`) — Properties · Calendar · Jobs · Messages (the
 *   agent is NOT a tab, §2). Active tab derives from the pathname. ONE fixed
 *   bar with responsive placement (design-pass D2 / AC-FN-2).
 * - **Floating agent button (FAB)** — sparkle icon anchored bottom-right,
 *   carrying an unread-receipt badge and a transient receipt peek. Both now read
 *   the LIVE transport feed: the badge counts receipts streamed since the sheet
 *   was last open, the peek shows the newest one and retracts after a few
 *   seconds (§2).
 * - **Near-full-height agent sheet** — the live conversation + composer
 *   (`AgentSheetContent`), opened over the current page; dismissing returns
 *   exactly where you were, no navigation (AC-UI-6).
 *
 * OwnerChrome self-mounts the owner `SseTransportProvider` (seeded with the
 * cold-start `initialEnvelopes` its server wrapper rehydrated from Postgres, D5)
 * so the FAB badge/peek, the feed, and the composer all read ONE transport. The
 * provider adds no DOM, so a bare `<OwnerChrome />` still mounts in a jsdom nav
 * test — the feed is simply empty and idle.
 */
import { useEffect, useRef, useState } from "react";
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

import type { ReceiptEnvelope, ServerEnvelope } from "@/lib/a2ui/protocol";
import { SseTransportProvider } from "@/components/a2ui/transport/SseTransportProvider";
import { useTransport } from "@/components/a2ui/transport/TransportContext";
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

function isReceipt(envelope: ServerEnvelope): envelope is ReceiptEnvelope {
  return envelope.type === "receipt";
}

/**
 * The transport-consuming chrome: nav, FAB (live badge + peek), and the sheet.
 * Rendered inside the owner `SseTransportProvider` (see `OwnerChrome`), so its
 * `useTransport()` read always resolves.
 */
function OwnerChromeInner() {
  const pathname = usePathname();
  const { sheetOpen, setSheetOpen, stagedRequest } = useAgentLauncher();
  const { envelopes } = useTransport();

  const receipts = envelopes.filter(isReceipt);
  const receiptCount = receipts.length;
  const latestReceipt = receipts.at(-1);

  // Unread = receipts streamed since the sheet was last dismissed. The watermark
  // is set to the current count on close (an event, not an effect), so receipts
  // the owner watched arrive while the sheet was open do not re-count as unread.
  const [seenReceipts, setSeenReceipts] = useState(0);
  const [peekVisible, setPeekVisible] = useState(false);
  const prevCountRef = useRef(0);

  // The peek slides out only when a NEW receipt lands while the sheet is closed,
  // then retracts after its dwell.
  useEffect(() => {
    if (receiptCount > prevCountRef.current && !sheetOpen) {
      prevCountRef.current = receiptCount;
      setPeekVisible(true);
      const timer = window.setTimeout(
        () => setPeekVisible(false),
        PEEK_DURATION_MS,
      );
      return () => window.clearTimeout(timer);
    }
    prevCountRef.current = receiptCount;
  }, [receiptCount, sheetOpen]);

  const unread = sheetOpen ? 0 : Math.max(0, receiptCount - seenReceipts);

  function handleOpenChange(next: boolean) {
    setSheetOpen(next);
    if (next) {
      // Opening retracts any live peek; unread is forced to 0 while open.
      setPeekVisible(false);
    } else {
      // On dismissal, everything received so far is now "read".
      setSeenReceipts(receiptCount);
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
          {latestReceipt ? (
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
              <span className="font-system">{latestReceipt.toolName}</span>
              <span className="text-muted-foreground">
                · {latestReceipt.status}
              </span>
            </span>
          ) : null}

          <SheetTrigger asChild>
            <button
              type="button"
              data-owner-chrome="agent-fab"
              aria-label="Open your agent"
              className="relative flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg outline-none transition-transform focus-visible:ring-3 focus-visible:ring-ring/50 active:translate-y-px"
            >
              <SparklesIcon className="size-6" aria-hidden="true" />
              {unread > 0 ? (
                <span
                  data-owner-chrome="fab-badge"
                  className="absolute -top-1 -right-1 flex min-w-5 items-center justify-center rounded-full bg-foreground px-1.5 py-0.5 text-[10px] font-bold text-background ring-2 ring-surface-cream"
                >
                  {unread}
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
          <AgentSheetContent pageLabel={pageLabel} stagedRequest={stagedRequest} />
        </SheetContent>
      </Sheet>
    </>
  );
}

/**
 * Self-mounts the owner transport (seeded with the rehydrated `initialEnvelopes`
 * its server wrapper resolves) and renders the chrome inside it.
 */
export function OwnerChrome({
  initialEnvelopes,
}: {
  /** Cold-start rehydration seed from `loadOwnerAgentRehydration` (D5). */
  initialEnvelopes?: ServerEnvelope[];
}) {
  return (
    <SseTransportProvider surface="owner" initialEnvelopes={initialEnvelopes}>
      <OwnerChromeInner />
    </SseTransportProvider>
  );
}

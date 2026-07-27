import { notFound } from "next/navigation";
import { CameraIcon, CheckIcon } from "lucide-react";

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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

/**
 * D1 theme proposal (dev-only, excluded from production builds).
 *
 * Renders BOTH accent candidates side-by-side on real primitives so the owner
 * can pick before W2. Each column scopes `data-accent` — the accent-derived
 * slots in globals.css re-resolve inside the scope. The product-wide pick is
 * the single `--accent` line in app/globals.css.
 */

const ACCENT_CANDIDATES = [
  {
    id: "green",
    label: "Green",
    note: "§8 success-green family — PLAN.md's current lean",
  },
  {
    id: "terracotta",
    label: "Terracotta",
    note: "the mocks' accent (owner spec §8)",
  },
] as const;

const SURFACE_SWATCHES = [
  { label: "cream", className: "bg-surface-cream" },
  { label: "paper", className: "bg-surface-paper" },
  { label: "card", className: "bg-surface-card" },
  { label: "ink", className: "bg-ink" },
] as const;

function AccentColumn({
  candidate,
}: {
  candidate: (typeof ACCENT_CANDIDATES)[number];
}) {
  return (
    <section data-accent={candidate.id} className="flex flex-col gap-5">
      <header>
        <h2 className="text-2xl font-bold">{candidate.label}</h2>
        <p className="font-prose text-base text-muted-foreground">
          {candidate.note}
        </p>
      </header>

      {/* Button variants */}
      <div className="flex flex-wrap items-center gap-2">
        <Button>Confirm</Button>
        <Button variant="secondary">Edit details</Button>
        <Button variant="outline">Not now</Button>
        <Button variant="ghost">Dismiss</Button>
        <Button variant="destructive">Cancel job</Button>
        <Button variant="link">View</Button>
      </div>

      {/* Card — §8 anatomy: white, 1px border, 14px radius, row dividers */}
      <Card>
        <CardHeader>
          <CardTitle>Deep clean — Unit 2B</CardTitle>
          <CardDescription className="font-prose text-sm">
            Scheduled after Sam K.&apos;s checkout; Maria has the door code and
            will text when she&apos;s finished.
          </CardDescription>
          <CardAction>
            <Badge variant="attention">needs you</Badge>
          </CardAction>
        </CardHeader>
        <CardContent>
          <dl>
            {[
              ["Due", "7/14 · 4pm"],
              ["Rate", "$120.00"],
              ["Work order", "WO #481"],
            ].map(([label, value]) => (
              <div
                key={label}
                className="flex items-center justify-between border-b border-divider py-2 last:border-b-0"
              >
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="text-xs">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
        <CardFooter className="gap-2">
          <Button className="flex-1">Approve &amp; pay $120</Button>
          <Button variant="secondary">Hold</Button>
        </CardFooter>
      </Card>

      {/* Status pills — §8: tinted bg + strong fg, Montserrat 700 */}
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="success">approved</Badge>
        <Badge variant="routine">routine</Badge>
        <Badge variant="maintenance">maintenance</Badge>
        <Badge variant="attention">needs work</Badge>
        <Badge variant="outline">not started</Badge>
      </div>

      {/* Badge-tabs (guest card convention) */}
      <Tabs defaultValue="overview">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="access">Access</TabsTrigger>
          <TabsTrigger value="rules">House rules</TabsTrigger>
        </TabsList>
      </Tabs>

      {/* Sample checklist rows (contractor surface) */}
      <Card size="sm">
        <CardContent>
          <div className="flex items-center justify-between pb-2">
            <span className="text-xs font-bold text-muted-foreground uppercase">
              Kitchen — 2 of 3
            </span>
            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
              <div className="h-full w-2/3 rounded-full bg-primary" />
            </div>
          </div>
          <div className="flex items-start gap-3 border-b border-divider py-2.5">
            <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <CheckIcon className="size-3" />
            </span>
            <div className="flex-1">
              <p className="text-sm font-medium">Wipe counters &amp; sink</p>
              <p className="font-prose text-sm text-muted-foreground">
                Food-safe spray only; check behind the coffee maker.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 py-2.5">
            <span className="mt-0.5 size-5 shrink-0 rounded-full border border-input bg-surface-paper" />
            <div className="flex-1">
              <p className="text-sm font-medium">Restock coffee &amp; tea</p>
              <p className="font-prose text-sm text-muted-foreground">
                Two of each; note anything running low.
              </p>
            </div>
            <Badge variant="attention">
              <CameraIcon /> photo
            </Badge>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

export default function ThemeProposalPage() {
  if (process.env.NODE_ENV === "production") notFound();

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-10">
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-bold">StayOps theme proposal</h1>
        <p className="max-w-prose font-prose text-lg">
          Owner spec §8 rendered on real primitives: cream and paper surfaces,
          ink text, Montserrat headings, Crimson body, and sans-serif numerals
          like{" "}
          <span className="text-base font-semibold">WO #481 · $120.00</span>{" "}
          (mono numerals retired 2026-07-24). Pick an accent below — the swap is
          one line in{" "}
          <span className="font-system text-base">app/globals.css</span>{" "}
          (<span className="font-system text-base">--accent</span>).
        </p>
        <div className="flex items-center gap-3 pt-1">
          {SURFACE_SWATCHES.map((swatch) => (
            <span key={swatch.label} className="flex items-center gap-1.5">
              <span
                className={`size-5 rounded-md ring-1 ring-card-border ${swatch.className}`}
              />
              <span className="text-xs text-muted-foreground">
                {swatch.label}
              </span>
            </span>
          ))}
        </div>
      </header>

      <div className="grid gap-10 md:grid-cols-2 md:gap-6">
        {ACCENT_CANDIDATES.map((candidate) => (
          <AccentColumn key={candidate.id} candidate={candidate} />
        ))}
      </div>
    </main>
  );
}

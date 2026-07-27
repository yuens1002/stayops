/**
 * `<LandingHeader />` — the shared title block for the public landing pages
 * (Iteration 2A, D8): a "dotted" sans title (an accent dot preceding the
 * heading), an accent rule beneath it, and a serif subtitle.
 *
 * Guest and contractor landings share this exact treatment; only the copy and
 * the subtitle's emphasis differ (contractor's work-hub blurb is italic).
 *
 * Server component.
 */
import { cn } from "@/lib/utils";

export function LandingHeader({
  title,
  subtitle,
  subtitleItalic = false,
}: {
  title: string;
  subtitle: string;
  subtitleItalic?: boolean;
}) {
  return (
    <div className="text-center">
      <div className="flex items-baseline justify-center gap-2">
        <span
          aria-hidden="true"
          className="relative -top-0.5 size-2.5 shrink-0 rounded-full bg-accent"
        />
        <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
          {title}
        </h1>
      </div>
      <div
        aria-hidden="true"
        className="mx-auto mt-3 h-0.5 w-8 rounded-full bg-accent"
      />
      <p
        className={cn(
          "mx-auto mt-3 max-w-[26rem] font-prose text-sm leading-relaxed text-muted-foreground",
          subtitleItalic && "italic",
        )}
      >
        {subtitle}
      </p>
    </div>
  );
}

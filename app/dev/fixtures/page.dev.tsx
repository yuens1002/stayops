/**
 * A2UI fixtures harness — Track F / D2 (AC-UI-2).
 *
 * Dev-only route: renders every `lib/a2ui/fixtures/*.json` surface envelope
 * through `<Renderer />`, each section labeled with its filename. In
 * production the page 404s before touching the filesystem, so `next build`
 * emits no fixture content for `/dev/fixtures` (AC-REG-3).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { SurfaceRenderer } from "@/components/a2ui/Renderer";
import { surfaceEnvelopeSchema } from "@/lib/a2ui/protocol";

export const metadata: Metadata = {
  title: "A2UI fixtures — StayOps dev",
};

/**
 * Same directory walk as `tests/helpers/fixtures.ts#loadFixtureFiles`, not
 * reused: the helper resolves the directory from `import.meta.url`, which
 * points into the compiled bundle under Next, so the page resolves from
 * `process.cwd()` (repo root under `next dev`) instead.
 */
const FIXTURES_DIR = path.join(process.cwd(), "lib", "a2ui", "fixtures");

type FixtureEntry = {
  /** File basename, e.g. "guest-reservation.json" — the section label. */
  name: string;
  /** Raw parsed JSON — validated per-section so one bad file cannot 500 the page. */
  envelope: unknown;
};

function loadFixtureEntries(): FixtureEntry[] {
  return readdirSync(FIXTURES_DIR)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .map((name) => ({
      name,
      envelope: JSON.parse(
        readFileSync(path.join(FIXTURES_DIR, name), "utf8"),
      ) as unknown,
    }));
}

function FixtureSection({ name, envelope }: FixtureEntry) {
  const parsed = surfaceEnvelopeSchema.safeParse(envelope);
  return (
    <section aria-label={name} className="flex flex-col gap-3">
      <h2 className="border-b border-border pb-1 font-system text-sm font-semibold">
        {name}
      </h2>
      {parsed.success ? (
        <SurfaceRenderer envelope={parsed.data} />
      ) : (
        <div
          role="note"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
        >
          <p className="font-medium text-destructive">
            Fixture is not a valid surface envelope.
          </p>
          <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-2 font-system text-xs text-muted-foreground">
            {z.prettifyError(parsed.error)}
          </pre>
        </div>
      )}
    </section>
  );
}

export default function FixturesPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const fixtures = loadFixtureEntries();
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-10 px-4 py-8">
      <header>
        <h1 className="text-xl font-semibold">A2UI fixtures harness</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {fixtures.length} fixtures from lib/a2ui/fixtures, rendered through
          the catalog Renderer. Dev-only.
        </p>
      </header>
      {fixtures.map((fixture) => (
        <FixtureSection key={fixture.name} {...fixture} />
      ))}
    </main>
  );
}

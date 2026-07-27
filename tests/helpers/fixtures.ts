/**
 * Shared fixture loading for the T1 contract suites (D7).
 *
 * Reads every `lib/a2ui/fixtures/*.json` from disk (rather than importing a
 * hardcoded list) so a newly added fixture file is automatically covered by
 * the every-fixture-validates invariant (AC-TST-1 / AC-FN-6).
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  surfaceEnvelopeSchema,
  type SurfaceComponent,
} from "@/lib/a2ui/protocol";

export const FIXTURES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../lib/a2ui/fixtures",
);

export type FixtureFile = {
  /** File basename, e.g. "guest-reservation.json". */
  name: string;
  /** Raw parsed JSON — validated by the suites, never trusted here. */
  envelope: unknown;
};

export function loadFixtureFiles(): FixtureFile[] {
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

/** One catalog component instance, tagged with the fixture file it came from. */
export type NamedComponent = { fixture: string; component: SurfaceComponent };

/**
 * Every component instance across every committed fixture, in file order —
 * each fixture envelope validated on the way through. Shared by the component
 * render suite and the design-pass typography sweep so neither re-derives it.
 */
export function loadFixtureComponents(): NamedComponent[] {
  const out: NamedComponent[] = [];
  for (const { name, envelope } of loadFixtureFiles()) {
    const surface = surfaceEnvelopeSchema.parse(envelope);
    for (const component of surface.components) {
      out.push({ fixture: name, component });
    }
  }
  return out;
}

/** The component at `index` of a named fixture file (validated envelope). */
export function componentFromFixture(
  fileName: string,
  index = 0,
): SurfaceComponent {
  const file = loadFixtureFiles().find((entry) => entry.name === fileName);
  if (!file) throw new Error(`Fixture ${fileName} not found`);
  return surfaceEnvelopeSchema.parse(file.envelope).components[index];
}

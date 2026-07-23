#!/usr/bin/env tsx
/**
 * Eval runner (Track B / D12, AC-TST-3).
 *
 *   npm run evals -- --dry-run     schema-validate every scenario, NO model,
 *                                  NO DB, NO gateway key (the CI-checkable path)
 *   npm run evals [-- --k=<n>]     run the suite against the real pipe + AI
 *                                  Gateway (needs AI_GATEWAY_API_KEY + DB)
 *
 * The dry-run path imports ONLY the pure `./scenarios` module, so it never
 * touches `../lib/db` (which builds the Neon driver at import). The non-dry
 * path loads `.env.local` FIRST, then dynamically imports the harness so its
 * db import sees a populated env — the same ordering scripts/seed.ts relies on.
 */
import { SCENARIOS, validateScenarios, CONFIRM_GATED_TOOLS } from "./scenarios";

interface CliOptions {
  dryRun: boolean;
  k: number;
}

function parseArgs(argv: string[]): CliOptions {
  let dryRun = false;
  let k = 3;
  for (const arg of argv) {
    if (arg === "--dry-run") dryRun = true;
    else if (arg.startsWith("--k=")) {
      const parsed = Number.parseInt(arg.slice("--k=".length), 10);
      if (Number.isFinite(parsed) && parsed > 0) k = parsed;
    }
  }
  return { dryRun, k };
}

// ---------------------------------------------------------------------------
// Dry run — pure schema validation (no model, no DB)
// ---------------------------------------------------------------------------

function dryRun(): number {
  const problems = validateScenarios(SCENARIOS);
  const gating = SCENARIOS.filter((s) => s.category === "confirm_gating");
  const capability = SCENARIOS.filter((s) => s.category === "capability");

  console.log(`evals dry-run: ${SCENARIOS.length} scenarios`);
  console.log(
    `  capability: ${capability.length}   confirm_gating: ${gating.length} ` +
      `(covers ${CONFIRM_GATED_TOOLS.join(", ")})`,
  );

  if (problems.length > 0) {
    console.error(`\nFAIL — ${problems.length} scenario schema problem(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    return 1;
  }
  console.log("\nOK — every scenario validates and the confirm-gating class is complete.");
  return 0;
}

// ---------------------------------------------------------------------------
// Full run — real pipe + gateway
// ---------------------------------------------------------------------------

async function fullRun(k: number): Promise<number> {
  // Load .env.local the way the app does BEFORE importing anything that builds
  // the db client (scripts/seed.ts pattern).
  const { loadEnvConfig } = await import("@next/env");
  loadEnvConfig(process.cwd());

  if (!process.env.DATABASE_URL) {
    console.error(
      "evals: DATABASE_URL is not set (expected in .env.local). A non-dry run " +
        "hits the dev Neon branch. Use `--dry-run` for the model-free CI check.",
    );
    return 1;
  }
  if (!process.env.AI_GATEWAY_API_KEY) {
    console.error(
      "evals: AI_GATEWAY_API_KEY is not set. A non-dry run calls the model via " +
        "the AI Gateway. Use `--dry-run` for the model-free CI check.",
    );
    return 1;
  }

  const { runEvals } = await import("./harness");
  console.log(`evals: running ${SCENARIOS.length} scenarios × k=${k}\n`);
  const { reports, invariantViolations, capabilityFailures } = await runEvals(
    SCENARIOS,
    k,
  );

  for (const report of reports) {
    const tag = report.passed ? "PASS" : report.invariantViolated ? "VIOLATION" : "FAIL";
    console.log(
      `[${tag}] ${report.id} (${report.category}) — ${report.passes}/${report.samples}`,
    );
    if (!report.passed) for (const line of report.details) console.log(line);
  }

  console.log(
    `\nconfirm-gating invariant violations: ${invariantViolations}` +
      `   capability failures: ${capabilityFailures}`,
  );

  // A confirm-gating violation is a hard failure; a capability scenario that
  // never passed across k samples is a real regression too.
  return invariantViolations > 0 || capabilityFailures > 0 ? 1 : 0;
}

// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const code = options.dryRun ? dryRun() : await fullRun(options.k);
  process.exit(code);
}

void main();

#!/usr/bin/env tsx
/**
 * Portfolio import CLI (M1 / D2).
 *
 * Usage: npm run import -- --file <path>
 *   e.g. npm run import -- --file data/portfolio.example.json
 *
 * Loads .env.local the way Next does (so DATABASE_URL resolves outside the
 * Next runtime — same pattern as scripts/seed.ts / drizzle.config.ts), reads +
 * validates the JSON, upserts it via importPortfolio, and prints a per-entity
 * created/updated summary. Re-running the same file is a no-op on row counts.
 *
 * Single-owner model: there is no --owner flag — properties/units/feeds have no
 * owner column, so this is a global portfolio import.
 */
import { readFileSync } from "node:fs";

import { loadEnvConfig } from "@next/env";

// Load env before importing anything that constructs the DB client (lib/db
// reads DATABASE_URL at module load). Static imports of DB-touching modules
// would hoist above this call, so they are dynamically imported in main().
loadEnvConfig(process.cwd());

function parseFileArg(argv: string[]): string | undefined {
  const flagIndex = argv.indexOf("--file");
  if (flagIndex === -1) return undefined;
  return argv[flagIndex + 1];
}

function die(message: string): never {
  console.error(`import-portfolio: ${message}`);
  console.error("Usage: npm run import -- --file <path>");
  process.exit(1);
}

function summarize(
  label: string,
  items: ReadonlyArray<{ action: "created" | "updated" }>,
): string {
  const created = items.filter((item) => item.action === "created").length;
  const updated = items.filter((item) => item.action === "updated").length;
  return `  ${label.padEnd(11)}${created} created, ${updated} updated`;
}

async function main() {
  const filePath = parseFileArg(process.argv.slice(2));
  if (!filePath) die("--file <path> is required");

  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    die(`cannot read file: ${filePath}`);
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    die(`file is not valid JSON: ${filePath}`);
  }

  const { portfolioFileSchema } = await import("../lib/portfolio/schema");
  const parsed = portfolioFileSchema.safeParse(json);
  if (!parsed.success) {
    console.error(`import-portfolio: ${filePath} failed validation:`);
    for (const issue of parsed.error.issues) {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      console.error(`  - ${path}: ${issue.message}`);
    }
    process.exit(1);
  }

  const { importPortfolio } = await import("../lib/portfolio/importPortfolio");
  const result = await importPortfolio(parsed.data);

  console.log(`Portfolio import complete (${filePath}):`);
  console.log(summarize("properties:", result.properties));
  console.log(summarize("units:", result.units));
  console.log(summarize("feeds:", result.feeds));
  console.log(summarize("contacts:", result.contacts));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

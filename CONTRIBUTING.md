# Contributing to stayops

This started as a personal tool for managing the author's own short-term rentals, shared publicly in case it's useful to others. The roadmap is driven by the author's own needs first — but contributions, bug reports, and "I tried to self-host this and hit X" notes are all welcome.

## Run it locally

You need Node 20+ and a Postgres database (a free [Neon](https://neon.tech) branch is easiest). **No paid keys are required for the dev walkthrough** — Clerk passes through when its keys are absent, and the agent + summary run on fixtures and a mock model.

```bash
npm install
cp .env.example .env.local        # set DATABASE_URL; the rest are optional for dev
npm run db:push                   # apply the schema to your DB
npx tsx scripts/seed.ts           # seed the demo world (idempotent — safe to re-run)
npm run dev                       # http://localhost:3000
```

Poke around `/dev/fixtures` to see every UI component from its fixture.

## How the codebase is laid out

- **`docs/PLAN.md`** — the architecture and the whole build order. Read this first.
- **`docs/FEATURES.md`** — every feature mapped to the iterations that built it.
- **`lib/db/schema/`** — the Drizzle schema (a frozen contract). **`lib/a2ui/catalog.ts`** — the 12-component UI catalog (also frozen). Changing either is a deliberate contract change, not a drive-by edit.
- **`lib/services/`** — domain logic · **`lib/ingest/`** — calendar sync + email enrichment · **`lib/agent/`** — the agent pipe + per-surface toolsets · **`components/a2ui/`** — the renderer + component implementations + surface chrome.

## The one architectural rule

**Pages are read-only; the agent is the only thing that changes state.** Every mutation goes through an agent tool call that writes an audit row, and destructive/financial actions gate behind a confirm card. A feature that changes data belongs in a tool + service, surfaced as a receipt — not an inline button on a page. (Dashboard and summary tiles *launch* the agent with a request staged; they never mutate directly.)

## Before you open a PR

```bash
npx tsc --noEmit      # 0 errors
npm run lint          # 0 warnings
npm run test          # all green
```

Fork, branch from `main` (`feat/…`, `fix/…`), keep the change focused, and add or update a test for anything with behavior. New to the repo? Look for [`good first issue`](https://github.com/yuens1002/stayops/labels/good%20first%20issue) — those are scoped to be a clean first contribution. CI must pass; a maintainer will review.

Commit style: conventional commits (`feat:`, `fix:`, `docs:`, `chore:`).

## Reporting bugs / self-host friction

Open an issue with what you expected, what happened, and your environment. "I couldn't get X running" reports are genuinely useful — they surface the gaps between "verified against fixtures" and "runs on someone else's machine."

## License

By contributing, you agree your contributions are licensed under this repo's [MIT License](LICENSE).

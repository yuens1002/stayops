/**
 * Calendar-sync cron endpoint — Track B / D6 (AC-FN-6).
 *
 * Vercel Cron hits this route on a schedule (GET); it reconciles every
 * `calendar_feeds` row via the sync engine. node-ical + node:crypto require
 * the Node runtime (not Edge). When `CRON_SECRET` is set, the request must
 * carry `Authorization: Bearer <CRON_SECRET>` (Vercel Cron sends this
 * automatically) — otherwise the route is open in local/dev where the secret
 * is unset.
 */
import { NextResponse } from "next/server";

import { syncAllCalendarFeeds } from "@/lib/ingest/calendarSync";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const authorized =
      request.headers.get("authorization") === `Bearer ${secret}`;
    if (!authorized) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
  }

  const summary = await syncAllCalendarFeeds();
  return NextResponse.json(summary);
}

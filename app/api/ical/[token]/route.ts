/**
 * Unit iCal export feed — Track B / D7 (AC-FN-7).
 *
 * `GET /api/ical/{token}.ics` — a capability URL. The token is the unit's
 * `ical_export_token`; a `.ics` suffix (how platforms subscribe) is stripped
 * before resolution. Unknown or rotated-away tokens resolve to null → 404, so
 * rotating the token immediately kills the old URL.
 *
 * Node runtime (Neon HTTP + Drizzle) and force-dynamic + no-store so a
 * rotation or cancellation takes effect on the next platform poll rather than
 * being served from a stale cache.
 */
import { getUnitExportFeed } from "@/lib/ingest/icalExport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token: rawToken } = await ctx.params;
  // Platforms subscribe to `…/{token}.ics`; the token is the segment without
  // that suffix. Tolerate both `.ics` and a bare token.
  const token = rawToken.replace(/\.ics$/i, "");

  const feed = await getUnitExportFeed(token);
  if (feed === null) {
    return new Response("Not Found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  return new Response(feed, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'inline; filename="stayops.ics"',
      "Cache-Control": "no-store",
    },
  });
}

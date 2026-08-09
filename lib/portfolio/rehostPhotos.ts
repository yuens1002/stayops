/**
 * Portfolio import — rehost source listing photos into Vercel Blob.
 *
 * The portfolio file (lib/portfolio/schema.ts `photoUrls`) carries SOURCE image
 * URLs (an owner's Airbnb/Furnished Finder listing photos). `rehostPhotos`
 * fetches each and re-uploads it into the StayOps Blob store, returning the
 * owned Blob URLs to persist on `units.photos` — so the DB never depends on a
 * third-party host staying up (see lib/db/schema/properties.ts UnitPhoto).
 *
 * Best-effort by design: a single unreachable/oversized/non-image source must
 * not abort a whole portfolio import, so every photo is fetched inside its own
 * try/catch (skip + warn on failure). If the Blob token is not provisioned the
 * whole step is a no-op ([] + warn) — import still succeeds without Blob.
 */
import { put } from "@vercel/blob";

import type { UnitPhoto } from "@/lib/db/schema";

/** Blob key prefix; groups rehosted listing photos under one folder. */
const REHOST_PATH_PREFIX = "unit-photos";

/**
 * Filename characters kept verbatim in a blob key. Duplicated (not imported)
 * from app/api/uploads/route.ts on purpose: a lib module must not depend on a
 * route handler, and two uses do not yet justify a shared helper.
 */
const SAFE_KEY_SEGMENT_PATTERN = /[^A-Za-z0-9._-]+/g;

/** Cap on the retained filename portion of a blob key. */
const MAX_FILENAME_LENGTH = 64;

const FALLBACK_FILENAME = "photo";

/** Strips path separators and exotic characters from an untrusted key segment. */
function safeKeySegment(value: string, fallback: string): string {
  const cleaned = value
    .replace(SAFE_KEY_SEGMENT_PATTERN, "-")
    .replace(/^[.-]+/, "")
    .slice(0, MAX_FILENAME_LENGTH);
  return cleaned || fallback;
}

/** The trailing path segment of a URL, used as the retained filename portion. */
function filenameFromUrl(sourceUrl: string): string {
  try {
    const { pathname } = new URL(sourceUrl);
    const last = pathname.split("/").filter(Boolean).pop();
    return last ?? FALLBACK_FILENAME;
  } catch {
    return FALLBACK_FILENAME;
  }
}

/**
 * Rehost `sourceUrls` into Vercel Blob under `unit-photos/<unitRef>/…`,
 * returning one {@link UnitPhoto} per successfully rehosted image.
 *
 * Returns `[]` (and warns) when `BLOB_READ_WRITE_TOKEN` is unset — the Blob SDK
 * reads that token from the environment, and it is NOT provisioned yet, so an
 * import must still succeed without it. `unitRef` is the file's stable unit slug
 * (sanitized here — it is untrusted input) and only shapes the blob key.
 */
export async function rehostPhotos(
  sourceUrls: string[],
  unitRef: string,
): Promise<UnitPhoto[]> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    console.warn(
      `[rehostPhotos] BLOB_READ_WRITE_TOKEN is unset; skipping rehost of ` +
        `${sourceUrls.length} photo(s) for unit "${unitRef}" (import continues).`,
    );
    return [];
  }

  const refSegment = safeKeySegment(unitRef, "unit");
  const photos: UnitPhoto[] = [];

  for (const sourceUrl of sourceUrls) {
    try {
      const response = await fetch(sourceUrl);
      if (!response.ok) {
        console.warn(
          `[rehostPhotos] source ${sourceUrl} returned HTTP ${response.status}; skipping.`,
        );
        continue;
      }
      const contentType = response.headers.get("content-type") ?? undefined;
      const blob = await response.blob();
      const filename = safeKeySegment(
        filenameFromUrl(sourceUrl),
        FALLBACK_FILENAME,
      );
      const pathname = `${REHOST_PATH_PREFIX}/${refSegment}/${crypto.randomUUID()}-${filename}`;
      const stored = await put(pathname, blob, {
        access: "public",
        contentType,
        addRandomSuffix: false,
      });
      photos.push({ url: stored.url });
    } catch (error) {
      console.warn(`[rehostPhotos] failed to rehost ${sourceUrl}; skipping.`, error);
    }
  }

  return photos;
}

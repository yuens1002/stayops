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
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";

import { put } from "@vercel/blob";

import type { UnitPhoto } from "@/lib/db/schema";

/** Blob key prefix; groups rehosted listing photos under one folder. */
const REHOST_PATH_PREFIX = "unit-photos";

/** contentType by image extension for local-file rehosting. */
const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  ".avif": "image/avif",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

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

/**
 * Rehost LOCAL image files into Vercel Blob, content-addressed and deduplicated.
 *
 * Each file's bytes are SHA-256 hashed and stored at `unit-photos/<hash>.<ext>`
 * (no random suffix), so identical content maps to one Blob object no matter how
 * many unit folders contain a copy — the owner's photo set duplicates a shared
 * shot across every room that shows it, and this collapses those to a single
 * upload + a shared URL. `cache` is a caller-owned hash→URL map spanning the
 * whole import run, so a shared photo uploads exactly once across all units.
 *
 * Returns `[]` (and warns) when `BLOB_READ_WRITE_TOKEN` is unset. Best-effort:
 * an unreadable/failed file is skipped, not fatal.
 */
export async function rehostLocalPhotos(
  files: string[],
  cache: Map<string, string>,
): Promise<UnitPhoto[]> {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    console.warn(
      `[rehostLocalPhotos] BLOB_READ_WRITE_TOKEN is unset; skipping ` +
        `${files.length} local photo(s) (import continues).`,
    );
    return [];
  }

  const photos: UnitPhoto[] = [];
  const seenInThisUnit = new Set<string>();

  for (const file of files) {
    try {
      const bytes = await readFile(file);
      const hash = createHash("sha256").update(bytes).digest("hex");
      if (seenInThisUnit.has(hash)) continue; // same content twice in one folder
      seenInThisUnit.add(hash);

      let url = cache.get(hash);
      if (!url) {
        const ext = extname(file).toLowerCase();
        const pathname = `${REHOST_PATH_PREFIX}/${hash}${ext}`;
        const stored = await put(pathname, bytes, {
          access: "public",
          contentType: CONTENT_TYPE_BY_EXT[ext],
          addRandomSuffix: false,
        });
        url = stored.url;
        cache.set(hash, url);
      }
      photos.push({ url, alt: basename(file) });
    } catch (error) {
      console.warn(`[rehostLocalPhotos] failed to rehost ${file}; skipping.`, error);
    }
  }

  return photos;
}

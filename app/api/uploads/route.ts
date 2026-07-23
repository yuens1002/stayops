/**
 * Upload endpoint — Track B / D9 (AC-FN-10), implementing
 * `lib/uploads/contract.ts` (frozen T1 contract).
 *
 * `POST /api/uploads` — `multipart/form-data` with the binary under the
 * contract's file field. Binaries never travel over the agent tool transport:
 * the web app uploads here (contractor checklist photo evidence via
 * getUserMedia, PLAN.md) and passes the returned reference into a tool call.
 *
 * Enforcement, in contract order: caller resolution (Clerk session OR a D5
 * token — every surface that can attach evidence), then mime type, then size.
 * Node runtime for Neon-backed token verification and the Blob SDK.
 */
import { put } from "@vercel/blob";

import { resolveAnyCaller } from "@/lib/agent/caller";
import {
  UPLOAD_ACCEPTED_MIME_TYPES,
  UPLOAD_FILE_FIELD,
  UPLOAD_MAX_BYTES,
  type UploadAcceptedMimeType,
  type UploadErrorCode,
  type UploadErrorResponse,
  type UploadResponse,
} from "@/lib/uploads/contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Blob key prefix; the upload id keeps keys unique without a random suffix. */
const UPLOAD_PATH_PREFIX = "uploads";

/** Filename characters kept verbatim in the blob key. */
const SAFE_FILENAME_PATTERN = /[^A-Za-z0-9._-]+/g;

/** Cap on the retained original filename portion of a blob key. */
const MAX_FILENAME_LENGTH = 64;

const FALLBACK_FILENAME = "upload";

function uploadError(
  status: number,
  code: UploadErrorCode,
  message: string,
): Response {
  const body: UploadErrorResponse = { error: { code, message } };
  return Response.json(body, { status });
}

function isAcceptedMimeType(value: string): value is UploadAcceptedMimeType {
  return (UPLOAD_ACCEPTED_MIME_TYPES as readonly string[]).includes(value);
}

/** Strips path separators and exotic characters from a client-supplied name. */
function safeFilename(name: string): string {
  const cleaned = name
    .replace(SAFE_FILENAME_PATTERN, "-")
    .replace(/^[.-]+/, "")
    .slice(0, MAX_FILENAME_LENGTH);
  return cleaned || FALLBACK_FILENAME;
}

export async function POST(request: Request): Promise<Response> {
  const caller = await resolveAnyCaller(request);
  if (!caller.ok) {
    return uploadError(caller.status, "unauthorized", caller.message);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return uploadError(
      400,
      "invalid_request",
      "Expected a multipart/form-data body.",
    );
  }

  const file = form.get(UPLOAD_FILE_FIELD);
  if (!(file instanceof File)) {
    return uploadError(
      400,
      "invalid_request",
      `Missing the ${JSON.stringify(UPLOAD_FILE_FIELD)} file field.`,
    );
  }

  if (!isAcceptedMimeType(file.type)) {
    return uploadError(
      415,
      "unsupported_media_type",
      `${file.type || "unknown"} is not an accepted image type (${UPLOAD_ACCEPTED_MIME_TYPES.join(", ")}).`,
    );
  }

  if (file.size > UPLOAD_MAX_BYTES) {
    return uploadError(
      413,
      "payload_too_large",
      `File is ${file.size} bytes; the maximum is ${UPLOAD_MAX_BYTES}.`,
    );
  }

  // The Blob SDK reads this token from the environment; without it every write
  // fails, so say so plainly instead of surfacing an SDK error to a contractor
  // mid-checklist (local dev without a Blob store provisioned).
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return uploadError(
      503,
      "upload_failed",
      "Blob storage is not configured (BLOB_READ_WRITE_TOKEN is unset).",
    );
  }

  const uploadId = crypto.randomUUID();
  const pathname = `${UPLOAD_PATH_PREFIX}/${uploadId}-${safeFilename(file.name)}`;

  try {
    const blob = await put(pathname, file, {
      access: "public",
      contentType: file.type,
      addRandomSuffix: false,
    });
    const body: UploadResponse = { uploadId, url: blob.url };
    return Response.json(body, { status: 200 });
  } catch (error) {
    console.error("[uploads] blob write failed", error);
    return uploadError(502, "upload_failed", "Storing the upload failed.");
  }
}

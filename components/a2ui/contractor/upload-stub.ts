/**
 * Photo-upload STUB + swap point — Track F / D4.
 *
 * Contractor spec §4: binaries never travel over the agent tool transport —
 * the web app uploads and the agent receives a *reference*. Track F ships zero
 * backend, so the capture flow uploads through this stub, which honours the
 * frozen endpoint contract in `lib/uploads/contract.ts` (accepted mime types,
 * max bytes, `UploadResponse` shape) and hands back a local object URL.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * SWAP POINT (Track B5 / M2): replace the body of `uploadPhoto` with the real
 * `POST /api/uploads` multipart call. Nothing else changes — callers depend
 * only on the `PhotoUploader` signature and `UploadResponse`, both frozen:
 *
 *   const body = new FormData();
 *   body.append(UPLOAD_FILE_FIELD, file);
 *   const res = await fetch("/api/uploads", { method: "POST", body });
 *   // → UploadResponse | UploadErrorResponse
 *
 * The validation below mirrors what the endpoint enforces server-side, so the
 * capture UI already exercises the real failure modes before B5 lands.
 * ─────────────────────────────────────────────────────────────────────────
 */
import {
  UPLOAD_ACCEPTED_MIME_TYPES,
  UPLOAD_MAX_BYTES,
  type UploadAcceptedMimeType,
  type UploadErrorCode,
  type UploadResponse,
} from "@/lib/uploads/contract";

/** The one dependency the capture UI has on uploading. */
export type PhotoUploader = (file: File) => Promise<UploadResponse>;

/** Thrown for any non-2xx-equivalent result; carries the contract's code. */
export class PhotoUploadError extends Error {
  constructor(
    readonly code: UploadErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PhotoUploadError";
  }
}

function isAcceptedMimeType(type: string): type is UploadAcceptedMimeType {
  return (UPLOAD_ACCEPTED_MIME_TYPES as readonly string[]).includes(type);
}

/** `accept` attribute for the gallery-pick fallback input. */
export const UPLOAD_ACCEPT_ATTRIBUTE = UPLOAD_ACCEPTED_MIME_TYPES.join(",");

/** Human-readable accepted-types list for capture-flow error copy. */
export const ACCEPTED_IMAGE_TYPES_LABEL = UPLOAD_ACCEPTED_MIME_TYPES.map(
  (type) => type.replace("image/", "").toUpperCase(),
).join(", ");

let stubUploadCount = 0;

/**
 * Stub implementation of the upload endpoint: validates against the frozen
 * contract, then returns an object URL for the in-page photo strip. Object
 * URLs live as long as the document — acceptable for a fixture-only track;
 * B5's response returns a real Blob URL instead.
 */
export const uploadPhoto: PhotoUploader = async (file) => {
  if (!isAcceptedMimeType(file.type)) {
    throw new PhotoUploadError(
      "unsupported_media_type",
      `That file type isn't accepted. Use ${ACCEPTED_IMAGE_TYPES_LABEL}.`,
    );
  }
  if (file.size > UPLOAD_MAX_BYTES) {
    throw new PhotoUploadError(
      "payload_too_large",
      `That photo is too large (max ${Math.floor(UPLOAD_MAX_BYTES / (1024 * 1024))} MB).`,
    );
  }
  stubUploadCount += 1;
  return {
    uploadId: `stub-upload-${stubUploadCount}`,
    url: URL.createObjectURL(file),
  };
};

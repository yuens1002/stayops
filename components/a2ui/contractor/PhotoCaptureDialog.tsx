"use client";

/**
 * In-page camera capture — Track F / D4 (contractor spec §4, §5.3).
 *
 * **Hard project constraint:** capture MUST use `getUserMedia` (live stream +
 * shutter + retake), NOT `<input capture>` — the input-capture camera trigger
 * is unreliable on Android 14/15 Chrome and this is the photo-evidence gate.
 * A plain gallery `<input type="file">` (deliberately WITHOUT the `capture`
 * attribute) stays available as the fallback.
 *
 * Degradation, not crashes: where `navigator.mediaDevices.getUserMedia` is
 * missing (jsdom, SSR, insecure origins, some desktops) or permission is
 * denied, the dialog renders an explanatory state plus the gallery picker.
 * Nothing touches `navigator` during the outer component's render, so the
 * component is safe under `renderToStaticMarkup` and in the D8 test
 * environment.
 *
 * Uploads go through `./upload-stub` — see its SWAP POINT comment for the B5
 * `POST /api/uploads` replacement.
 */
import { useEffect, useRef, useState } from "react";
import { CameraIcon, ImageIcon, RotateCcwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

import {
  PhotoUploadError,
  UPLOAD_ACCEPT_ATTRIBUTE,
  uploadPhoto,
} from "./upload-stub";

type CapturePhase =
  /** Asking for the camera. */
  | "starting"
  /** Live preview, shutter armed. */
  | "streaming"
  /** No `getUserMedia` in this browser/context — gallery fallback only. */
  | "unsupported"
  /** Camera present but permission denied or unavailable. */
  | "denied"
  /** A frame (or picked file) is staged for confirm/retake. */
  | "preview"
  /** Upload in flight. */
  | "uploading";

const CAPTURE_FAILED_MESSAGE =
  "This browser couldn't capture the frame. Pick a photo instead.";

function cameraApi(): MediaDevices | undefined {
  if (typeof navigator === "undefined") return undefined;
  return typeof navigator.mediaDevices?.getUserMedia === "function"
    ? navigator.mediaDevices
    : undefined;
}

/**
 * The stateful half. Radix mounts dialog content only while the dialog is
 * open, so every capture starts from a clean slate and the camera stream is
 * released when this unmounts — no open/close state resetting required.
 */
function CaptureBody({
  stepLabel,
  onCaptured,
}: {
  stepLabel: string;
  onCaptured: (url: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  // Camera support is decided once, at mount, and only on the client: this
  // subtree never renders on the server (see the component doc above).
  const [phase, setPhase] = useState<CapturePhase>(() =>
    cameraApi() ? "starting" : "unsupported",
  );
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [stagedFile, setStagedFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const mediaDevices = cameraApi();
    // No camera API: the initial phase is already "unsupported".
    if (!mediaDevices) return;

    let cancelled = false;
    mediaDevices
      .getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setPhase("streaming");
      })
      .catch(() => {
        if (!cancelled) setPhase("denied");
      });

    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, []);

  // Object URLs outlive the component unless revoked; ref-only so unmount does
  // no state work.
  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    },
    [],
  );

  function stageFile(file: File) {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    const url = URL.createObjectURL(file);
    previewUrlRef.current = url;
    setPreviewUrl(url);
    setStagedFile(file);
    setError(null);
    setPhase("preview");
  }

  function handleShutter() {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1080;
    canvas.height = video.videoHeight || 1440;
    const context = canvas.getContext("2d");
    if (!context) {
      setError(CAPTURE_FAILED_MESSAGE);
      return;
    }
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setError(CAPTURE_FAILED_MESSAGE);
          return;
        }
        stageFile(
          new File([blob], `capture-${Date.now()}.jpg`, { type: "image/jpeg" }),
        );
      },
      "image/jpeg",
      0.9,
    );
  }

  function handleRetake() {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewUrl(null);
    setStagedFile(null);
    setError(null);
    setPhase(streamRef.current ? "streaming" : "unsupported");
  }

  async function handleConfirm() {
    if (!stagedFile) return;
    setPhase("uploading");
    setError(null);
    try {
      const uploaded = await uploadPhoto(stagedFile);
      onCaptured(uploaded.url);
    } catch (uploadError) {
      setError(
        uploadError instanceof PhotoUploadError
          ? uploadError.message
          : "That photo didn't upload. Try again.",
      );
      setPhase("preview");
    }
  }

  const cameraUnavailable = phase === "unsupported" || phase === "denied";
  const staged = phase === "preview" || phase === "uploading";

  return (
    <>
      <DialogHeader>
        <DialogTitle>Add a photo</DialogTitle>
        <DialogDescription className="font-serif">{stepLabel}</DialogDescription>
      </DialogHeader>

      <div className="relative overflow-hidden rounded-lg bg-ink/90">
        {previewUrl ? (
          // Object URL from getUserMedia/gallery pick — next/image supports
          // neither `blob:` sources nor unconfigured remote hosts.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={previewUrl}
            alt="Captured photo, pending upload"
            className="max-h-[50vh] w-full object-contain"
          />
        ) : null}
        {/* Kept mounted whenever a stream is possible so the ref exists by the
            time getUserMedia resolves. */}
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          className={cn(
            "max-h-[50vh] w-full object-contain",
            (previewUrl || cameraUnavailable) && "hidden",
          )}
        />
        {phase === "starting" ? (
          <p className="p-6 text-center text-sm text-surface-paper">
            Starting the camera…
          </p>
        ) : null}
        {cameraUnavailable ? (
          <p
            data-testid="photo-capture-fallback"
            className="p-6 text-center font-serif text-sm text-surface-paper"
          >
            {phase === "denied"
              ? "The camera isn't available — allow camera access, or pick a photo from your gallery."
              : "This browser can't open the camera here. Pick a photo from your gallery instead."}
          </p>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <label className="flex cursor-pointer items-center justify-center gap-1.5 text-sm text-muted-foreground underline-offset-4 hover:underline">
        <ImageIcon className="size-4" />
        Pick from gallery
        {/* No `capture` attribute on purpose (contractor spec §4). */}
        <input
          type="file"
          accept={UPLOAD_ACCEPT_ATTRIBUTE}
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) stageFile(file);
            event.target.value = "";
          }}
        />
      </label>

      <DialogFooter>
        {staged ? (
          <>
            <Button
              variant="outline"
              onClick={handleRetake}
              disabled={phase === "uploading"}
            >
              <RotateCcwIcon data-icon="inline-start" />
              Retake
            </Button>
            <Button onClick={handleConfirm} disabled={phase === "uploading"}>
              {phase === "uploading" ? "Uploading…" : "Use this photo"}
            </Button>
          </>
        ) : (
          <Button onClick={handleShutter} disabled={phase !== "streaming"}>
            <CameraIcon data-icon="inline-start" />
            Take photo
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

export type PhotoCaptureDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Step this photo is evidence for — shown in the dialog description. */
  stepLabel: string;
  /** Receives the uploaded photo's URL (`UploadResponse.url`). */
  onCaptured: (url: string) => void;
};

export function PhotoCaptureDialog({
  open,
  onOpenChange,
  stepLabel,
  onCaptured,
}: PhotoCaptureDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="photo-capture-dialog"
        className="max-w-[calc(100%-2rem)] sm:max-w-sm"
      >
        <CaptureBody
          stepLabel={stepLabel}
          onCaptured={(url) => {
            onCaptured(url);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

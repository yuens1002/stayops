"use client";

/**
 * Checklist photo strip — Track F / D4 (contractor spec §5.2–§5.3, §8).
 *
 * §8 anatomy: 44×44 thumbs at 8px radius — a dashed-accent **example** thumb
 * with an "EX" badge (owner-provided reference, tap → lightbox), uploaded
 * thumbs with an × delete, and a dashed "+" add tile that opens the
 * getUserMedia capture dialog. Read-only mode (submitted/approved/paid) drops
 * the add tile and the deletes and keeps the lightbox.
 *
 * `<img>` rather than `next/image` throughout: sources are arbitrary upload
 * hosts on the wire and `blob:` object URLs after a local capture — neither is
 * addressable by the image optimizer without per-host config.
 */
import { useState } from "react";
import { PlusIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

import { PhotoCaptureDialog } from "./PhotoCaptureDialog";

type StripPhoto = { url: string; isExample: boolean };

export type StepPhotoStripProps = {
  stepLabel: string;
  examplePhotoUrl?: string;
  photoUrls: string[];
  readOnly: boolean;
  onAdd: (url: string) => void;
  onRemove: (url: string) => void;
};

export function StepPhotoStrip({
  stepLabel,
  examplePhotoUrl,
  photoUrls,
  readOnly,
  onAdd,
  onRemove,
}: StepPhotoStripProps) {
  const [captureOpen, setCaptureOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const photos: StripPhoto[] = [
    ...(examplePhotoUrl ? [{ url: examplePhotoUrl, isExample: true }] : []),
    ...photoUrls.map((url) => ({ url, isExample: false })),
  ];
  const lightboxPhoto =
    lightboxIndex === null ? undefined : photos[lightboxIndex];

  function step(delta: number) {
    setLightboxIndex((current) =>
      current === null
        ? current
        : (current + delta + photos.length) % photos.length,
    );
  }

  return (
    <div className="mt-2" data-testid="step-photo-strip">
      <ul className="flex flex-wrap items-center gap-2">
        {photos.map((photo, index) => (
          <li key={photo.url} className="relative">
            <button
              type="button"
              onClick={() => setLightboxIndex(index)}
              aria-label={
                photo.isExample
                  ? `Example photo for ${stepLabel}`
                  : `Photo ${index + 1 - (examplePhotoUrl ? 1 : 0)} for ${stepLabel}`
              }
              className={
                photo.isExample
                  ? "block size-11 overflow-hidden rounded-md border-2 border-dashed border-primary bg-accent-tint"
                  : "block size-11 overflow-hidden rounded-md ring-1 ring-card-border"
              }
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={photo.url}
                alt=""
                className="size-full object-cover"
                loading="lazy"
              />
            </button>
            {photo.isExample ? (
              <span className="pointer-events-none absolute -bottom-1 left-1/2 -translate-x-1/2 rounded-sm bg-primary px-1 font-heading text-[9px] leading-tight font-bold text-primary-foreground">
                EX
              </span>
            ) : null}
            {!photo.isExample && !readOnly ? (
              <button
                type="button"
                onClick={() => onRemove(photo.url)}
                aria-label={`Remove photo from ${stepLabel}`}
                className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-ink text-surface-card"
              >
                <XIcon className="size-3" />
              </button>
            ) : null}
          </li>
        ))}

        {readOnly ? null : (
          <li>
            <button
              type="button"
              data-testid="step-add-photo"
              onClick={() => setCaptureOpen(true)}
              aria-label={`Add a photo for ${stepLabel}`}
              className="flex size-11 items-center justify-center rounded-md border-2 border-dashed border-input text-muted-foreground hover:border-primary hover:text-primary"
            >
              <PlusIcon className="size-4" />
            </button>
          </li>
        )}
      </ul>

      {readOnly ? null : (
        <PhotoCaptureDialog
          open={captureOpen}
          onOpenChange={setCaptureOpen}
          stepLabel={stepLabel}
          onCaptured={onAdd}
        />
      )}

      <Dialog
        open={lightboxIndex !== null}
        onOpenChange={(open) => {
          if (!open) setLightboxIndex(null);
        }}
      >
        <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {lightboxPhoto?.isExample ? "Example photo" : "Photo"}
            </DialogTitle>
          </DialogHeader>
          {lightboxPhoto ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxPhoto.url}
                alt={
                  lightboxPhoto.isExample
                    ? `Owner's example photo for ${stepLabel}`
                    : `Photo evidence for ${stepLabel}`
                }
                className="max-h-[60vh] w-full rounded-lg object-contain"
              />
              {photos.length > 1 ? (
                <div className="flex items-center justify-between">
                  <Button variant="ghost" onClick={() => step(-1)}>
                    Previous
                  </Button>
                  <span className="font-mono text-xs text-muted-foreground">
                    {(lightboxIndex ?? 0) + 1} of {photos.length}
                  </span>
                  <Button variant="ghost" onClick={() => step(1)}>
                    Next
                  </Button>
                </div>
              ) : null}
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

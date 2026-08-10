/**
 * `PhotoGrid` — responsive thumbnail grid of listing photos.
 *
 * Extracted from `ReservationDetailCard` (guest spec §5.1 "Photos" tab) when the
 * owner property-detail `OwnerUnitCard` became a second consumer: the guest card
 * and the owner card must render a unit's photo strip identically, so the markup
 * lives in one place. Images are absolute URLs on arbitrary hosts, so they render
 * `unoptimized` (the Next optimizer is skipped, no `images.remotePatterns` entry
 * needed); the muted square stays visible while — or if — a photo never loads.
 */
import Image from "next/image";

export function PhotoGrid({ photos, alt }: { photos: string[]; alt: string }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      {photos.map((photo, index) => (
        <div
          key={photo}
          className="relative aspect-square overflow-hidden rounded-md bg-muted"
        >
          <Image
            src={photo}
            alt={`${alt} — photo ${index + 1}`}
            fill
            unoptimized
            sizes="120px"
            className="object-cover"
          />
        </div>
      ))}
    </div>
  );
}

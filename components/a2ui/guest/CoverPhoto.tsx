/**
 * Guest-card cover media — Track F / D3.
 *
 * Card-topping photo with an optional floating status pill (guest spec §5.1:
 * "cover photo with floating status pill"). Images come from the catalog as
 * absolute URLs on arbitrary hosts, so they render `unoptimized` — the Next
 * image optimizer is skipped and no `images.remotePatterns` entry is needed.
 * The muted frame stays visible while (or if) the photo never loads, so the
 * card never collapses.
 */
import Image from "next/image";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export function CoverPhoto({
  src,
  alt,
  aspectClassName = "aspect-16/9",
  overlay,
}: {
  src: string;
  alt: string;
  /** Tailwind aspect utility — detail cards run taller than summary cards. */
  aspectClassName?: string;
  /** Floating chrome (status pill) pinned to the top-right of the frame. */
  overlay?: ReactNode;
}) {
  return (
    <div className={cn("relative w-full bg-muted", aspectClassName)}>
      <Image
        src={src}
        alt={alt}
        fill
        unoptimized
        sizes="(max-width: 640px) 100vw, 480px"
        className="object-cover"
      />
      {overlay ? (
        <div className="absolute top-3 right-3 flex items-center gap-2">
          {overlay}
        </div>
      ) : null}
    </div>
  );
}

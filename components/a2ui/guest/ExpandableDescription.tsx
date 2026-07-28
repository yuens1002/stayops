"use client";

/**
 * Listing description with a "More" / "Less" expander — guest spec §5.1
 * (Design Pass D6 / AC-UI-6).
 *
 * Serif prose (typography rule) clamped to three lines; the toggle only appears
 * when the text actually overflows the clamp (measured after mount), so short
 * descriptions render clean with no dead control. Client component: the clamp
 * state is interactive.
 */
import { useEffect, useRef, useState } from "react";

export function ExpandableDescription({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  const [clampable, setClampable] = useState(false);
  const ref = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measured while collapsed: a clamped paragraph overflows its clientHeight.
    setClampable(el.scrollHeight > el.clientHeight + 1);
  }, [text]);

  return (
    <div className="flex flex-col items-start gap-1">
      <p
        ref={ref}
        className={`font-prose text-sm text-muted-foreground ${
          expanded ? "" : "line-clamp-3"
        }`}
      >
        {text}
      </p>
      {clampable ? (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          className="text-xs font-medium text-accent-strong"
        >
          {expanded ? "Less" : "More"}
        </button>
      ) : null}
    </div>
  );
}

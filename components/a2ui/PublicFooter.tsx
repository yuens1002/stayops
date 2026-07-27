/**
 * `<PublicFooter />` — the shared footer for the tokenized public landing pages
 * (Iteration 2A, D8).
 *
 * Info links (About · Contact · Terms & privacy) plus the copyright + platform
 * credit line. The legal/info pages themselves are out of scope this iteration,
 * so the links are inert designed-in affordances.
 *
 * Server component — no interactivity.
 */
const INFO_LINKS = ["About", "Contact", "Terms & privacy"] as const;

export function PublicFooter() {
  return (
    <footer className="shrink-0 px-4 pt-2 pb-4 text-center">
      <div className="mb-1.5 flex justify-center gap-4">
        {INFO_LINKS.map((label) => (
          <button
            key={label}
            type="button"
            disabled
            className="font-heading text-[0.7rem] font-semibold text-muted-foreground"
          >
            {label}
          </button>
        ))}
      </div>
      <p className="font-heading text-[0.65rem] text-muted-foreground">
        © 2026 StayOps, Inc. · Powered by RentRunner
      </p>
    </footer>
  );
}

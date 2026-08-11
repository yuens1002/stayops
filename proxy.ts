import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

// Next 16 file convention: proxy.ts replaces the deprecated middleware.ts.
// Clerk runs on every non-static request; route protection is opt-in per
// route group ((app) is Clerk-gated, (public) is token-gated — see PLAN.md).
//
// M1 (owner surface live): the `(app)` owner routes are now hard-gated —
// `clerkMiddleware` attaches auth on every matched request (so `auth()`
// resolves in caller.ts / ownerRef.ts) and additionally calls
// `auth.protect()` for the owner routes, redirecting an unauthenticated
// document request to `/sign-in`. Everything else stays public here: the
// sign-in page, the token surfaces (`/g/*`, `/wo/*` — token-gated in the
// route/handler), `/api/*` (the agent + upload endpoints self-authenticate
// via caller.ts and must 401, not 404-via-protect), and `/dev/*`.
//
// The key-gate below stays for unprovisioned environments (CI, `next build`
// without Clerk secrets): there we pass through untouched rather than
// construct a middleware that would throw at request time. When keys ARE
// set (the M1 default), the protecting handler runs.

// The owner `(app)` group routes. Route groups add no URL segment, so these
// are the real paths — `/` (dashboard) exact plus the four owner sections and
// their subpaths. Matches must stay in lockstep with app/(app)/*.
const isOwnerRoute = createRouteMatcher([
  "/",
  "/properties(.*)",
  "/calendar(.*)",
  "/jobs(.*)",
  "/messages(.*)",
]);

const clerkKeysProvisioned =
  Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY) &&
  Boolean(process.env.CLERK_SECRET_KEY);

export default clerkKeysProvisioned
  ? clerkMiddleware(
      async (auth, request) => {
        if (isOwnerRoute(request)) await auth.protect();
      },
      // Where `auth.protect()` sends an unauthenticated document request.
      // The middleware resolves its sign-in URL from these options (or the
      // NEXT_PUBLIC_CLERK_SIGN_IN_URL env var) — NOT from the ClerkProvider
      // React prop — so it must be set here to land on our local page.
      { signInUrl: "/sign-in" },
    )
  : () => NextResponse.next();

export const config = {
  matcher: [
    // Skip Next.js internals and all static files
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes
    "/(api|trpc)(.*)",
  ],
};

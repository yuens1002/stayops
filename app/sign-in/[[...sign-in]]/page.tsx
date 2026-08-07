/**
 * Owner sign-in — M1 / D1.
 *
 * Clerk's prebuilt `<SignIn />` mounted on an optional catch-all so Clerk can
 * own its own sub-routes (SSO callback, factor-two, verification) under
 * `/sign-in/*`. Lives OUTSIDE the `(app)` route group on purpose: no owner
 * chrome (nav / agent FAB / sheet) around the auth form, and — being public —
 * it is excluded from the `proxy.ts` owner-route matcher so an unauthenticated
 * visitor can actually reach it. `proxy.ts` sets `signInUrl: "/sign-in"`, so
 * `auth.protect()` redirects unauthenticated owner-route requests here.
 */
import type { Metadata } from "next";
import { SignIn } from "@clerk/nextjs";

export const metadata: Metadata = {
  title: "Sign in — StayOps",
};

export default function SignInPage() {
  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <SignIn />
    </main>
  );
}

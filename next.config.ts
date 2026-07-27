import type { NextConfig } from "next";

/**
 * Dev-only routes (`app/dev/**`) use the `.dev.tsx` page extension, which is
 * only registered as a routable extension OUTSIDE production. In a production
 * build those files are not recognized as pages, so `/dev/theme` and
 * `/dev/fixtures` are physically excluded from the route manifest — not merely
 * 404'd at runtime. Verified via `next build`'s printed route list.
 */
const devPageExtensions = ["dev.tsx", "dev.ts"];
const basePageExtensions = ["tsx", "ts", "jsx", "js"];

const nextConfig: NextConfig = {
  pageExtensions:
    process.env.NODE_ENV === "production"
      ? basePageExtensions
      : [...devPageExtensions, ...basePageExtensions],
};

export default nextConfig;

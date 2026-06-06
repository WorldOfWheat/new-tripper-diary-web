import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Production static asset caching: _next/static assets get Cache-Control: immutable
  // This is the default for next start but we explicitly configure it
  assetPrefix: undefined,

  // Enable compression for production builds
  compress: true,

  // Generate .next/static with hashed filenames for aggressive caching
  // (already default in Next.js production builds)
};

export default nextConfig;
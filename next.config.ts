import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Production static asset caching: _next/static assets get Cache-Control: immutable
  // This is the default for next start but we explicitly configure it
  assetPrefix: undefined,

  // Enable compression for production builds
  compress: true,

  // Generate .next/static with hashed filenames for aggressive caching
  // (already default in Next.js production builds)

  // Security HTTP headers
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-XSS-Protection", value: "1; mode=block" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;

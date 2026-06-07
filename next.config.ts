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
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
    const apiOrigin = new URL(apiUrl).origin;
    const s3Endpoint = process.env.NEXT_PUBLIC_S3_ENDPOINT || "";
    const s3Domain = s3Endpoint ? new URL(s3Endpoint).host : "*.s3.amazonaws.com";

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
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              // Next.js needs unsafe-inline/unsafe-eval for hydration and dev HMR
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline'",
              // Allow images from S3 (presigned URLs), blob/data for previews
              `img-src 'self' data: blob: https://${s3Domain}`,
              // Allow API calls to our API server and S3 presigned URLs
              `connect-src 'self' ${apiOrigin} https://${s3Domain}`,
              // Block everything else
              "frame-src 'none'",
              "object-src 'none'",
              "base-uri 'none'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;

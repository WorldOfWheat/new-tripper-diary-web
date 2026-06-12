import type { NextConfig } from "next";
import { execSync } from "child_process";

// Print backend endpoint on startup
const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
// Capture git commit hash at build time so it can be displayed in the UI
const GIT_HASH = execSync("git rev-parse --short HEAD").toString().trim();
console.log(`[Tripper Diary] Backend API endpoint: ${apiUrl}`);
console.log(`[Tripper Diary] Build commit: ${GIT_HASH}`);

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_GIT_HASH: GIT_HASH,
  },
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
              // Allow images from any HTTPS source (S3/MinIO/presigned URLs)
              "img-src 'self' data: blob: https:",
              // Allow API calls to our backend + any HTTPS (S3 presigned URLs)
              `connect-src 'self' ${apiOrigin} https:`,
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

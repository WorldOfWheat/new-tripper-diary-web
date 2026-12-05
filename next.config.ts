import type { NextConfig } from "next";
import { execSync } from "child_process";
import fs from "fs";
import path from "path";

// Print backend endpoint on startup.
// NOTE: use API_URL (not NEXT_PUBLIC_API_URL) here because NEXT_PUBLIC_*
// vars are inlined by the compiler at build time, making runtime overrides
// (Docker -e, k8s env) ineffective.
const apiUrl = process.env.API_URL || "";
console.log(`[Tripper Diary] Backend API endpoint: ${apiUrl}`);

// Capture git commit hash at build time so it can be displayed in the UI.
// Gracefully falls back if git is not available (e.g. during Docker build without git).
let GIT_HASH = (process.env.NEXT_PUBLIC_GIT_HASH || "").trim();
if (!GIT_HASH) {
  try {
    GIT_HASH = execSync("git rev-parse --short HEAD").toString().trim();
  } catch {
    try {
      const gitDir = path.join(process.cwd(), ".git");
      const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf-8").trim();
      if (head.startsWith("ref: ")) {
        const ref = head.slice(5);
        GIT_HASH = fs.readFileSync(path.join(gitDir, ref), "utf-8").trim().slice(0, 7);
      }
    } catch {
      GIT_HASH = "unknown";
    }
  }
}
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
    const apiUrl = process.env.API_URL || "";
    const apiPort = apiUrl ? new URL(apiUrl).origin : "";
    // Origin the browser uses for presigned S3/MinIO URLs. Set at build time
    // (e.g. http://localhost:9000 for the local compose stack).
    const s3Origin = process.env.S3_PUBLIC_ORIGIN || "";
    // Next.js needs unsafe-inline for hydration; unsafe-eval is only required
    // by the dev server/HMR. Production keeps wasm-unsafe-eval for libsodium.
    const isDev = process.env.NODE_ENV !== "production";
    const scriptSrc = isDev
      ? "'self' 'unsafe-inline' 'unsafe-eval'"
      : "'self' 'unsafe-inline' 'wasm-unsafe-eval'";
    const connectSrc = [
      "'self'",
      apiPort,
      s3Origin,
      isDev ? "http://localhost:8000" : "",
      // Presigned S3/MinIO URLs live on an origin chosen at deploy time.
      "https:",
    ]
      .filter(Boolean)
      .join(" ");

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
              `script-src ${scriptSrc}`,
              "style-src 'self' 'unsafe-inline'",
              // Allow images from any HTTPS source (S3/MinIO/presigned URLs)
              "img-src 'self' data: blob: https:",
              // Allow API calls to our backend + HTTPS (S3 presigned URLs)
              `connect-src ${connectSrc}`,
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
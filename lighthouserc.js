/* eslint-disable @typescript-eslint/no-require-imports -- Lighthouse CI
 * loads this file as CommonJS, so `require` is required here. */
/**
 * Lighthouse CI configuration — mobile performance & accessibility budget.
 *
 * Run locally:
 *   npm run build && npm start          # in one terminal
 *   npm run lighthouse                  # in another
 *
 * Or let LHCI start the server itself (see `ci.collect.startServerCommand`).
 *
 * The budgets below are deliberately set at "warn" for the metrics most
 * affected by the decorative animations in globals.css (LCP/CLS/TBT) so the
 * suite reports regressions without blocking merges. Tighten to "error"
 * once the animation work lands.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

/**
 * Resolve a Chrome binary for Lighthouse.
 *
 * Lighthouse needs a real Chrome/Chromium. Rather than requiring a system
 * install, reuse the Chromium that Playwright already downloaded. This keeps
 * local runs and CI identical and avoids a second browser download.
 */
function resolveChromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;

  const cacheDir =
    process.env.PLAYWRIGHT_BROWSERS_PATH ||
    path.join(os.homedir(), ".cache", "ms-playwright");

  if (!fs.existsSync(cacheDir)) return undefined;

  // Playwright stores builds as chromium-<rev>/chrome-linux64/chrome
  // (older revisions used chrome-linux/chrome).
  const candidates = fs
    .readdirSync(cacheDir)
    .filter((d) => d.startsWith("chromium-"))
    .sort()
    .reverse()
    .flatMap((d) => [
      path.join(cacheDir, d, "chrome-linux64", "chrome"),
      path.join(cacheDir, d, "chrome-linux", "chrome"),
    ]);

  return candidates.find((p) => fs.existsSync(p));
}

const chromePath = resolveChromePath();
if (chromePath) {
  process.env.CHROME_PATH = chromePath;
}

module.exports = {
  ci: {
    collect: {
      // Build + serve the production bundle so numbers are realistic.
      startServerCommand: "npm run start",
      startServerReadyPattern: "Ready in",
      startServerReadyTimeout: 30000,
      url: [
        "http://localhost:3000/",
        "http://localhost:3000/diary",
        "http://localhost:3000/diary/new",
        "http://localhost:3000/friends",
      ],
      numberOfRuns: 3,
      settings: {
        // Mobile form factor — this is the whole point of the run.
        formFactor: "mobile",
        screenEmulation: {
          mobile: true,
          width: 390,
          height: 844,
          deviceScaleFactor: 3,
          disabled: false,
        },
        throttling: {
          // Lighthouse "mobile" preset: slow 4G, 4x CPU slowdown.
          rttMs: 150,
          throughputKbps: 1638.4,
          cpuSlowdownMultiplier: 4,
        },
        // Skip audits that need a real backend session.
        skipAudits: ["is-on-https", "redirects-http"],
        onlyCategories: ["performance", "accessibility", "best-practices"],
      },
    },
    assert: {
      assertions: {
        // ── Category scores ──────────────────────────────────
        "categories:performance": ["warn", { minScore: 0.7 }],
        "categories:accessibility": ["error", { minScore: 0.9 }],
        "categories:best-practices": ["warn", { minScore: 0.85 }],

        // ── Core Web Vitals (mobile) ─────────────────────────
        "largest-contentful-paint": ["warn", { maxNumericValue: 4000 }],
        "cumulative-layout-shift": ["warn", { maxNumericValue: 0.1 }],
        "total-blocking-time": ["warn", { maxNumericValue: 600 }],
        "first-contentful-paint": ["warn", { maxNumericValue: 2500 }],
        "speed-index": ["warn", { maxNumericValue: 4500 }],

        // ── Touch / mobile ergonomics ────────────────────────
        // `target-size` replaced the deprecated `tap-targets` audit in
        // Lighthouse 12. Catches the <44px targets found in Navbar icon
        // buttons and Button size="sm".
        "target-size": ["warn", { minScore: 1 }],
        viewport: ["error", { minScore: 1 }],
        "font-size": ["warn", { minScore: 1 }],

        // ── Accessibility ────────────────────────────────────
        "color-contrast": ["warn", { minScore: 1 }],
        "aria-allowed-attr": ["error", { minScore: 1 }],
        "button-name": ["error", { minScore: 1 }],
        "link-name": ["error", { minScore: 1 }],

        // ── Animation / rendering cost ───────────────────────
        // Non-composited animations are the box-shadow / filter
        // animations in globals.css (pulse-glow, swirl). This audit
        // reports a list, not a score, so it only supports maxLength.
        "non-composited-animations": ["warn", { maxLength: 0 }],
        "uses-long-cache-ttl": ["off", null],
        "unused-javascript": ["warn", { maxLength: 0 }],
      },
    },
    upload: {
      // Store reports locally; swap for a LHCI server or temporary
      // public storage if you want shareable links in CI.
      target: "filesystem",
      outputDir: "./.lighthouseci",
      reportFilenamePattern: "%%PATHNAME%%-%%DATETIME%%.report.%%EXTENSION%%",
    },
  },
};

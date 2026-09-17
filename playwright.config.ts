import { defineConfig, devices } from '@playwright/test';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export default defineConfig({
    testDir: './e2e',
    fullyParallel: false,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 2 : 0,
    workers: 1,
    reporter: 'list',
    use: {
        baseURL: process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
        trace: 'on-first-retry',
    },
    projects: [
        {
            name: 'chromium',
            use: { ...devices['Desktop Chrome'] },
            testIgnore: /responsive\.spec\.ts/,
        },
        // ── Mobile device emulation (RWD) ─────────────────────────────
        // These run the responsive.spec.ts suite against real device
        // profiles (viewport + userAgent + hasTouch + deviceScaleFactor).
        // `hasTouch: true` is what makes hover-only UI fail, which is the
        // whole point of testing on these profiles.
        {
            name: 'mobile-chrome',
            use: { ...devices['Pixel 7'] },
            testMatch: /responsive\.spec\.ts/,
        },
        {
            name: 'mobile-safari',
            use: { ...devices['iPhone 14'] },
            testMatch: /responsive\.spec\.ts/,
        },
        {
            // Narrowest mainstream Android — catches 320-360px overflow.
            name: 'mobile-small',
            use: { ...devices['Galaxy S5'] },
            testMatch: /responsive\.spec\.ts/,
        },
        {
            // Tablet breakpoint (md: 768px boundary).
            name: 'tablet',
            use: { ...devices['iPad Mini'] },
            testMatch: /responsive\.spec\.ts/,
        },
        {
            // Pure API integration tests — no browser needed.
            // These hit the real backend started with ENV=TEST below.
            name: 'api',
            testMatch: /(api|friends)-integration\.spec\.ts/,
        },
    ],
    webServer: [
        {
            // ENV=TEST mounts /api/v1/testing/* so tests can obtain a real
            // session cookie without going through an OAuth provider.
            command:
                'cd ../tripper-diary-server && ENV=TEST uv run uvicorn app.main:app --host 0.0.0.0 --port 8000',
            url: 'http://localhost:8000/health',
            reuseExistingServer: !process.env.CI,
            timeout: 60000,
        },
        {
            command: 'npm run dev',
            url: 'http://localhost:3000',
            reuseExistingServer: !process.env.CI,
            timeout: 30000,
        },
    ],
    metadata: { apiUrl: API_URL },
});

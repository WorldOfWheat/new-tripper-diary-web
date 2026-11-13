import { Page } from '@playwright/test';

export const TEST_USER_EMAIL = 'playwright-test@example.com';

/**
 * Sets up E2E test authentication.
 * Must be called BEFORE page.goto().
 */
export async function setupTestAuth(page: Page) {
    // Set localStorage before any page JS runs
    await page.addInitScript(() => {
        localStorage.setItem('tripper_locale', 'en');
        localStorage.setItem('tripper_test_auth', 'playwright-test@example.com');
        localStorage.setItem('tripper_jwt', 'e2e-test-jwt');
        localStorage.setItem('tripper_user', JSON.stringify({
            userId: 'e2e-test-user',
            displayName: 'playwright-test',
        }));
        const keyHex = '0000000000000000000000000000000000000000000000000000000000000000';
        localStorage.setItem('tripper_fallback_master_key', keyHex);
        const expiresAt = Date.now() + 6000000; // far future
        sessionStorage.setItem('tripper_master_key', JSON.stringify({ hex: keyHex, expiresAt }));
    });

    // Single route handler for all API requests
    await page.route('**/api/v1/**', async (route) => {
        const url = route.request().url();

        // Mock master-key/challenge -> return 200 (already set up)
        if (url.includes('/api/v1/me/master-key/challenge')) {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({
                    challenge_id: 'e2e-mock-challenge',
                    challenge_b64: 'AAAA',
                    created_at: new Date().toISOString(),
                    expires_at: new Date(Date.now() + 3600000).toISOString(),
                    salt_b64: 'AAAA',
                    kdf_m: 1,
                    kdf_t: 1,
                    kdf_p: 1,
                }),
            });
            return;
        }

        // Mock presign-upload -> avoid S3 dependency
        if (url.includes('/api/v1/objects/presign-upload')) {
            const body = JSON.parse(route.request().postData() || '{}');
            const items = body.items || [];
            const now = Date.now();
            const objects = items.map((item: { kind?: string; content_type?: string }, index: number) => ({
                object_id: `e2e-mock-obj-${index}-${now}`,
                kind: item.kind || 'text_json',
                method: 'PUT',
                upload_url: `http://localhost:8000/e2e-mock-upload/${index}`,
                headers: { 'Content-Type': item.content_type || 'application/octet-stream' },
                expires_at: new Date(Date.now() + 3600000).toISOString(),
            }));
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ upload_batch_id: `e2e-batch-${now}`, objects }),
            });
            return;
        }

        // Mock commit
        if (url.includes('/api/v1/objects/commit')) {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ status: 'ok' }),
            });
            return;
        }

        // Otherwise: forward to backend with test auth header
        const headers = {
            ...route.request().headers(),
            'X-Test-Auth-Email': TEST_USER_EMAIL,
        };
        if (route.request().method() === 'GET' || route.request().method() === 'HEAD') {
            delete (headers as Record<string, string>)['content-type'];
        }
        await route.continue({ headers });
    });

    // Also mock the S3 uploads
    await page.route('**/e2e-mock-upload/**', async (route) => {
        await route.fulfill({ status: 200, body: 'OK' });
    });
}
/**
 * Frontend → Backend API integration tests.
 *
 * Unlike `diary-create.spec.ts` (which mocks every /api/v1/** call), these
 * tests hit the REAL backend. The backend is started by playwright.config.ts
 * with ENV=TEST, which mounts /api/v1/testing/login so we can obtain a genuine
 * session cookie without going through an OAuth provider.
 *
 * Run with:  npx playwright test --project=api
 */
import { test, expect, APIRequestContext } from '@playwright/test';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

/** Unique email per test run so repeated runs don't collide. */
function uniqueEmail(prefix: string): string {
    return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@integration.test`;
}

/**
 * Log in via the test-only endpoint. The Playwright request context persists
 * the Set-Cookie headers, so subsequent calls on the same context are
 * authenticated.
 */
async function login(request: APIRequestContext, email: string) {
    const res = await request.post(
        `${API}/api/v1/testing/login?email=${encodeURIComponent(email)}`
    );
    expect(res.status(), 'testing/login should succeed under ENV=TEST').toBe(200);
    return res.json();
}

test.describe('API integration: health & public endpoints', () => {
    test('GET /health returns ok', async ({ request }) => {
        const res = await request.get(`${API}/health`);
        expect(res.status()).toBe(200);
        const body = await res.json();
        expect(body.status).toBe('ok');
        expect(body).toHaveProperty('version');
    });

    test('GET /api/v1/auth/oauth/providers returns provider list', async ({ request }) => {
        const res = await request.get(`${API}/api/v1/auth/oauth/providers`);
        expect(res.status()).toBe(200);
        const body = await res.json();
        expect(Array.isArray(body.providers)).toBe(true);
        expect(body).toHaveProperty('registration_enabled');
    });
});

test.describe('API integration: authentication', () => {
    test('unauthenticated /me returns 401', async ({ request }) => {
        const res = await request.get(`${API}/api/v1/me`);
        expect(res.status()).toBe(401);
    });

    test('testing/login issues a usable session cookie', async ({ request }) => {
        const email = uniqueEmail('login');
        const loginBody = await login(request, email);
        expect(loginBody.email).toBe(email);
        expect(loginBody.user_id).toBeTruthy();

        const me = await request.get(`${API}/api/v1/me`);
        expect(me.status()).toBe(200);
        const meBody = await me.json();
        expect(meBody.user_id).toBe(loginBody.user_id);
        expect(meBody.display_name).toBe(email);
    });

    test('testing/login is idempotent for the same email', async ({ request }) => {
        const email = uniqueEmail('idem');
        const first = await login(request, email);
        const second = await login(request, email);
        expect(second.user_id).toBe(first.user_id);
    });

    test('logout clears the session', async ({ request }) => {
        await login(request, uniqueEmail('logout'));

        const before = await request.get(`${API}/api/v1/me`);
        expect(before.status()).toBe(200);

        const logout = await request.post(`${API}/api/v1/auth/logout`, { data: {} });
        expect([200, 204]).toContain(logout.status());

        const after = await request.get(`${API}/api/v1/me`);
        expect(after.status()).toBe(401);
    });
});

test.describe('API integration: crypto identity & prekeys', () => {
    test('crypto identity round-trips', async ({ request }) => {
        await login(request, uniqueEmail('identity'));

        const payload = {
            identity_version: 1,
            signing_public_key_b64: 'it-signing-public-key',
            key_agreement_public_key_b64: 'it-key-agreement-public-key',
            private_keys_wrapped_by_master: {
                ciphertext_b64: 'it-ciphertext',
                alg: 'XChaCha20-Poly1305',
                nonce_b64: 'it-nonce',
                version: 1,
            },
            device_label: 'integration-test-device',
        };

        const put = await request.put(`${API}/api/v1/me/crypto-identity`, { data: payload });
        expect(put.status()).toBe(200);

        const get = await request.get(`${API}/api/v1/me/crypto-identity`);
        expect(get.status()).toBe(200);
        const body = await get.json();
        expect(body.signing_public_key_b64).toBe(payload.signing_public_key_b64);
        expect(body.key_agreement_public_key_b64).toBe(payload.key_agreement_public_key_b64);
        expect(body.device_label).toBe(payload.device_label);
    });

    test('prekey upload, status and claim flow', async ({ request }) => {
        await login(request, uniqueEmail('prekeys'));

        // Identity is required before prekeys can be claimed.
        await request.put(`${API}/api/v1/me/crypto-identity`, {
            data: {
                identity_version: 1,
                signing_public_key_b64: 'pk-signing',
                key_agreement_public_key_b64: 'pk-agreement',
                private_keys_wrapped_by_master: {
                    ciphertext_b64: 'ct',
                    alg: 'XChaCha20-Poly1305',
                    nonce_b64: 'n',
                    version: 1,
                },
                device_label: 'prekey-device',
            },
        });

        const upload = await request.post(`${API}/api/v1/me/prekeys`, {
            data: {
                identity_version: 1,
                prekeys: [
                    { prekey_id: 1, public_key_b64: 'prekey-one', signature_b64: 'sig-one' },
                    { prekey_id: 2, public_key_b64: 'prekey-two', signature_b64: 'sig-two' },
                ],
            },
        });
        expect(upload.status()).toBe(200);
        expect((await upload.json()).accepted).toBe(2);

        const status = await request.get(`${API}/api/v1/me/prekeys/status`);
        expect(status.status()).toBe(200);
        expect((await status.json()).remaining_one_time_prekeys).toBe(2);

        const me = await request.get(`${API}/api/v1/me`);
        const userId = (await me.json()).user_id;

        const claim = await request.post(`${API}/api/v1/prekeys/claim`, {
            data: { user_id: userId },
        });
        expect(claim.status()).toBe(200);
        const claimBody = await claim.json();
        expect(claimBody.user_id).toBe(userId);
        expect(claimBody.one_time_prekey).toBeTruthy();

        const after = await request.get(`${API}/api/v1/me/prekeys/status`);
        expect((await after.json()).remaining_one_time_prekeys).toBe(1);
    });
});

test.describe('API integration: entries CRUD', () => {
    test('create, read, patch and delete an entry', async ({ request }) => {
        await login(request, uniqueEmail('entries'));

        const createPayload = {
            title: 'Integration Test Entry',
            starred: false,
            occurred_on: '2026-06-06',
            visibility: 'private',
            entry_key_wrapped_by_master: {
                ciphertext_b64: 'entry-key-ct',
                alg: 'XChaCha20-Poly1305',
                nonce_b64: 'entry-key-nonce',
                version: 1,
            },
            payload_manifest_cipher: {
                ciphertext_b64: 'manifest-ct',
                alg: 'XChaCha20-Poly1305',
                nonce_b64: 'manifest-nonce',
                version: 1,
            },
            payload_objects: {
                text_object_id: '00000000-0000-0000-0000-000000000001',
                image_object_ids: [],
            },
        };

        const create = await request.post(`${API}/api/v1/entries`, { data: createPayload });
        expect(create.status()).toBe(200);
        const entryId = (await create.json()).entry_id;
        expect(entryId).toBeTruthy();

        const detail = await request.get(`${API}/api/v1/entries/${entryId}`);
        expect(detail.status()).toBe(200);
        expect((await detail.json()).title).toBe('Integration Test Entry');

        const patch = await request.patch(`${API}/api/v1/entries/${entryId}`, {
            data: { title: 'Patched Title', starred: true },
        });
        expect(patch.status()).toBe(200);

        const afterPatch = await request.get(`${API}/api/v1/entries/${entryId}`);
        const patched = await afterPatch.json();
        expect(patched.title).toBe('Patched Title');
        expect(patched.starred).toBe(true);

        const list = await request.get(`${API}/api/v1/entries`);
        expect(list.status()).toBe(200);
        const ids = (await list.json()).entries.map((e: { entry_id: string }) => e.entry_id);
        expect(ids).toContain(entryId);

        const del = await request.delete(`${API}/api/v1/entries/${entryId}`);
        expect(del.status()).toBe(200);

        const gone = await request.get(`${API}/api/v1/entries/${entryId}`);
        expect(gone.status()).toBe(404);
    });

    test('entries are scoped per user', async ({ request, playwright }) => {
        // User A creates an entry.
        await login(request, uniqueEmail('scope-a'));
        const create = await request.post(`${API}/api/v1/entries`, {
            data: {
                title: 'Private To A',
                starred: false,
                occurred_on: '2026-06-07',
                visibility: 'private',
                entry_key_wrapped_by_master: {
                    ciphertext_b64: 'ct',
                    alg: 'XChaCha20-Poly1305',
                    nonce_b64: 'n',
                    version: 1,
                },
                payload_manifest_cipher: {
                    ciphertext_b64: 'ct',
                    alg: 'XChaCha20-Poly1305',
                    nonce_b64: 'n',
                    version: 1,
                },
                payload_objects: {
                    text_object_id: '00000000-0000-0000-0000-000000000002',
                    image_object_ids: [],
                },
            },
        });
        expect(create.status()).toBe(200);
        const entryId = (await create.json()).entry_id;

        // User B must not see it.
        const otherContext = await playwright.request.newContext();
        try {
            await login(otherContext, uniqueEmail('scope-b'));
            const res = await otherContext.get(`${API}/api/v1/entries/${entryId}`);
            expect([403, 404]).toContain(res.status());
        } finally {
            await otherContext.dispose();
        }
    });
});

test.describe('API integration: friends', () => {
    test('search finds a user by email', async ({ request, playwright }) => {
        const targetEmail = uniqueEmail('search-target');

        // Create the target user in a separate context.
        const targetContext = await playwright.request.newContext();
        let targetUserId: string;
        try {
            const target = await login(targetContext, targetEmail);
            targetUserId = target.user_id;
        } finally {
            await targetContext.dispose();
        }

        await login(request, uniqueEmail('searcher'));
        const search = await request.post(`${API}/api/v1/friends/search`, {
            data: { email: targetEmail },
        });
        expect(search.status()).toBe(200);
        const users = (await search.json()).users;
        expect(users.some((u: { user_id: string }) => u.user_id === targetUserId)).toBe(true);
    });

    test('friends list starts empty for a new user', async ({ request }) => {
        await login(request, uniqueEmail('friends-empty'));
        const res = await request.get(`${API}/api/v1/friends`);
        expect(res.status()).toBe(200);
        expect((await res.json()).friends).toEqual([]);
    });
});

test.describe('API integration: error handling', () => {
    test('unknown entry id returns 404', async ({ request }) => {
        await login(request, uniqueEmail('errors'));
        const res = await request.get(
            `${API}/api/v1/entries/00000000-0000-0000-0000-0000000000ff`
        );
        expect(res.status()).toBe(404);
    });

    test('malformed entry payload returns 422', async ({ request }) => {
        await login(request, uniqueEmail('validation'));
        const res = await request.post(`${API}/api/v1/entries`, {
            data: { title: 'missing required fields' },
        });
        expect(res.status()).toBe(422);
    });

    test('error responses use the unwrapped error envelope', async ({ request }) => {
        // NOTE: app/core/error_handler.py unwraps dict details, so the body is
        // {"error": {...}} rather than FastAPI's default {"detail": {...}}.
        const res = await request.get(`${API}/api/v1/me`);
        expect(res.status()).toBe(401);
        const body = await res.json();
        expect(body).toHaveProperty('error');
        expect(body.error).toHaveProperty('code');
        expect(body.error).toHaveProperty('message');
        expect(body.error.code).toBe('unauthorized');
    });

    test('validation errors keep the standard detail array', async ({ request }) => {
        // 422 responses come from FastAPI's RequestValidationError handler, which
        // is NOT overridden, so they retain the standard {"detail": [...]} shape.
        await login(request, uniqueEmail('envelope'));
        const res = await request.post(`${API}/api/v1/entries`, { data: { title: 'x' } });
        expect(res.status()).toBe(422);
        const body = await res.json();
        expect(Array.isArray(body.detail)).toBe(true);
    });
});


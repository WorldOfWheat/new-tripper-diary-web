/**
 * Frontend → Backend friend-flow integration tests.
 *
 * These tests hit the REAL backend (started with ENV=TEST by playwright.config.ts)
 * and exercise the REAL client-side crypto modules from src/lib/crypto — not mocks.
 *
 * The flow mirrors src/app/friends/page.tsx exactly:
 *   1. Both users derive an Ed25519 identity deterministically from a master key
 *      via sodium.crypto_sign_seed_keypair(masterKey).
 *   2. The X25519 key-agreement key is derived via
 *      sodium.crypto_sign_ed25519_sk_to_curve25519(signingPrivateKey).
 *   3. Sender runs performSenderKeyAgreement() → ephemeral X25519 key + DH secret.
 *   4. Receiver runs performReceiverKeyAgreement() → same DH secret.
 *   5. Both compute the 6-word safety code via computeVerificationWords().
 *
 * The critical assertion is that BOTH SIDES derive the SAME safety code, which is
 * what protects users against a malicious server swapping identity keys.
 *
 * Run with:  npx playwright test --project=api friends-integration
 */
import { test, expect, APIRequestContext } from '@playwright/test';
import sodium from 'libsodium-wrappers-sumo';

import {
    performSenderKeyAgreement,
    performReceiverKeyAgreement,
    encryptWithSharedSecret,
    decryptWithSharedSecret,
} from '../src/lib/crypto/friends';
import { computeVerificationWords } from '../src/lib/crypto/verifyFriend';
import {
    generateEntryKey,
    encryptEntryPayload,
    decryptEntryPayload,
} from '../src/lib/crypto/entries';
import { toBase64 } from '../src/lib/crypto/utils';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

/** Unique email per test run so repeated runs don't collide. */
function uniqueEmail(prefix: string): string {
    return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@integration.test`;
}

/**
 * A logged-in user with a deterministic crypto identity, mirroring what the
 * browser client does after the user unlocks their master key.
 */
interface TestUser {
    email: string;
    userId: string;
    masterKey: Uint8Array;
    signingPublicKeyB64: string;
    signingPrivateKey: Uint8Array;
    agreementPrivateKey: Uint8Array;
    agreementPublicKeyB64: string;
    request: APIRequestContext;
}

/**
 * Log in via the test-only endpoint and register a crypto identity derived
 * deterministically from `masterKey` — exactly like the real client.
 */
async function createUser(
    playwright: { request: { newContext: () => Promise<APIRequestContext> } },
    prefix: string,
    masterKeySeed: number,
): Promise<TestUser> {
    await sodium.ready;

    const request = await playwright.request.newContext();
    const email = uniqueEmail(prefix);

    const loginRes = await request.post(
        `${API}/api/v1/testing/login?email=${encodeURIComponent(email)}`,
    );
    expect(loginRes.status(), 'testing/login should succeed under ENV=TEST').toBe(200);
    const loginBody = await loginRes.json();

    // Deterministic 32-byte master key (the real client derives this via Argon2id).
    const masterKey = new Uint8Array(32).fill(masterKeySeed);

    // Derive the identity exactly like src/app/friends/page.tsx does.
    const identitySigningKeyPair = sodium.crypto_sign_seed_keypair(masterKey);
    const signingPrivateKey = identitySigningKeyPair.privateKey;
    const signingPublicKeyB64 = toBase64(identitySigningKeyPair.publicKey);
    const agreementPrivateKey = sodium.crypto_sign_ed25519_sk_to_curve25519(
        identitySigningKeyPair.privateKey,
    );
    const agreementPublicKeyB64 = toBase64(
        sodium.crypto_sign_ed25519_pk_to_curve25519(identitySigningKeyPair.publicKey),
    );

    // Publish the identity to the server (required before key agreement).
    const put = await request.put(`${API}/api/v1/me/crypto-identity`, {
        data: {
            identity_version: 1,
            signing_public_key_b64: signingPublicKeyB64,
            key_agreement_public_key_b64: agreementPublicKeyB64,
            private_keys_wrapped_by_master: {
                ciphertext_b64: 'integration-wrapped-private-keys',
                alg: 'XChaCha20-Poly1305',
                nonce_b64: 'integration-nonce',
                version: 1,
            },
            device_label: `${prefix}-device`,
        },
    });
    expect(put.status(), 'crypto identity upsert should succeed').toBe(200);

    return {
        email,
        userId: loginBody.user_id,
        masterKey,
        signingPublicKeyB64,
        signingPrivateKey,
        agreementPrivateKey,
        agreementPublicKeyB64,
        request,
    };
}

/** Fetch a user's published crypto identity from the server. */
async function fetchIdentity(request: APIRequestContext, userId: string) {
    const res = await request.get(`${API}/api/v1/prekeys/identity/${userId}`);
    expect(res.status()).toBe(200);
    return res.json() as Promise<{
        user_id: string;
        identity_version: number;
        signing_public_key_b64: string;
        key_agreement_public_key_b64: string;
    }>;
}

/**
 * Runs the sender half of the handshake and returns everything needed to
 * build the friend request plus the sender's safety code.
 */
async function senderHandshake(sender: TestUser, recipientAgreementPublicKeyB64: string) {
    const { ephemeralPublicKeyB64, payloadCipher, signatureB64, sharedSecret } =
        await performSenderKeyAgreement(
            sender.agreementPrivateKey,
            sender.signingPrivateKey,
            recipientAgreementPublicKeyB64,
        );
    return { ephemeralPublicKeyB64, payloadCipher, signatureB64, sharedSecret };
}

test.describe('Friend integration: full handshake with matching safety code', () => {
    test('both parties derive the same 6-word safety code', async ({ playwright }) => {
        await sodium.ready;

        // ── Setup: two independent users with real crypto identities ──────
        const alice = await createUser(playwright, 'alice', 11);
        const bob = await createUser(playwright, 'bob', 22);

        try {
            // ── Alice (sender) fetches Bob's published identity ───────────
            const bobIdentity = await fetchIdentity(alice.request, bob.userId);
            expect(bobIdentity.signing_public_key_b64).toBe(bob.signingPublicKeyB64);
            expect(bobIdentity.key_agreement_public_key_b64).toBe(bob.agreementPublicKeyB64);

            // ── Alice performs sender-side key agreement ──────────────────
            const senderResult = await senderHandshake(
                alice,
                bobIdentity.key_agreement_public_key_b64,
            );

            // ── Alice computes her safety code ────────────────────────────
            const aliceWords = await computeVerificationWords(
                alice.signingPublicKeyB64,
                bobIdentity.signing_public_key_b64,
                senderResult.sharedSecret,
            );
            expect(aliceWords).toHaveLength(6);

            // ── Alice sends the friend request through the real API ───────
            const createRes = await alice.request.post(`${API}/api/v1/friends/requests`, {
                data: {
                    to_user_id: bob.userId,
                    using_prekey: {
                        prekey_id: 1,
                        recipient_identity_version: bobIdentity.identity_version,
                    },
                    handshake_message: {
                        type: 'handshake-v1',
                        sender_identity_version: 1,
                        sender_ephemeral_public_key_b64: senderResult.ephemeralPublicKeyB64,
                        payload_cipher: senderResult.payloadCipher,
                        signature_b64: senderResult.signatureB64,
                    },
                },
            });
            expect(createRes.status()).toBe(200);
            const friendRequestId = (await createRes.json()).friend_request_id;

            // ── Bob sees the incoming request ─────────────────────────────
            const incoming = await bob.request.get(
                `${API}/api/v1/friends/requests/incoming`,
            );
            expect(incoming.status()).toBe(200);
            const requests = (await incoming.json()).requests;
            expect(requests).toHaveLength(1);
            expect(requests[0].friend_request_id).toBe(friendRequestId);
            expect(requests[0].from_user.user_id).toBe(alice.userId);

            // ── Bob reads the handshake message ───────────────────────────
            const hsRes = await bob.request.get(
                `${API}/api/v1/friends/requests/${friendRequestId}/handshake-messages`,
            );
            expect(hsRes.status()).toBe(200);
            const messages = (await hsRes.json()).messages;
            expect(messages).toHaveLength(1);
            const incomingMsg = messages.find((m: { direction: string }) => m.direction === 'incoming');
            expect(incomingMsg).toBeTruthy();
            const h = incomingMsg.handshake_message;

            // The server must have relayed Alice's ephemeral key byte-for-byte.
            expect(h.sender_ephemeral_public_key_b64).toBe(
                senderResult.ephemeralPublicKeyB64,
            );

            // ── Bob fetches Alice's published identity ────────────────────
            const aliceIdentity = await fetchIdentity(bob.request, alice.userId);
            expect(aliceIdentity.signing_public_key_b64).toBe(alice.signingPublicKeyB64);

            // ── Bob performs receiver-side key agreement ──────────────────
            const bobSharedSecret = await performReceiverKeyAgreement(
                bob.agreementPrivateKey,
                h.sender_ephemeral_public_key_b64,
                h.signature_b64,
                aliceIdentity.signing_public_key_b64,
            );

            // ── Bob computes his safety code ──────────────────────────────
            const bobWords = await computeVerificationWords(
                bob.signingPublicKeyB64,
                aliceIdentity.signing_public_key_b64,
                bobSharedSecret,
            );

            // ══════════════════════════════════════════════════════════════
            // THE CRITICAL ASSERTION: both sides see the SAME safety code.
            // ══════════════════════════════════════════════════════════════
            expect(bobWords).toEqual(aliceWords);

            // And the underlying shared secrets must be byte-identical.
            expect(bobSharedSecret).toEqual(senderResult.sharedSecret);
            expect(bobSharedSecret).toHaveLength(32);

            // ── Bob replies with his own handshake message and accepts ────
            const replyEphemeral = sodium.crypto_box_keypair();
            const replySignature = sodium.crypto_sign_detached(
                replyEphemeral.publicKey,
                bob.signingPrivateKey,
            );
            const replyRes = await bob.request.post(
                `${API}/api/v1/friends/requests/${friendRequestId}/handshake-messages`,
                {
                    data: {
                        handshake_message: {
                            type: 'handshake-v1',
                            sender_identity_version: 1,
                            sender_ephemeral_public_key_b64: toBase64(
                                replyEphemeral.publicKey,
                            ),
                            payload_cipher: {
                                ciphertext_b64: 'reply-ct',
                                alg: 'XChaCha20-Poly1305',
                                nonce_b64: 'reply-nonce',
                                version: 1,
                            },
                            signature_b64: toBase64(replySignature),
                        },
                    },
                },
            );
            expect(replyRes.status()).toBe(200);

            const acceptRes = await bob.request.post(
                `${API}/api/v1/friends/requests/${friendRequestId}/accept`,
            );
            expect(acceptRes.status()).toBe(200);

            // ── Both users now list each other as friends ─────────────────
            const aliceFriends = await alice.request.get(`${API}/api/v1/friends`);
            expect(aliceFriends.status()).toBe(200);
            const aliceList = (await aliceFriends.json()).friends;
            expect(aliceList).toHaveLength(1);
            expect(aliceList[0].user.user_id).toBe(bob.userId);

            const bobFriends = await bob.request.get(`${API}/api/v1/friends`);
            const bobList = (await bobFriends.json()).friends;
            expect(bobList).toHaveLength(1);
            expect(bobList[0].user.user_id).toBe(alice.userId);

            // ── The handshake thread now holds both messages ──────────────
            const thread = await alice.request.get(
                `${API}/api/v1/friends/requests/${friendRequestId}/handshake-messages`,
            );
            const threadMessages = (await thread.json()).messages;
            expect(threadMessages).toHaveLength(2);
            const directions = threadMessages.map((m: { direction: string }) => m.direction).sort();
            expect(directions).toEqual(['incoming', 'outgoing']);

            // ── Removing the friend clears both directions ────────────────
            const removeRes = await alice.request.delete(
                `${API}/api/v1/friends/${aliceList[0].friendship_id}`,
            );
            expect(removeRes.status()).toBe(200);

            const afterRemove = await alice.request.get(`${API}/api/v1/friends`);
            expect((await afterRemove.json()).friends).toEqual([]);

            const bobAfterRemove = await bob.request.get(`${API}/api/v1/friends`);
            expect((await bobAfterRemove.json()).friends).toEqual([]);
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
        }
    });

    test('safety code differs when the server swaps an identity key', async ({ playwright }) => {
        await sodium.ready;

        const alice = await createUser(playwright, 'tamper-alice', 33);
        const bob = await createUser(playwright, 'tamper-bob', 44);
        const eve = await createUser(playwright, 'tamper-eve', 55);

        try {
            const bobIdentity = await fetchIdentity(alice.request, bob.userId);
            const senderResult = await senderHandshake(
                alice,
                bobIdentity.key_agreement_public_key_b64,
            );

            // Alice's genuine safety code (computed against Bob's real key).
            const aliceWords = await computeVerificationWords(
                alice.signingPublicKeyB64,
                bobIdentity.signing_public_key_b64,
                senderResult.sharedSecret,
            );

            // Simulate a malicious server substituting Eve's signing key.
            const tamperedWords = await computeVerificationWords(
                alice.signingPublicKeyB64,
                eve.signingPublicKeyB64,
                senderResult.sharedSecret,
            );

            // The codes MUST differ — this is the whole point of the safety code.
            expect(tamperedWords).not.toEqual(aliceWords);
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
            await eve.request.dispose();
        }
    });

    test('receiver rejects a handshake signed by the wrong identity', async ({ playwright }) => {
        await sodium.ready;

        const alice = await createUser(playwright, 'badsig-alice', 66);
        const bob = await createUser(playwright, 'badsig-bob', 77);
        const eve = await createUser(playwright, 'badsig-eve', 88);

        try {
            const bobIdentity = await fetchIdentity(alice.request, bob.userId);
            const senderResult = await senderHandshake(
                alice,
                bobIdentity.key_agreement_public_key_b64,
            );

            // Bob verifies Alice's signature against EVE's signing key — must throw.
            await expect(
                performReceiverKeyAgreement(
                    bob.agreementPrivateKey,
                    senderResult.ephemeralPublicKeyB64,
                    senderResult.signatureB64,
                    eve.signingPublicKeyB64,
                ),
            ).rejects.toThrow(/Invalid handshake signature/);
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
            await eve.request.dispose();
        }
    });
});

test.describe('Friend integration: authorization boundaries', () => {
    test('a third party cannot accept someone else\'s friend request', async ({ playwright }) => {
        await sodium.ready;

        const alice = await createUser(playwright, 'authz-alice', 99);
        const bob = await createUser(playwright, 'authz-bob', 111);
        const mallory = await createUser(playwright, 'authz-mallory', 122);

        try {
            const bobIdentity = await fetchIdentity(alice.request, bob.userId);
            const senderResult = await senderHandshake(
                alice,
                bobIdentity.key_agreement_public_key_b64,
            );

            const createRes = await alice.request.post(`${API}/api/v1/friends/requests`, {
                data: {
                    to_user_id: bob.userId,
                    using_prekey: {
                        prekey_id: 1,
                        recipient_identity_version: bobIdentity.identity_version,
                    },
                    handshake_message: {
                        type: 'handshake-v1',
                        sender_identity_version: 1,
                        sender_ephemeral_public_key_b64: senderResult.ephemeralPublicKeyB64,
                        payload_cipher: senderResult.payloadCipher,
                        signature_b64: senderResult.signatureB64,
                    },
                },
            });
            const friendRequestId = (await createRes.json()).friend_request_id;

            // Mallory is not the recipient — accept must fail with 404.
            const malloryAccept = await mallory.request.post(
                `${API}/api/v1/friends/requests/${friendRequestId}/accept`,
            );
            expect(malloryAccept.status()).toBe(404);

            // Mallory's friend list stays empty.
            const malloryFriends = await mallory.request.get(`${API}/api/v1/friends`);
            expect((await malloryFriends.json()).friends).toEqual([]);

            // Bob (the real recipient) can still accept.
            const bobAccept = await bob.request.post(
                `${API}/api/v1/friends/requests/${friendRequestId}/accept`,
            );
            expect(bobAccept.status()).toBe(200);
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
            await mallory.request.dispose();
        }
    });

    test('rejecting a friend request leaves both friend lists empty', async ({ playwright }) => {
        await sodium.ready;

        const alice = await createUser(playwright, 'reject-alice', 133);
        const bob = await createUser(playwright, 'reject-bob', 144);

        try {
            const bobIdentity = await fetchIdentity(alice.request, bob.userId);
            const senderResult = await senderHandshake(
                alice,
                bobIdentity.key_agreement_public_key_b64,
            );

            const createRes = await alice.request.post(`${API}/api/v1/friends/requests`, {
                data: {
                    to_user_id: bob.userId,
                    using_prekey: {
                        prekey_id: 1,
                        recipient_identity_version: bobIdentity.identity_version,
                    },
                    handshake_message: {
                        type: 'handshake-v1',
                        sender_identity_version: 1,
                        sender_ephemeral_public_key_b64: senderResult.ephemeralPublicKeyB64,
                        payload_cipher: senderResult.payloadCipher,
                        signature_b64: senderResult.signatureB64,
                    },
                },
            });
            const friendRequestId = (await createRes.json()).friend_request_id;

            const rejectRes = await bob.request.post(
                `${API}/api/v1/friends/requests/${friendRequestId}/reject`,
            );
            expect(rejectRes.status()).toBe(200);

            // The rejected request no longer appears as pending.
            const incoming = await bob.request.get(
                `${API}/api/v1/friends/requests/incoming`,
            );
            expect((await incoming.json()).requests).toEqual([]);

            // Neither side gained a friend.
            const aliceFriends = await alice.request.get(`${API}/api/v1/friends`);
            expect((await aliceFriends.json()).friends).toEqual([]);
            const bobFriends = await bob.request.get(`${API}/api/v1/friends`);
            expect((await bobFriends.json()).friends).toEqual([]);
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
        }
    });

    test('friend endpoints require authentication', async ({ request }) => {
        const list = await request.get(`${API}/api/v1/friends`);
        expect(list.status()).toBe(401);

        const incoming = await request.get(`${API}/api/v1/friends/requests/incoming`);
        expect(incoming.status()).toBe(401);

        const search = await request.post(`${API}/api/v1/friends/search`, {
            data: { email: 'someone@example.com' },
        });
        expect(search.status()).toBe(401);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// Diary sharing integration
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Establishes a real friendship between two users and returns the shared secret
 * that both sides derived during the handshake.
 *
 * This is the prerequisite for entry-key sharing: the shared secret is what
 * wraps the entry key on the owner's side and unwraps it on the recipient's.
 */
async function becomeFriends(
    alice: TestUser,
    bob: TestUser,
): Promise<Uint8Array> {
    const bobIdentity = await fetchIdentity(alice.request, bob.userId);
    const senderResult = await senderHandshake(
        alice,
        bobIdentity.key_agreement_public_key_b64,
    );

    const createRes = await alice.request.post(`${API}/api/v1/friends/requests`, {
        data: {
            to_user_id: bob.userId,
            using_prekey: {
                prekey_id: 1,
                recipient_identity_version: bobIdentity.identity_version,
            },
            handshake_message: {
                type: 'handshake-v1',
                sender_identity_version: 1,
                sender_ephemeral_public_key_b64: senderResult.ephemeralPublicKeyB64,
                payload_cipher: senderResult.payloadCipher,
                signature_b64: senderResult.signatureB64,
            },
        },
    });
    expect(createRes.status(), 'friend request should be created').toBe(200);
    const friendRequestId = (await createRes.json()).friend_request_id;

    // Bob reads the handshake and derives the same shared secret.
    const hsRes = await bob.request.get(
        `${API}/api/v1/friends/requests/${friendRequestId}/handshake-messages`,
    );
    const messages = (await hsRes.json()).messages;
    const incomingMsg = messages.find((m: { direction: string }) => m.direction === 'incoming');
    const h = incomingMsg.handshake_message;

    const aliceIdentity = await fetchIdentity(bob.request, alice.userId);
    const bobSharedSecret = await performReceiverKeyAgreement(
        bob.agreementPrivateKey,
        h.sender_ephemeral_public_key_b64,
        h.signature_b64,
        aliceIdentity.signing_public_key_b64,
    );

    // Both sides must agree on the secret before it can be used for sharing.
    expect(bobSharedSecret).toEqual(senderResult.sharedSecret);

    const acceptRes = await bob.request.post(
        `${API}/api/v1/friends/requests/${friendRequestId}/accept`,
    );
    expect(acceptRes.status(), 'friend request should be accepted').toBe(200);

    return senderResult.sharedSecret;
}

/** Creates an entry owned by `owner` and returns its id. */
async function createEntry(
    owner: TestUser,
    visibility: 'private' | 'friends' | 'public' = 'private',
): Promise<string> {
    const res = await owner.request.post(`${API}/api/v1/entries`, {
        data: {
            title: 'Shared diary entry',
            starred: false,
            occurred_on: '2026-01-15',
            visibility,
            word_count: 3,
            entry_key_wrapped_by_master: {
                ciphertext_b64: 'owner-wrapped-entry-key',
                alg: 'XChaCha20-Poly1305',
                nonce_b64: 'owner-entry-nonce',
                version: 1,
            },
            payload_manifest_cipher: {
                ciphertext_b64: 'owner-payload-manifest',
                alg: 'XChaCha20-Poly1305',
                nonce_b64: 'owner-manifest-nonce',
                version: 1,
            },
            payload_objects: {
                text_object_id: '00000000-0000-0000-0000-000000000001',
                image_object_ids: [],
            },
        },
    });
    expect(res.status(), 'entry creation should succeed').toBe(200);
    return (await res.json()).entry_id;
}

test.describe('Diary sharing integration: entry key handoff', () => {
    test('owner shares an entry key and the recipient decrypts it', async ({ playwright }) => {
        await sodium.ready;

        const alice = await createUser(playwright, 'share-alice', 201);
        const bob = await createUser(playwright, 'share-bob', 202);

        try {
            const sharedSecret = await becomeFriends(alice, bob);
            const entryId = await createEntry(alice, 'friends');

            // ── Alice wraps the entry key with the shared secret ──────────
            const entryKey = await generateEntryKey();
            expect(entryKey).toHaveLength(32);
            const wrapped = await encryptWithSharedSecret(sharedSecret, entryKey);

            // The envelope must be a well-formed XChaCha20-Poly1305 cipher.
            expect(wrapped.alg).toBe('XChaCha20-Poly1305');
            expect(wrapped.version).toBe(1);
            expect(wrapped.ciphertext_b64).toBeTruthy();
            expect(wrapped.nonce_b64).toBeTruthy();

            // ── Alice publishes the share through the real API ────────────
            const shareRes = await alice.request.post(`${API}/api/v1/shares`, {
                data: {
                    entry_id: entryId,
                    to_user_id: bob.userId,
                    entry_key_wrapped_for_recipient: wrapped,
                },
            });
            expect(shareRes.status(), 'share creation should succeed').toBe(200);
            const shareBody = await shareRes.json();
            expect(shareBody.status).toBe('sent');
            expect(shareBody.share_id).toBeTruthy();

            // ── Bob sees the incoming share ───────────────────────────────
            const incomingRes = await bob.request.get(`${API}/api/v1/shares/incoming`);
            expect(incomingRes.status()).toBe(200);
            const incomingShares = (await incomingRes.json()).shares;
            expect(incomingShares).toHaveLength(1);
            expect(incomingShares[0].entry_id).toBe(entryId);
            expect(incomingShares[0].from_user.user_id).toBe(alice.userId);

            // ── Bob fetches the wrapped key and unwraps it ────────────────
            const keyRes = await bob.request.get(
                `${API}/api/v1/entries/share-key/${entryId}`,
            );
            expect(keyRes.status(), 'recipient should get the share key').toBe(200);
            const envelope = (await keyRes.json()).entry_key_wrapped_for_recipient;

            // The server must relay the envelope byte-for-byte, unmodified.
            expect(envelope.ciphertext_b64).toBe(wrapped.ciphertext_b64);
            expect(envelope.nonce_b64).toBe(wrapped.nonce_b64);
            expect(envelope.alg).toBe(wrapped.alg);

            const recoveredKey = await decryptWithSharedSecret(sharedSecret, envelope);

            // ══════════════════════════════════════════════════════════════
            // THE CRITICAL ASSERTION: the recipient recovers the exact key.
            // ══════════════════════════════════════════════════════════════
            expect(recoveredKey).toEqual(entryKey);
            expect(recoveredKey).toHaveLength(32);
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
        }
    });

    test('the recipient can decrypt the actual entry payload', async ({ playwright }) => {
        await sodium.ready;

        const alice = await createUser(playwright, 'payload-alice', 211);
        const bob = await createUser(playwright, 'payload-bob', 212);

        try {
            const sharedSecret = await becomeFriends(alice, bob);
            const entryId = await createEntry(alice, 'friends');

            // ── Alice encrypts a real payload with the entry key ──────────
            const entryKey = await generateEntryKey();
            const plaintext = new TextEncoder().encode(
                'Dear diary, today the sharing flow finally worked end to end.',
            );
            const payloadCipher = await encryptEntryPayload(entryKey, plaintext);

            const wrapped = await encryptWithSharedSecret(sharedSecret, entryKey);
            const shareRes = await alice.request.post(`${API}/api/v1/shares`, {
                data: {
                    entry_id: entryId,
                    to_user_id: bob.userId,
                    entry_key_wrapped_for_recipient: wrapped,
                },
            });
            expect(shareRes.status()).toBe(200);

            // ── Bob recovers the key, then decrypts the payload ───────────
            const keyRes = await bob.request.get(
                `${API}/api/v1/entries/share-key/${entryId}`,
            );
            expect(keyRes.status()).toBe(200);
            const envelope = (await keyRes.json()).entry_key_wrapped_for_recipient;
            const recoveredKey = await decryptWithSharedSecret(sharedSecret, envelope);

            const decrypted = await decryptEntryPayload(recoveredKey, payloadCipher);

            // The recovered key must be genuinely usable, not just equal.
            expect(new TextDecoder().decode(decrypted)).toBe(
                'Dear diary, today the sharing flow finally worked end to end.',
            );
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
        }
    });

    test('a non-recipient cannot fetch the share key', async ({ playwright }) => {
        await sodium.ready;

        const alice = await createUser(playwright, 'nonrecip-alice', 221);
        const bob = await createUser(playwright, 'nonrecip-bob', 222);
        const mallory = await createUser(playwright, 'nonrecip-mallory', 223);

        try {
            const sharedSecret = await becomeFriends(alice, bob);
            const entryId = await createEntry(alice, 'friends');

            const entryKey = await generateEntryKey();
            const wrapped = await encryptWithSharedSecret(sharedSecret, entryKey);
            const shareRes = await alice.request.post(`${API}/api/v1/shares`, {
                data: {
                    entry_id: entryId,
                    to_user_id: bob.userId,
                    entry_key_wrapped_for_recipient: wrapped,
                },
            });
            expect(shareRes.status()).toBe(200);

            // Mallory is neither the owner nor the recipient.
            const malloryRes = await mallory.request.get(
                `${API}/api/v1/entries/share-key/${entryId}`,
            );
            expect(malloryRes.status(), 'third party must be denied').toBe(404);

            // Mallory also sees no incoming share.
            const malloryShares = await mallory.request.get(
                `${API}/api/v1/shares/incoming`,
            );
            expect((await malloryShares.json()).shares).toEqual([]);
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
            await mallory.request.dispose();
        }
    });

    test('the owner cannot fetch their own share key', async ({ playwright }) => {
        await sodium.ready;

        const alice = await createUser(playwright, 'ownerkey-alice', 231);
        const bob = await createUser(playwright, 'ownerkey-bob', 232);

        try {
            await becomeFriends(alice, bob);
            const entryId = await createEntry(alice, 'friends');

            // The owner must use their master key, not the share-key endpoint.
            const res = await alice.request.get(
                `${API}/api/v1/entries/share-key/${entryId}`,
            );
            expect(res.status(), 'owner should be told to use their master key').toBe(400);
            const body = await res.json();
            expect(JSON.stringify(body)).toContain('master key');
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
        }
    });

    /**
     * KNOWN LIMITATION — this test asserts CURRENT (undesired) behaviour.
     *
     * If an entry is saved with visibility="friends" but no Share record was
     * created (e.g. the friendship was formed after the entry was saved), the
     * friend cannot obtain the key. The server holds only the owner's
     * master-key-wrapped copy and cannot re-wrap it.
     *
     * See app/api/entries.py:291-318. If the auto-share-on-accept fix is
     * implemented, this test must be INVERTED to assert success.
     */
    test('a friends-visible entry with no Share record returns 404', async ({ playwright }) => {
        await sodium.ready;

        const alice = await createUser(playwright, 'noshare-alice', 241);
        const bob = await createUser(playwright, 'noshare-bob', 242);

        try {
            await becomeFriends(alice, bob);

            // Entry is friends-visible, but Alice never creates a Share for it.
            const entryId = await createEntry(alice, 'friends');

            const res = await bob.request.get(
                `${API}/api/v1/entries/share-key/${entryId}`,
            );
            expect(res.status(), 'no share record means no key').toBe(404);
            const body = await res.json();
            expect(JSON.stringify(body)).toContain('No key share found');
        } finally {
            await alice.request.dispose();
            await bob.request.dispose();
        }
    });

    test('sharing endpoints require authentication', async ({ request }) => {
        const create = await request.post(`${API}/api/v1/shares`, {
            data: {
                entry_id: '00000000-0000-0000-0000-000000000000',
                to_user_id: '00000000-0000-0000-0000-000000000000',
                entry_key_wrapped_for_recipient: {
                    ciphertext_b64: 'x',
                    alg: 'XChaCha20-Poly1305',
                    nonce_b64: 'y',
                    version: 1,
                },
            },
        });
        expect(create.status()).toBe(401);

        const incoming = await request.get(`${API}/api/v1/shares/incoming`);
        expect(incoming.status()).toBe(401);

        const shareKey = await request.get(
            `${API}/api/v1/entries/share-key/00000000-0000-0000-0000-000000000000`,
        );
        expect(shareKey.status()).toBe(401);
    });
});

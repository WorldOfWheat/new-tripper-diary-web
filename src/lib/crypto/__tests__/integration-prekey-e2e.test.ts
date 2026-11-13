import { describe, expect, it } from 'vitest';

import {
    generateIdentityKeys,
    wrapIdentityPrivateKeys,
    unwrapIdentityPrivateKeys,
    restoreIdentityFromBundle,
    resolveIdentityFromWrapped,
    type CryptoIdentity,
} from '../identity';
import {
    generateEntryKey,
    wrapEntryKey,
    unwrapEntryKey,
    encryptEntryPayload,
    decryptEntryPayload,
} from '../entries';
import {
    performSenderKeyAgreement,
    performReceiverKeyAgreement,
    encryptWithSharedSecret,
    decryptWithSharedSecret,
} from '../friends';
import {
    generatePrekeys,
    signPrekeyPublic,
    verifyPrekeySignature,
    wrapPrekeyPrivateKey,
    unwrapPrekeyPrivateKey,
} from '../prekeys';
import { setupMasterKey } from '../masterKey';
import { fromString, ready, toBase64, toString } from '../utils';
import type { CipherEnvelope, Prekey } from '../types';

/**
 * End-to-end integration test for the FULL prekey path, including a master key
 * change (re-key).
 *
 * This is the missing link between the two existing suites:
 *   - `prekey-handshake.test.ts` exercises the raw X3DH crypto in isolation.
 *   - `integration-share-rekey.test.ts` exercises the friend-share + re-key flow
 *     but only via the LEGACY single-DH path (no prekey).
 *
 * Here we drive the real prekey path end to end, simulating the server's
 * append-only prekey private key storage:
 *
 *   1. Alice and Bob each set up a Master Key + long-lived identity keys.
 *   2. Bob publishes a batch of signed one-time prekeys and stores each prekey
 *      private key in its OWN append-only row (wrapped by his Master Key).
 *   3. Alice claims one of Bob's prekeys and performs the sender-side 4-DH.
 *   4. Bob fetches the claimed prekey private key from the "server", unwraps it
 *      with his Master Key, and completes the receiver-side 4-DH.
 *   5. Both derive the SAME shared secret; Alice shares a diary entry with Bob
 *      and BOTH can open it.
 *   6. Alice changes her Master Key (re-key). Her identity keys are only
 *      re-wrapped, never rotated.
 *   7. After the re-key, a NEW prekey handshake still succeeds and a second
 *      shared diary is readable by both parties.
 */

/** A single append-only prekey private key row, as the server stores it. */
interface StoredPrekeyRow {
    prekey_id: number;
    ciphertext_b64: string;
    alg: string;
    nonce_b64: string;
    version: number;
}

/**
 * Minimal in-memory stand-in for the server's append-only prekey private key
 * table. Mirrors the `INSERT ... ON CONFLICT (user_id, prekey_id) DO NOTHING`
 * semantics of `POST /me/prekey-private-keys`.
 */
class FakePrekeyStore {
    private rows = new Map<string, Map<number, StoredPrekeyRow>>();

    /** Append-only upload: existing (user, prekey_id) rows are never overwritten. */
    upload(userId: string, rows: StoredPrekeyRow[]): { accepted: number; skipped: number } {
        let accepted = 0;
        let skipped = 0;
        let bucket = this.rows.get(userId);
        if (!bucket) {
            bucket = new Map();
            this.rows.set(userId, bucket);
        }
        for (const row of rows) {
            if (bucket.has(row.prekey_id)) {
                skipped += 1;
                continue;
            }
            bucket.set(row.prekey_id, { ...row });
            accepted += 1;
        }
        return { accepted, skipped };
    }

    /** Fetch a single prekey private key (owner-scoped), or undefined if absent. */
    get(userId: string, prekeyId: number): StoredPrekeyRow | undefined {
        return this.rows.get(userId)?.get(prekeyId);
    }

    /** List ALL prekey private keys owned by the user, ordered by prekey_id. */
    list(userId: string): StoredPrekeyRow[] {
        const bucket = this.rows.get(userId);
        if (!bucket) return [];
        return [...bucket.values()].sort((a, b) => a.prekey_id - b.prekey_id);
    }

    /** Replace the stored rows for a user (used by the re-key flow). */
    replaceAll(userId: string, rows: StoredPrekeyRow[]): void {
        const bucket = new Map<number, StoredPrekeyRow>();
        for (const row of rows) {
            bucket.set(row.prekey_id, { ...row });
        }
        this.rows.set(userId, bucket);
    }
}

interface UserVault {
    name: string;
    masterKey: Uint8Array;
    identity: CryptoIdentity;
    /** What the server stores: the identity private keys wrapped by the master key. */
    wrappedIdentity: CipherEnvelope;
}

/** Simulates the initial master-key setup + identity generation performed by AuthProvider. */
async function createUser(name: string, password: string): Promise<UserVault> {
    const { masterKey } = await setupMasterKey(password);
    const identity = await generateIdentityKeys();
    const wrappedIdentity = await wrapIdentityPrivateKeys(masterKey, identity);
    return { name, masterKey, identity, wrappedIdentity };
}

/**
 * Simulates `persistPrekeyPrivateKeys()` in AuthProvider: wrap each prekey
 * private key individually and append it to the server store.
 */
async function publishPrekeys(
    store: FakePrekeyStore,
    userId: string,
    masterKey: Uint8Array,
    prekeys: Prekey[],
): Promise<{ accepted: number; skipped: number }> {
    const rows: StoredPrekeyRow[] = [];
    for (const pk of prekeys) {
        const wrapped = await wrapPrekeyPrivateKey(masterKey, pk.id, pk.privateKey);
        rows.push({
            prekey_id: wrapped.prekey_id,
            ciphertext_b64: wrapped.ciphertext_b64,
            alg: wrapped.alg,
            nonce_b64: wrapped.nonce_b64,
            version: wrapped.version,
        });
    }
    return store.upload(userId, rows);
}

/**
 * Simulates the re-key flow in settings/page.tsx: re-wrap the SAME identity and
 * EVERY stored prekey private key with the new master key.
 */
async function reKey(
    store: FakePrekeyStore,
    userId: string,
    vault: UserVault,
    newPassword: string,
): Promise<{ masterKey: Uint8Array; wrappedIdentity: CipherEnvelope }> {
    const { masterKey: newMasterKey } = await setupMasterKey(newPassword);

    // Re-wrap the identity bundle.
    const bundle = await unwrapIdentityPrivateKeys(vault.masterKey, vault.wrappedIdentity);
    const restored = await restoreIdentityFromBundle(bundle);
    const newWrappedIdentity = await wrapIdentityPrivateKeys(newMasterKey, restored);

    // Re-wrap every stored prekey private key (mirrors api.listPrekeyPrivateKeys()).
    const stored = store.list(userId);
    const rewrapped: StoredPrekeyRow[] = [];
    for (const row of stored) {
        const privateKey = await unwrapPrekeyPrivateKey(vault.masterKey, {
            ciphertext_b64: row.ciphertext_b64,
            alg: row.alg,
            nonce_b64: row.nonce_b64,
            version: row.version,
        });
        const wrapped = await wrapPrekeyPrivateKey(newMasterKey, row.prekey_id, privateKey);
        rewrapped.push({
            prekey_id: wrapped.prekey_id,
            ciphertext_b64: wrapped.ciphertext_b64,
            alg: wrapped.alg,
            nonce_b64: wrapped.nonce_b64,
            version: wrapped.version,
        });
    }
    store.replaceAll(userId, rewrapped);

    return { masterKey: newMasterKey, wrappedIdentity: newWrappedIdentity };
}

describe('Integration: full prekey path end to end (with re-key)', () => {
    it('should complete a prekey handshake, share a diary, and survive a master key change', async () => {
        await ready();

        const store = new FakePrekeyStore();

        // ---------------------------------------------------------------------
        // 1. Both users set up their Master Key + long-lived identity keys
        // ---------------------------------------------------------------------
        const alice = await createUser('Alice', 'alice-old-password');
        const bob = await createUser('Bob', 'bob-password');

        const aliceSigningPubBefore = toBase64(alice.identity.signingKey.publicKey);
        const aliceAgreementPubBefore = toBase64(alice.identity.keyAgreementKey.publicKey);

        // ---------------------------------------------------------------------
        // 2. Bob publishes signed one-time prekeys and stores their private keys
        //    in their own append-only rows (wrapped by his Master Key).
        // ---------------------------------------------------------------------
        const bobPrekeys = await generatePrekeys(1, 5);
        const bobSignedPrekeys = [];
        for (const pk of bobPrekeys) {
            bobSignedPrekeys.push({
                prekey_id: pk.id,
                public_key_b64: toBase64(pk.publicKey),
                signature_b64: await signPrekeyPublic(bob.identity.signingKey.privateKey, pk.publicKey),
            });
        }

        const upload = await publishPrekeys(store, 'bob', bob.masterKey, bobPrekeys);
        expect(upload).toEqual({ accepted: 5, skipped: 0 });

        // ---------------------------------------------------------------------
        // 3. Alice claims one of Bob's prekeys and verifies its signature
        // ---------------------------------------------------------------------
        const claimed = bobSignedPrekeys[0];
        expect(
            await verifyPrekeySignature(
                bob.identity.signingKey.publicKey,
                bobPrekeys[0].publicKey,
                claimed.signature_b64,
            ),
        ).toBe(true);

        const sender = await performSenderKeyAgreement(
            alice.identity.keyAgreementKey.privateKey,
            alice.identity.signingKey.privateKey,
            toBase64(bob.identity.keyAgreementKey.publicKey),
            claimed.public_key_b64,
        );
        expect(sender.usedPrekey).toBe(true);

        // ---------------------------------------------------------------------
        // 4. Bob fetches the claimed prekey private key from the "server",
        //    unwraps it with his Master Key, and completes the receiver 4-DH.
        // ---------------------------------------------------------------------
        const storedRow = store.get('bob', claimed.prekey_id);
        expect(storedRow).toBeDefined();

        const bobPrekeyPrivateKey = await unwrapPrekeyPrivateKey(bob.masterKey, {
            ciphertext_b64: storedRow!.ciphertext_b64,
            alg: storedRow!.alg,
            nonce_b64: storedRow!.nonce_b64,
            version: storedRow!.version,
        });
        expect(toBase64(bobPrekeyPrivateKey)).toBe(toBase64(bobPrekeys[0].privateKey));

        const bobSharedSecret = await performReceiverKeyAgreement(
            bob.identity.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(alice.identity.signingKey.publicKey),
            toBase64(alice.identity.keyAgreementKey.publicKey),
            bobPrekeyPrivateKey,
        );

        // Both sides MUST derive the exact same shared secret via the prekey path.
        expect(toBase64(bobSharedSecret)).toBe(toBase64(sender.sharedSecret));

        // ---------------------------------------------------------------------
        // 5. Alice writes a diary entry and shares it with Bob
        // ---------------------------------------------------------------------
        const entryKey = await generateEntryKey();
        const diaryText = 'Dear diary, today I became friends with Bob via a prekey. 今天交了新朋友！';
        const entryPayload = await encryptEntryPayload(entryKey, fromString(diaryText));

        const aliceWrappedEntryKey = await wrapEntryKey(alice.masterKey, entryKey);
        const sharedEntryKeyEnvelope = await encryptWithSharedSecret(sender.sharedSecret, entryKey);

        // Sanity check BEFORE the re-key: both parties can open the diary.
        const aliceEntryKeyBefore = await unwrapEntryKey(alice.masterKey, aliceWrappedEntryKey);
        expect(toString(await decryptEntryPayload(aliceEntryKeyBefore, entryPayload))).toBe(diaryText);

        const bobEntryKeyBefore = await decryptWithSharedSecret(bobSharedSecret, sharedEntryKeyEnvelope);
        expect(toString(await decryptEntryPayload(bobEntryKeyBefore, entryPayload))).toBe(diaryText);

        // ---------------------------------------------------------------------
        // 6. Alice changes her Master Key (re-key). Her identity keys are only
        //    re-wrapped, never rotated.
        // ---------------------------------------------------------------------
        const rekeyed = await reKey(store, 'alice', alice, 'alice-new-password');

        // The identity public keys MUST be unchanged after the re-key.
        const restoredIdentity = await resolveIdentityFromWrapped(
            rekeyed.masterKey,
            rekeyed.wrappedIdentity,
        );
        expect(toBase64(restoredIdentity.signingKey.publicKey)).toBe(aliceSigningPubBefore);
        expect(toBase64(restoredIdentity.keyAgreementKey.publicKey)).toBe(aliceAgreementPubBefore);

        // The OLD master key must no longer decrypt the re-wrapped identity.
        await expect(
            unwrapIdentityPrivateKeys(alice.masterKey, rekeyed.wrappedIdentity),
        ).rejects.toThrow(/Failed to decrypt/);

        // Alice re-wraps her entry key with the NEW master key (as the re-key flow does).
        const aliceEntryKeyAfter = await unwrapEntryKey(alice.masterKey, aliceWrappedEntryKey);
        const aliceRewrappedEntryKey = await wrapEntryKey(rekeyed.masterKey, aliceEntryKeyAfter);

        // ---------------------------------------------------------------------
        // 7. VERIFY: both parties can still open the shared diary
        // ---------------------------------------------------------------------
        const aliceFinalEntryKey = await unwrapEntryKey(rekeyed.masterKey, aliceRewrappedEntryKey);
        expect(toString(await decryptEntryPayload(aliceFinalEntryKey, entryPayload))).toBe(diaryText);

        // Bob is untouched: his shared secret still decrypts the shared entry key.
        const bobFinalEntryKey = await decryptWithSharedSecret(bobSharedSecret, sharedEntryKeyEnvelope);
        expect(toString(await decryptEntryPayload(bobFinalEntryKey, entryPayload))).toBe(diaryText);

        expect(toBase64(aliceFinalEntryKey)).toBe(toBase64(bobFinalEntryKey));

        // ---------------------------------------------------------------------
        // 8. A NEW prekey handshake after the re-key must still succeed.
        //    Bob publishes a fresh prekey; Alice (with her re-wrapped identity)
        //    claims it and performs the sender 4-DH.
        // ---------------------------------------------------------------------
        const bobPrekeys2 = await generatePrekeys(6, 1);
        await publishPrekeys(store, 'bob', bob.masterKey, bobPrekeys2);

        const claimed2 = bobPrekeys2[0];
        const senderAfterRekey = await performSenderKeyAgreement(
            restoredIdentity.keyAgreementKey.privateKey,
            restoredIdentity.signingKey.privateKey,
            toBase64(bob.identity.keyAgreementKey.publicKey),
            toBase64(claimed2.publicKey),
        );
        expect(senderAfterRekey.usedPrekey).toBe(true);

        const storedRow2 = store.get('bob', claimed2.id);
        expect(storedRow2).toBeDefined();
        const bobPrekeyPrivateKey2 = await unwrapPrekeyPrivateKey(bob.masterKey, {
            ciphertext_b64: storedRow2!.ciphertext_b64,
            alg: storedRow2!.alg,
            nonce_b64: storedRow2!.nonce_b64,
            version: storedRow2!.version,
        });

        const bobSharedSecretAfterRekey = await performReceiverKeyAgreement(
            bob.identity.keyAgreementKey.privateKey,
            senderAfterRekey.ephemeralPublicKeyB64,
            senderAfterRekey.signatureB64,
            aliceSigningPubBefore, // Bob still holds Alice's ORIGINAL public key
            aliceAgreementPubBefore,
            bobPrekeyPrivateKey2,
        );
        expect(toBase64(bobSharedSecretAfterRekey)).toBe(toBase64(senderAfterRekey.sharedSecret));

        // A second diary shared after the re-key is also readable by both.
        const entryKey2 = await generateEntryKey();
        const diaryText2 = 'A second entry shared via a fresh prekey after the master key change.';
        const payload2 = await encryptEntryPayload(entryKey2, fromString(diaryText2));
        const shared2 = await encryptWithSharedSecret(senderAfterRekey.sharedSecret, entryKey2);

        const aliceEntryKey2 = await unwrapEntryKey(
            rekeyed.masterKey,
            await wrapEntryKey(rekeyed.masterKey, entryKey2),
        );
        expect(toString(await decryptEntryPayload(aliceEntryKey2, payload2))).toBe(diaryText2);

        const bobEntryKey2 = await decryptWithSharedSecret(bobSharedSecretAfterRekey, shared2);
        expect(toString(await decryptEntryPayload(bobEntryKey2, payload2))).toBe(diaryText2);

        expect(toBase64(aliceEntryKey2)).toBe(toBase64(bobEntryKey2));
    });

    it('should keep prekey private keys usable across devices after a re-key', async () => {
        await ready();

        const store = new FakePrekeyStore();

        // Bob sets up on device A and publishes prekeys.
        const bob = await createUser('Bob', 'bob-password');
        const bobPrekeys = await generatePrekeys(1, 3);
        await publishPrekeys(store, 'bob', bob.masterKey, bobPrekeys);

        // Bob changes his master key on device A (re-key re-wraps every prekey row).
        const rekeyed = await reKey(store, 'bob', bob, 'bob-new-password');

        // Device B signs in with the SAME new master key and lists the stored rows.
        const listed = store.list('bob');
        expect(listed.map((r) => r.prekey_id)).toEqual([1, 2, 3]);

        // Every row must be decryptable with the NEW master key only.
        for (const row of listed) {
            const envelope = {
                ciphertext_b64: row.ciphertext_b64,
                alg: row.alg,
                nonce_b64: row.nonce_b64,
                version: row.version,
            };
            const privateKey = await unwrapPrekeyPrivateKey(rekeyed.masterKey, envelope);
            const original = bobPrekeys.find((p) => p.id === row.prekey_id)!;
            expect(toBase64(privateKey)).toBe(toBase64(original.privateKey));

            // The OLD master key must no longer decrypt the re-wrapped row.
            await expect(unwrapPrekeyPrivateKey(bob.masterKey, envelope)).rejects.toThrow();
        }

        // Device B can now complete a receiver handshake using a stored prekey.
        const alice = await createUser('Alice', 'alice-password');
        const claimed = bobPrekeys[1];

        const sender = await performSenderKeyAgreement(
            alice.identity.keyAgreementKey.privateKey,
            alice.identity.signingKey.privateKey,
            toBase64(bob.identity.keyAgreementKey.publicKey),
            toBase64(claimed.publicKey),
        );

        const row = store.get('bob', claimed.id)!;
        const deviceBPrekey = await unwrapPrekeyPrivateKey(rekeyed.masterKey, {
            ciphertext_b64: row.ciphertext_b64,
            alg: row.alg,
            nonce_b64: row.nonce_b64,
            version: row.version,
        });

        const receiver = await performReceiverKeyAgreement(
            bob.identity.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(alice.identity.signingKey.publicKey),
            toBase64(alice.identity.keyAgreementKey.publicKey),
            deviceBPrekey,
        );

        expect(toBase64(receiver)).toBe(toBase64(sender.sharedSecret));
    });

    it('should not let a concurrent device overwrite existing prekey private keys', async () => {
        await ready();

        const store = new FakePrekeyStore();
        const bob = await createUser('Bob', 'bob-password');

        // Device A publishes prekeys 1..5.
        const batchA = await generatePrekeys(1, 5);
        const first = await publishPrekeys(store, 'bob', bob.masterKey, batchA);
        expect(first).toEqual({ accepted: 5, skipped: 0 });

        // Device B concurrently publishes prekeys 3..8 (overlapping ids 3..5).
        const batchB = await generatePrekeys(3, 6);
        const second = await publishPrekeys(store, 'bob', bob.masterKey, batchB);
        expect(second).toEqual({ accepted: 3, skipped: 3 });

        // The overlapping rows MUST still hold device A's original private keys.
        for (const id of [3, 4, 5]) {
            const row = store.get('bob', id)!;
            const privateKey = await unwrapPrekeyPrivateKey(bob.masterKey, {
                ciphertext_b64: row.ciphertext_b64,
                alg: row.alg,
                nonce_b64: row.nonce_b64,
                version: row.version,
            });
            const originalA = batchA.find((p) => p.id === id)!;
            expect(toBase64(privateKey)).toBe(toBase64(originalA.privateKey));
        }

        // The store now holds the union of both batches, ordered by prekey_id.
        expect(store.list('bob').map((r) => r.prekey_id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });
});

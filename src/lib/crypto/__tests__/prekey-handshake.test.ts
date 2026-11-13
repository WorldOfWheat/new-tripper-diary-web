import { describe, expect, it } from 'vitest';
import {
    performSenderKeyAgreement,
    performReceiverKeyAgreement,
    encryptWithSharedSecret,
    decryptWithSharedSecret,
} from '../friends';
import {
    generateIdentityKeys,
    wrapIdentityPrivateKeys,
    unwrapIdentityPrivateKeys,
    restoreIdentityFromBundle,
    resolveIdentityBundleFromWrapped,
} from '../identity';
import { setupMasterKey } from '../masterKey';
import {
    generatePrekeys,
    signPrekeyPublic,
    verifyPrekeySignature,
    toStoredPrekeys,
    findStoredPrekey,
    wrapPrekeyPrivateKey,
    unwrapPrekeyPrivateKey,
} from '../prekeys';
import { toBase64 } from '../utils';

/**
 * Simulates the full X3DH-style friend handshake where the sender claims one of
 * the recipient's one-time prekeys.
 */
async function setupParties() {
    // Alice (sender) — long-lived identity only
    const alice = await generateIdentityKeys();

    // Bob (recipient) — long-lived identity + a batch of one-time prekeys
    const bob = await generateIdentityKeys();
    const bobPrekeys = await generatePrekeys(1, 5);
    const bobStoredPrekeys = toStoredPrekeys(bobPrekeys);

    // Bob signs each prekey public key with his identity signing key
    const bobSignedPrekeys = [];
    for (const pk of bobPrekeys) {
        bobSignedPrekeys.push({
            prekey_id: pk.id,
            public_key_b64: toBase64(pk.publicKey),
            signature_b64: await signPrekeyPublic(bob.signingKey.privateKey, pk.publicKey),
        });
    }

    return { alice, bob, bobPrekeys, bobStoredPrekeys, bobSignedPrekeys };
}

describe('Crypto: prekey-based X3DH handshake', () => {
    it('should derive the SAME shared secret on both sides when a prekey is used', async () => {
        const { alice, bob, bobPrekeys, bobStoredPrekeys } = await setupParties();

        // Alice claims Bob's first prekey
        const claimed = bobPrekeys[0];

        const sender = await performSenderKeyAgreement(
            alice.keyAgreementKey.privateKey,
            alice.signingKey.privateKey,
            toBase64(bob.keyAgreementKey.publicKey),
            toBase64(claimed.publicKey),
        );

        expect(sender.usedPrekey).toBe(true);

        // Bob looks up the matching private key and completes the DH
        const bobPrekeyPrivate = findStoredPrekey(bobStoredPrekeys, claimed.id);
        expect(bobPrekeyPrivate).not.toBeNull();

        const receiverSecret = await performReceiverKeyAgreement(
            bob.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(alice.signingKey.publicKey),
            toBase64(alice.keyAgreementKey.publicKey),
            bobPrekeyPrivate!,
        );

        expect(Array.from(receiverSecret)).toEqual(Array.from(sender.sharedSecret));
    });

    it('should produce a DIFFERENT shared secret than the legacy single-DH path', async () => {
        const { alice, bob, bobPrekeys } = await setupParties();

        const withPrekey = await performSenderKeyAgreement(
            alice.keyAgreementKey.privateKey,
            alice.signingKey.privateKey,
            toBase64(bob.keyAgreementKey.publicKey),
            toBase64(bobPrekeys[0].publicKey),
        );

        const withoutPrekey = await performSenderKeyAgreement(
            alice.keyAgreementKey.privateKey,
            alice.signingKey.privateKey,
            toBase64(bob.keyAgreementKey.publicKey),
        );

        expect(withPrekey.usedPrekey).toBe(true);
        expect(withoutPrekey.usedPrekey).toBe(false);
        expect(Array.from(withPrekey.sharedSecret)).not.toEqual(
            Array.from(withoutPrekey.sharedSecret),
        );
    });

    it('should still work via the legacy single-DH path when no prekey is available', async () => {
        const { alice, bob } = await setupParties();

        const sender = await performSenderKeyAgreement(
            alice.keyAgreementKey.privateKey,
            alice.signingKey.privateKey,
            toBase64(bob.keyAgreementKey.publicKey),
        );

        const receiverSecret = await performReceiverKeyAgreement(
            bob.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(alice.signingKey.publicKey),
        );

        expect(Array.from(receiverSecret)).toEqual(Array.from(sender.sharedSecret));
    });

    it('should allow encrypting and decrypting a payload with the prekey-derived secret', async () => {
        const { alice, bob, bobPrekeys, bobStoredPrekeys } = await setupParties();
        const claimed = bobPrekeys[0];

        const sender = await performSenderKeyAgreement(
            alice.keyAgreementKey.privateKey,
            alice.signingKey.privateKey,
            toBase64(bob.keyAgreementKey.publicKey),
            toBase64(claimed.publicKey),
        );

        const bobPrekeyPrivate = findStoredPrekey(bobStoredPrekeys, claimed.id)!;
        const receiverSecret = await performReceiverKeyAgreement(
            bob.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(alice.signingKey.publicKey),
            toBase64(alice.keyAgreementKey.publicKey),
            bobPrekeyPrivate,
        );

        const message = new TextEncoder().encode('secret diary entry key');
        const envelope = await encryptWithSharedSecret(sender.sharedSecret, message);
        const decrypted = await decryptWithSharedSecret(receiverSecret, envelope);

        expect(new TextDecoder().decode(decrypted)).toBe('secret diary entry key');
    });

    it('should fail to derive the same secret if the WRONG prekey private key is used', async () => {
        const { alice, bob, bobPrekeys, bobStoredPrekeys } = await setupParties();
        const claimed = bobPrekeys[0];
        const wrongPrekey = bobPrekeys[1];

        const sender = await performSenderKeyAgreement(
            alice.keyAgreementKey.privateKey,
            alice.signingKey.privateKey,
            toBase64(bob.keyAgreementKey.publicKey),
            toBase64(claimed.publicKey),
        );

        const wrongPrivate = findStoredPrekey(bobStoredPrekeys, wrongPrekey.id)!;
        const receiverSecret = await performReceiverKeyAgreement(
            bob.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(alice.signingKey.publicKey),
            toBase64(alice.keyAgreementKey.publicKey),
            wrongPrivate,
        );

        expect(Array.from(receiverSecret)).not.toEqual(Array.from(sender.sharedSecret));
    });

    it('should reject a handshake whose ephemeral key signature was tampered with', async () => {
        const { alice, bob, bobPrekeys, bobStoredPrekeys } = await setupParties();
        const claimed = bobPrekeys[0];

        const sender = await performSenderKeyAgreement(
            alice.keyAgreementKey.privateKey,
            alice.signingKey.privateKey,
            toBase64(bob.keyAgreementKey.publicKey),
            toBase64(claimed.publicKey),
        );

        const bobPrekeyPrivate = findStoredPrekey(bobStoredPrekeys, claimed.id)!;

        await expect(
            performReceiverKeyAgreement(
                bob.keyAgreementKey.privateKey,
                sender.ephemeralPublicKeyB64,
                // Tamper: sign with Bob's key instead of Alice's
                await signPrekeyPublic(bob.signingKey.privateKey, new Uint8Array(32)),
                toBase64(alice.signingKey.publicKey),
                toBase64(alice.keyAgreementKey.publicKey),
                bobPrekeyPrivate,
            ),
        ).rejects.toThrow('Invalid handshake signature');
    });
});

describe('Crypto: prekey private key persistence', () => {
    it('should round-trip a prekey private key through its own wrapped envelope', async () => {
        const masterKey = new Uint8Array(32).fill(7);
        const prekeys = await generatePrekeys(1, 3);

        // Each prekey private key is wrapped INDIVIDUALLY (append-only storage),
        // not bundled together with the identity keys.
        const wrapped = await wrapPrekeyPrivateKey(masterKey, prekeys[0].id, prekeys[0].privateKey);
        expect(wrapped.prekey_id).toBe(prekeys[0].id);

        const recovered = await unwrapPrekeyPrivateKey(masterKey, wrapped);
        expect(toBase64(recovered)).toBe(toBase64(prekeys[0].privateKey));
    });

    it('should fail to unwrap a prekey private key with the wrong master key', async () => {
        const masterKey = new Uint8Array(32).fill(9);
        const wrongKey = new Uint8Array(32).fill(10);
        const prekeys = await generatePrekeys(1, 1);

        const wrapped = await wrapPrekeyPrivateKey(masterKey, prekeys[0].id, prekeys[0].privateKey);
        await expect(unwrapPrekeyPrivateKey(wrongKey, wrapped)).rejects.toThrow();
    });

    it('should keep the identity bundle free of prekey private keys', async () => {
        const masterKey = new Uint8Array(32).fill(11);
        const identity = await generateIdentityKeys();

        // The bundle now only carries the identity keys; prekey private keys live
        // in their own append-only rows.
        const wrapped = await wrapIdentityPrivateKeys(masterKey, identity);
        const { identity: restored, prekeyPrivateKeys } = await resolveIdentityBundleFromWrapped(
            masterKey,
            wrapped,
        );

        expect(prekeyPrivateKeys).toEqual([]);
        expect(toBase64(restored.signingKey.publicKey)).toBe(toBase64(identity.signingKey.publicKey));
    });

    it('should verify a signed prekey and reject a tampered one', async () => {
        const identity = await generateIdentityKeys();
        const [prekey] = await generatePrekeys(1, 1);

        const signature = await signPrekeyPublic(identity.signingKey.privateKey, prekey.publicKey);
        expect(
            await verifyPrekeySignature(identity.signingKey.publicKey, prekey.publicKey, signature),
        ).toBe(true);

        const tampered = new Uint8Array(prekey.publicKey);
        tampered[0] ^= 0xff;
        expect(
            await verifyPrekeySignature(identity.signingKey.publicKey, tampered, signature),
        ).toBe(false);
    });

    it('should keep prekey private keys usable after a master key change (re-key)', async () => {
        const { alice, bob, bobPrekeys } = await setupParties();
        const claimed = bobPrekeys[0];

        // Bob wraps his identity under the OLD master key, and stores the prekey
        // private key in its own append-only row (also under the OLD master key).
        const { masterKey: oldMasterKey } = await setupMasterKey('old-password');
        const oldWrappedIdentity = await wrapIdentityPrivateKeys(oldMasterKey, bob);
        const oldWrappedPrekey = await wrapPrekeyPrivateKey(
            oldMasterKey,
            claimed.id,
            claimed.privateKey,
        );

        // Alice performs the sender-side agreement using the claimed prekey.
        const sender = await performSenderKeyAgreement(
            alice.keyAgreementKey.privateKey,
            alice.signingKey.privateKey,
            toBase64(bob.keyAgreementKey.publicKey),
            toBase64(claimed.publicKey),
        );

        // Bob changes his master key. The re-key MUST re-wrap BOTH the identity
        // bundle and every separately-stored prekey private key, otherwise the
        // in-flight handshake can no longer be completed.
        const { masterKey: newMasterKey } = await setupMasterKey('new-password');

        const bundle = await unwrapIdentityPrivateKeys(oldMasterKey, oldWrappedIdentity);
        const restored = await restoreIdentityFromBundle(bundle);
        const newWrappedIdentity = await wrapIdentityPrivateKeys(newMasterKey, restored);

        // Re-wrap the prekey private key with the new master key.
        const prekeyPrivateKey = await unwrapPrekeyPrivateKey(oldMasterKey, oldWrappedPrekey);
        const newWrappedPrekey = await wrapPrekeyPrivateKey(
            newMasterKey,
            claimed.id,
            prekeyPrivateKey,
        );

        // The identity public keys must be unchanged after the re-key.
        const { identity: restoredIdentity } = await resolveIdentityBundleFromWrapped(
            newMasterKey,
            newWrappedIdentity,
        );
        expect(toBase64(restoredIdentity.signingKey.publicKey)).toBe(
            toBase64(bob.signingKey.publicKey),
        );

        // Bob now unwraps the re-wrapped prekey with the NEW master key and
        // completes the handshake.
        const recoveredPrekey = await unwrapPrekeyPrivateKey(newMasterKey, newWrappedPrekey);
        expect(toBase64(recoveredPrekey)).toBe(toBase64(claimed.privateKey));

        const receiver = await performReceiverKeyAgreement(
            bob.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(alice.signingKey.publicKey),
            toBase64(alice.keyAgreementKey.publicKey),
            recoveredPrekey,
        );

        expect(receiver).toEqual(sender.sharedSecret);

        // The shared secret still round-trips a payload after the re-key.
        const envelope = await encryptWithSharedSecret(sender.sharedSecret, new TextEncoder().encode('after re-key'));
        const decrypted = await decryptWithSharedSecret(receiver, envelope);
        expect(new TextDecoder().decode(decrypted)).toBe('after re-key');
    });
});

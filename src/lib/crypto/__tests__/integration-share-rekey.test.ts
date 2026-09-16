import { describe, expect, it } from 'vitest';
import sodium from 'libsodium-wrappers-sumo';

import {
    generateIdentityKeys,
    wrapIdentityPrivateKeys,
    unwrapIdentityPrivateKeys,
    restoreIdentityFromBundle,
    deriveLegacyIdentityKeys,
    type CryptoIdentity,
    type IdentityPrivateKeyBundle,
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
    encryptEntryKeyForFriend,
    decryptEntryKeyFromFriend,
    encryptWithSharedSecret,
    decryptWithSharedSecret,
} from '../friends';
import { setupMasterKey } from '../masterKey';
import { fromBase64, fromString, ready, toBase64, toString } from '../utils';
import type { CipherEnvelope } from '../types';

/**
 * End-to-end integration test for the "long-lived identity key" fix.
 *
 * Scenario:
 *   1. Alice and Bob each set up a Master Key and a (randomly generated) identity key pair.
 *   2. Alice sends Bob a friend request (sender-side key agreement, signed with her identity key).
 *   3. Bob accepts (receiver-side key agreement) and both derive the SAME shared secret.
 *   4. Alice writes a diary entry and shares it with Bob (entry key wrapped with the shared secret).
 *   5. Alice CHANGES her Master Key (re-key): the identity keys are only re-wrapped, never rotated.
 *   6. After the re-key, BOTH parties must still be able to open the shared diary:
 *      - Alice can still unwrap her own entry key with her new Master Key.
 *      - Bob can still decrypt the shared entry key (his side is untouched).
 *      - Alice's identity public key is unchanged, so the handshake signature still verifies.
 */

interface UserVault {
    name: string;
    password: string;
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
    return { name, password, masterKey, identity, wrappedIdentity };
}

/** Simulates the re-key flow in settings/page.tsx: re-wrap the SAME identity with a new master key. */
async function changeMasterKey(
    vault: UserVault,
    newPassword: string,
): Promise<{ masterKey: Uint8Array; wrappedIdentity: CipherEnvelope }> {
    const { masterKey: newMasterKey } = await setupMasterKey(newPassword);

    let newWrapped: CipherEnvelope;
    try {
        const bundle = await unwrapIdentityPrivateKeys(vault.masterKey, vault.wrappedIdentity);
        const restored = await restoreIdentityFromBundle(bundle);
        newWrapped = await wrapIdentityPrivateKeys(newMasterKey, restored);
    } catch {
        // Legacy fallback: reconstruct the deterministically derived identity.
        const legacy = await deriveLegacyIdentityKeys(vault.masterKey);
        newWrapped = await wrapIdentityPrivateKeys(newMasterKey, legacy);
    }

    return { masterKey: newMasterKey, wrappedIdentity: newWrapped };
}

describe('Integration: friend share survives a master key change', () => {
    it('should let both parties open a shared diary after the owner changes the master key', async () => {
        await ready();

        // ---------------------------------------------------------------------
        // 1. Both users set up their Master Key + long-lived identity keys
        // ---------------------------------------------------------------------
        const alice = await createUser('Alice', 'alice-old-password');
        const bob = await createUser('Bob', 'bob-password');

        const aliceSigningPubBefore = toBase64(alice.identity.signingKey.publicKey);
        const aliceAgreementPubBefore = toBase64(alice.identity.keyAgreementKey.publicKey);

        // ---------------------------------------------------------------------
        // 2. Alice sends a friend request to Bob (sender-side key agreement)
        // ---------------------------------------------------------------------
        const sender = await performSenderKeyAgreement(
            alice.identity.keyAgreementKey.privateKey,
            alice.identity.signingKey.privateKey,
            toBase64(bob.identity.keyAgreementKey.publicKey),
        );

        // ---------------------------------------------------------------------
        // 3. Bob accepts (receiver-side key agreement) and verifies Alice's signature
        // ---------------------------------------------------------------------
        const bobSharedSecret = await performReceiverKeyAgreement(
            bob.identity.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(alice.identity.signingKey.publicKey),
        );

        // Both sides must derive the exact same shared secret
        expect(toBase64(bobSharedSecret)).toBe(toBase64(sender.sharedSecret));

        // Bob can decrypt Alice's handshake greeting
        const greeting = await decryptWithSharedSecret(bobSharedSecret, sender.payloadCipher);
        expect(JSON.parse(toString(greeting)).type).toBe('handshake-v1');

        // ---------------------------------------------------------------------
        // 4. Alice writes a diary entry and shares it with Bob
        // ---------------------------------------------------------------------
        const entryKey = await generateEntryKey();
        const diaryText = 'Dear diary, today I became friends with Bob. 今天交了新朋友！';
        const entryPayload = await encryptEntryPayload(entryKey, fromString(diaryText));

        // Alice wraps the entry key with her Master Key (server-side storage)
        const aliceWrappedEntryKey = await wrapEntryKey(alice.masterKey, entryKey);

        // Alice shares the entry key with Bob via the shared secret
        const sharedEntryKeyEnvelope = await encryptWithSharedSecret(sender.sharedSecret, entryKey);

        // Sanity check BEFORE the re-key: both parties can open the diary
        const aliceEntryKeyBefore = await unwrapEntryKey(alice.masterKey, aliceWrappedEntryKey);
        expect(toBase64(aliceEntryKeyBefore)).toBe(toBase64(entryKey));
        expect(toString(await decryptEntryPayload(aliceEntryKeyBefore, entryPayload))).toBe(diaryText);

        const bobEntryKeyBefore = await decryptWithSharedSecret(bobSharedSecret, sharedEntryKeyEnvelope);
        expect(toBase64(bobEntryKeyBefore)).toBe(toBase64(entryKey));
        expect(toString(await decryptEntryPayload(bobEntryKeyBefore, entryPayload))).toBe(diaryText);

        // ---------------------------------------------------------------------
        // 5. Alice changes her Master Key (re-key)
        // ---------------------------------------------------------------------
        const rekeyed = await changeMasterKey(alice, 'alice-new-password');

        // The identity public keys MUST be unchanged after the re-key
        const aliceSigningPubAfter = toBase64(alice.identity.signingKey.publicKey);
        const aliceAgreementPubAfter = toBase64(alice.identity.keyAgreementKey.publicKey);
        expect(aliceSigningPubAfter).toBe(aliceSigningPubBefore);
        expect(aliceAgreementPubAfter).toBe(aliceAgreementPubBefore);

        // The re-wrapped identity must be decryptable with the NEW master key only
        const restoredBundle: IdentityPrivateKeyBundle = await unwrapIdentityPrivateKeys(
            rekeyed.masterKey,
            rekeyed.wrappedIdentity,
        );
        const restoredIdentity = await restoreIdentityFromBundle(restoredBundle);
        expect(toBase64(restoredIdentity.signingKey.publicKey)).toBe(aliceSigningPubBefore);
        expect(toBase64(restoredIdentity.keyAgreementKey.publicKey)).toBe(aliceAgreementPubBefore);

        // The OLD master key must no longer decrypt the re-wrapped identity
        await expect(
            unwrapIdentityPrivateKeys(alice.masterKey, rekeyed.wrappedIdentity),
        ).rejects.toThrow(/Failed to decrypt/);

        // ---------------------------------------------------------------------
        // 6. Alice re-wraps her entry key with the NEW master key (as the re-key flow does)
        // ---------------------------------------------------------------------
        const aliceEntryKeyAfter = await unwrapEntryKey(alice.masterKey, aliceWrappedEntryKey);
        const aliceRewrappedEntryKey = await wrapEntryKey(rekeyed.masterKey, aliceEntryKeyAfter);

        // ---------------------------------------------------------------------
        // 7. VERIFY: both parties can still open the shared diary
        // ---------------------------------------------------------------------

        // Alice: unwrap with the NEW master key and decrypt the payload
        const aliceFinalEntryKey = await unwrapEntryKey(rekeyed.masterKey, aliceRewrappedEntryKey);
        expect(toBase64(aliceFinalEntryKey)).toBe(toBase64(entryKey));
        expect(toString(await decryptEntryPayload(aliceFinalEntryKey, entryPayload))).toBe(diaryText);

        // Bob: his shared secret is untouched, so he can still decrypt the shared entry key
        const bobFinalEntryKey = await decryptWithSharedSecret(bobSharedSecret, sharedEntryKeyEnvelope);
        expect(toBase64(bobFinalEntryKey)).toBe(toBase64(entryKey));
        expect(toString(await decryptEntryPayload(bobFinalEntryKey, entryPayload))).toBe(diaryText);

        // Cross-check: the entry key Alice recovered equals the one Bob recovered
        expect(toBase64(aliceFinalEntryKey)).toBe(toBase64(bobFinalEntryKey));

        // ---------------------------------------------------------------------
        // 8. A NEW handshake after the re-key must still verify against Alice's
        //    unchanged identity public key (this is what the fix guarantees).
        // ---------------------------------------------------------------------
        const senderAfterRekey = await performSenderKeyAgreement(
            restoredIdentity.keyAgreementKey.privateKey,
            restoredIdentity.signingKey.privateKey,
            toBase64(bob.identity.keyAgreementKey.publicKey),
        );

        const bobSharedSecretAfterRekey = await performReceiverKeyAgreement(
            bob.identity.keyAgreementKey.privateKey,
            senderAfterRekey.ephemeralPublicKeyB64,
            senderAfterRekey.signatureB64,
            aliceSigningPubBefore, // Bob still holds Alice's ORIGINAL public key
        );

        expect(toBase64(bobSharedSecretAfterRekey)).toBe(toBase64(senderAfterRekey.sharedSecret));

        // A second diary shared after the re-key is also readable by both
        const entryKey2 = await generateEntryKey();
        const diaryText2 = 'A second entry written after the master key change.';
        const payload2 = await encryptEntryPayload(entryKey2, fromString(diaryText2));
        const shared2 = await encryptWithSharedSecret(senderAfterRekey.sharedSecret, entryKey2);

        const aliceEntryKey2 = await unwrapEntryKey(
            rekeyed.masterKey,
            await wrapEntryKey(rekeyed.masterKey, entryKey2),
        );
        expect(toString(await decryptEntryPayload(aliceEntryKey2, payload2))).toBe(diaryText2);

        const bobEntryKey2 = await decryptWithSharedSecret(bobSharedSecretAfterRekey, shared2);
        expect(toString(await decryptEntryPayload(bobEntryKey2, payload2))).toBe(diaryText2);
    });

    it('should keep the shared diary readable when the friend secret is re-wrapped during re-key', async () => {
        await ready();

        const alice = await createUser('Alice', 'alice-old-password');
        const bob = await createUser('Bob', 'bob-password');

        // Handshake
        const sender = await performSenderKeyAgreement(
            alice.identity.keyAgreementKey.privateKey,
            alice.identity.signingKey.privateKey,
            toBase64(bob.identity.keyAgreementKey.publicKey),
        );
        const bobSharedSecret = await performReceiverKeyAgreement(
            bob.identity.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(alice.identity.signingKey.publicKey),
        );

        // Alice persists the shared secret wrapped by her master key (server-side friend secret)
        const aliceWrappedFriendSecret = await wrapEntryKey(alice.masterKey, sender.sharedSecret);

        // Alice shares an entry with Bob
        const entryKey = await generateEntryKey();
        const diaryText = 'Shared entry protected by the friend secret.';
        const payload = await encryptEntryPayload(entryKey, fromString(diaryText));
        const sharedEntryKey = await encryptWithSharedSecret(sender.sharedSecret, entryKey);

        // Re-key: re-wrap the friend secret with the new master key
        const rekeyed = await changeMasterKey(alice, 'alice-new-password');
        const friendSecretPlain = await unwrapEntryKey(alice.masterKey, aliceWrappedFriendSecret);
        const aliceRewrappedFriendSecret = await wrapEntryKey(rekeyed.masterKey, friendSecretPlain);

        // Alice recovers the friend secret with the new master key
        const aliceFriendSecretAfter = await unwrapEntryKey(rekeyed.masterKey, aliceRewrappedFriendSecret);
        expect(toBase64(aliceFriendSecretAfter)).toBe(toBase64(sender.sharedSecret));

        // Alice can still decrypt the entry key she shared
        const aliceEntryKey = await decryptWithSharedSecret(aliceFriendSecretAfter, sharedEntryKey);
        expect(toString(await decryptEntryPayload(aliceEntryKey, payload))).toBe(diaryText);

        // Bob is unaffected and can still decrypt the entry key
        const bobEntryKey = await decryptWithSharedSecret(bobSharedSecret, sharedEntryKey);
        expect(toString(await decryptEntryPayload(bobEntryKey, payload))).toBe(diaryText);

        expect(toBase64(aliceEntryKey)).toBe(toBase64(bobEntryKey));
    });

    it('should preserve friend access for a legacy user migrating to the new bundle format', async () => {
        await ready();

        // Legacy user: identity keys were deterministically derived from the master key
        const { masterKey: legacyMasterKey } = await setupMasterKey('legacy-password');
        const legacyIdentity = await deriveLegacyIdentityKeys(legacyMasterKey);
        // Legacy storage: the raw Ed25519 signing key wrapped by the master key
        const legacyWrapped = await wrapIdentityPrivateKeys(legacyMasterKey, legacyIdentity);

        const bob = await createUser('Bob', 'bob-password');

        // Handshake using the legacy identity
        const sender = await performSenderKeyAgreement(
            legacyIdentity.keyAgreementKey.privateKey,
            legacyIdentity.signingKey.privateKey,
            toBase64(bob.identity.keyAgreementKey.publicKey),
        );
        const bobSharedSecret = await performReceiverKeyAgreement(
            bob.identity.keyAgreementKey.privateKey,
            sender.ephemeralPublicKeyB64,
            sender.signatureB64,
            toBase64(legacyIdentity.signingKey.publicKey),
        );

        const entryKey = await generateEntryKey();
        const diaryText = 'Legacy entry shared before migration.';
        const payload = await encryptEntryPayload(entryKey, fromString(diaryText));
        const sharedEntryKey = await encryptWithSharedSecret(sender.sharedSecret, entryKey);

        // Alice persists the shared secret wrapped by her (legacy) master key,
        // exactly like storeSharedSecret() does for cross-device persistence.
        const aliceWrappedFriendSecret = await wrapEntryKey(legacyMasterKey, sender.sharedSecret);

        // Migration + re-key: the legacy identity is reconstructed and re-wrapped
        const { masterKey: newMasterKey } = await setupMasterKey('legacy-new-password');
        const migratedBundle = await unwrapIdentityPrivateKeys(legacyMasterKey, legacyWrapped);
        const migratedIdentity = await restoreIdentityFromBundle(migratedBundle);
        const migratedWrapped = await wrapIdentityPrivateKeys(newMasterKey, migratedIdentity);

        // Public keys must be identical to the legacy ones
        expect(toBase64(migratedIdentity.signingKey.publicKey)).toBe(
            toBase64(legacyIdentity.signingKey.publicKey),
        );
        expect(toBase64(migratedIdentity.keyAgreementKey.publicKey)).toBe(
            toBase64(legacyIdentity.keyAgreementKey.publicKey),
        );

        // Alice re-wraps her stored friend secret with the new master key (re-key flow)
        const aliceFriendSecretPlain = await unwrapEntryKey(legacyMasterKey, aliceWrappedFriendSecret);
        const aliceRewrappedFriendSecret = await wrapEntryKey(newMasterKey, aliceFriendSecretPlain);
        const aliceSharedSecretAfterMigration = await unwrapEntryKey(newMasterKey, aliceRewrappedFriendSecret);

        // The recovered secret must equal the one Bob independently derived
        expect(toBase64(aliceSharedSecretAfterMigration)).toBe(toBase64(bobSharedSecret));

        // Both parties can still open the original shared diary
        const aliceEntryKey = await decryptWithSharedSecret(aliceSharedSecretAfterMigration, sharedEntryKey);
        expect(toString(await decryptEntryPayload(aliceEntryKey, payload))).toBe(diaryText);

        const bobEntryKey = await decryptWithSharedSecret(bobSharedSecret, sharedEntryKey);
        expect(toString(await decryptEntryPayload(bobEntryKey, payload))).toBe(diaryText);

        expect(toBase64(aliceEntryKey)).toBe(toBase64(bobEntryKey));

        // A fresh handshake after migration still verifies against the ORIGINAL public key
        const senderAfterMigration = await performSenderKeyAgreement(
            migratedIdentity.keyAgreementKey.privateKey,
            migratedIdentity.signingKey.privateKey,
            toBase64(bob.identity.keyAgreementKey.publicKey),
        );
        const bobSharedSecretAfter = await performReceiverKeyAgreement(
            bob.identity.keyAgreementKey.privateKey,
            senderAfterMigration.ephemeralPublicKeyB64,
            senderAfterMigration.signatureB64,
            toBase64(legacyIdentity.signingKey.publicKey), // Bob's stored copy
        );
        expect(toBase64(bobSharedSecretAfter)).toBe(toBase64(senderAfterMigration.sharedSecret));

        // The migrated identity is only decryptable with the new master key
        await expect(
            unwrapIdentityPrivateKeys(legacyMasterKey, migratedWrapped),
        ).rejects.toThrow(/Failed to decrypt/);
    });
});

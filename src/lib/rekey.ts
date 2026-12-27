import { api, type ApiEntrySummary, type FriendSecretItem } from "@/lib/api";
import { signChallenge, setupMasterKey } from "@/lib/crypto/masterKey";
import {
    decryptPrivateKey,
    deriveLegacyIdentityKeys,
    encryptPrivateKey,
    InvalidIdentityBundleError,
    restoreIdentityFromBundle,
    unwrapIdentityPrivateKeys,
    wrapIdentityPrivateKeys,
} from "@/lib/crypto/identity";
import {
    entryKeyAad,
    friendSecretAad,
    identityBundleAad,
    isAadEnvelope,
} from "@/lib/crypto/aad";
import { unwrapEntryKey, wrapEntryKey } from "@/lib/crypto/entries";
import {
    rewrapLocalPendingHandshakes,
    syncSharedSecretsToServer,
    uploadLocalPendingHandshakes,
    unwrapPendingHandshakeKey,
    wrapPendingHandshakeKey,
} from "@/lib/crypto/friends";
import { createRecoveryEnvelope } from "@/lib/crypto/recovery";
import type { CipherEnvelope } from "@/lib/crypto/types";
import type { RecoveryKeyDataPayload } from "@/lib/api";

export interface RekeyMasterKeyOptions {
    masterKey: Uint8Array;
    newPassword: string;
    ownerUserId: string;
    /**
     * When set, the new Master Key is wrapped with a recovery-passphrase KEK
     * (same passphrase, fresh salt) and sent atomically with the re-key.
     * When omitted, the server deletes any existing recovery envelope.
     */
    recoveryPassphrase?: string | null;
}

/**
 * Atomically changes the Master Password:
 * - derives the new Master Key from the new password
 * - re-wraps identity keys, entry keys, friend secrets and pending handshakes
 * - optionally re-wraps the new Master Key with the recovery passphrase
 * - commits via POST /me/re-key
 *
 * Returns the new Master Key so the caller can persist it or log out.
 */
export async function rekeyMasterKey({
    masterKey,
    newPassword,
    ownerUserId,
    recoveryPassphrase,
}: RekeyMasterKeyOptions): Promise<Uint8Array> {
    const challenge = await api.getChallenge();
    const challengeId = challenge.challenge_id;
    const challengeB64 = challenge.challenge_b64;
    const oldProofB64 = await signChallenge(masterKey, challengeB64);
    const newSetup = await setupMasterKey(newPassword);

    const sodium = (await import("libsodium-wrappers-sumo")).default;
    await sodium.ready;

    const identity = await api.getCryptoIdentity();
    const identityAad = identityBundleAad(
        ownerUserId,
        identity.identity_version,
        identity.signing_public_key_b64,
        identity.key_agreement_public_key_b64,
    );
    const identityEnvelope = identity.private_keys_wrapped_by_master as CipherEnvelope;

    // Re-wrap the SAME identity private keys with the new Master Key.
    // The identity key pair is long-lived: its public keys must NOT change,
    // otherwise existing friend handshakes break.
    let newPrivateKeysWrapped: CipherEnvelope;
    try {
        const bundle = await unwrapIdentityPrivateKeys(masterKey, identityEnvelope, identityAad);
        const restored = await restoreIdentityFromBundle(bundle);
        newPrivateKeysWrapped = await wrapIdentityPrivateKeys(newSetup.masterKey, restored, identityAad);
    } catch (err) {
        if (!(err instanceof InvalidIdentityBundleError) || isAadEnvelope(identityEnvelope)) {
            throw err;
        }
        // Legacy format: the wrapped payload is the raw Ed25519 signing key.
        // Reconstruct the legacy derived identity so the public keys stay identical.
        const legacyIdentity = await deriveLegacyIdentityKeys(masterKey);
        newPrivateKeysWrapped = await wrapIdentityPrivateKeys(newSetup.masterKey, legacyIdentity, identityAad);
    }

    // Flush any secret that currently exists only in this browser before
    // re-wrapping everything. Failures are retried on the next friends/settings
    // load; they must not silently remain local-only.
    try {
        const sharedSync = await syncSharedSecretsToServer(masterKey, ownerUserId);
        if (sharedSync.failed > 0) {
            console.warn(`${sharedSync.failed} shared secret(s) are still local-only`);
        }
    } catch (err) {
        console.warn("Failed to sync shared secrets before re-key", err);
    }
    try {
        const pendingSync = await uploadLocalPendingHandshakes(masterKey, ownerUserId);
        if (pendingSync.failed > 0) {
            console.warn(`${pendingSync.failed} pending handshake key(s) are still local-only`);
        }
    } catch (err) {
        console.warn("Failed to sync pending handshakes before re-key", err);
    }

    // Fetch all entries (with cursor pagination), friend secrets, and pending
    // handshakes whose ephemeral keys must be re-wrapped.
    const [friendSecretsRes, outgoingRes] = await Promise.all([
        api.getFriendSecrets(),
        // Older servers do not have the outgoing endpoint (and never stored
        // wrapped pending keys), so treat 404 as "none".
        api.getOutgoingRequests(200).catch((err) => {
            if ((err as { statusCode?: number }).statusCode === 404) {
                return { requests: [] };
            }
            throw err;
        }),
    ]);

    // Paginate through all entries to handle any number of diaries
    const allEntries: ApiEntrySummary[] = [];
    let cursor: string | undefined;
    while (true) {
        const page = await api.getEntries({ limit: 200, cursor });
        allEntries.push(...(page.entries || []));
        if (!page.next_cursor) break;
        cursor = page.next_cursor;
    }

    // Re-wrap all entry keys with new master key
    const rewrappedEntries = await Promise.all(
        allEntries.map(async (entry) => {
            const entryDetail = await api.getEntry(entry.entry_id);
            if (!entryDetail.entry_key_wrapped_by_master) return null;
            const entryAad = entryKeyAad(
                ownerUserId,
                entryDetail.payload_objects.text_object_id,
                entryDetail.payload_objects.image_object_ids,
            );
            const entryKey = await unwrapEntryKey(masterKey, entryDetail.entry_key_wrapped_by_master, entryAad);
            const reWrapped = await wrapEntryKey(newSetup.masterKey, entryKey, entryAad);
            return {
                entry_id: entry.entry_id,
                entry_key_ciphertext: reWrapped.ciphertext_b64,
                entry_key_alg: reWrapped.alg,
                entry_key_nonce: reWrapped.nonce_b64,
                entry_key_aad: reWrapped.aad_b64 ?? null,
                entry_key_version: reWrapped.version,
            };
        })
    );

    // Re-wrap all friend secrets
    const rewrappedFriendSecrets = await Promise.all(
        (friendSecretsRes.secrets || []).map(async (fs: FriendSecretItem) => {
            const friendAad = friendSecretAad(ownerUserId, fs.friend_user_id);
            const unwrapped = await decryptPrivateKey(masterKey, {
                ciphertext_b64: fs.wrapped_secret.ciphertext_b64,
                alg: fs.wrapped_secret.alg,
                nonce_b64: fs.wrapped_secret.nonce_b64,
                aad_b64: fs.wrapped_secret.aad_b64,
                version: fs.wrapped_secret.version,
            }, friendAad);
            const reWrapped = await encryptPrivateKey(newSetup.masterKey, unwrapped, friendAad);
            return {
                friend_user_id: fs.friend_user_id,
                ciphertext_b64: reWrapped.ciphertext_b64,
                alg: reWrapped.alg,
                nonce_b64: reWrapped.nonce_b64,
                aad_b64: reWrapped.aad_b64 ?? null,
                version: reWrapped.version,
            };
        })
    );

    // Re-wrap pending-handshake ephemeral keys, if any. A transient failure
    // here must abort the re-key: leaving a key wrapped by the old Master Key
    // would make that handshake unrecoverable.
    const rewrappedPendingHandshakeKeys = await Promise.all(
        (outgoingRes.requests || [])
            .filter((req) => req.has_wrapped_ephemeral_key)
            .map(async (req) => {
                try {
                    const keyRes = await api.getPendingEphemeralKey(req.friend_request_id);
                    const key = await unwrapPendingHandshakeKey(
                        masterKey,
                        keyRes.wrapped_ephemeral_private_key,
                        ownerUserId,
                        req.friend_request_id,
                        req.to_user.user_id,
                    );
                    const reWrapped = await wrapPendingHandshakeKey(
                        newSetup.masterKey,
                        key,
                        ownerUserId,
                        req.friend_request_id,
                        req.to_user.user_id,
                    );
                    return {
                        friend_request_id: req.friend_request_id,
                        ciphertext_b64: reWrapped.ciphertext_b64,
                        alg: reWrapped.alg,
                        nonce_b64: reWrapped.nonce_b64,
                        aad_b64: reWrapped.aad_b64 ?? null,
                        version: reWrapped.version,
                    };
                } catch (err) {
                    // A key that expired or was completed concurrently is
                    // already gone; skip it. Other failures must abort the
                    // re-key so no key stays wrapped by the old Master Key.
                    if ((err as { statusCode?: number }).statusCode === 404) {
                        return null;
                    }
                    throw err;
                }
            })
    );
    const pendingHandshakeKeys = rewrappedPendingHandshakeKeys.filter(
        (key): key is NonNullable<typeof key> => key !== null,
    );

    let newRecoveryKey: RecoveryKeyDataPayload | undefined;
    if (recoveryPassphrase) {
        const recovery = await createRecoveryEnvelope(
            newSetup.masterKey,
            recoveryPassphrase,
            ownerUserId,
        );
        newRecoveryKey = {
            kdf_params: {
                name: "argon2id",
                m: recovery.kdfParams.memlimit,
                t: recovery.kdfParams.opslimit,
                p: 1,
            },
            salt_b64: recovery.kdfParams.salt_b64,
            envelope: recovery.envelope,
        };
    }

    // Single atomic re-key call
    await api.reKey({
        old_challenge_id: challengeId,
        old_proof_b64: oldProofB64,
        new_verifier: {
            verifier_version: 1,
            kdf_params: {
                name: "argon2id",
                m: newSetup.kdfParams.memlimit,
                t: newSetup.kdfParams.opslimit,
                p: 1,
            },
            salt_b64: newSetup.kdfParams.salt_b64,
            verifier_b64: newSetup.verifier_b64,
        },
        new_private_keys_wrapped_by_master: newPrivateKeysWrapped,
        entries: rewrappedEntries.filter((e): e is NonNullable<typeof e> => e !== null),
        friend_secrets: rewrappedFriendSecrets,
        pending_handshake_keys: pendingHandshakeKeys,
        new_recovery_key: newRecoveryKey,
    });

    // Keep locally cached pending handshakes usable with the new key.
    // Best-effort: the server copy is authoritative and can be restored.
    try {
        await rewrapLocalPendingHandshakes(masterKey, newSetup.masterKey, ownerUserId);
    } catch {
        // Ignore local cache failures after the server re-key committed.
    }

    return newSetup.masterKey;
}

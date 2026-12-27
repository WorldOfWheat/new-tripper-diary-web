"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, getApiUrl, type AuthenticationCredentialJSON, type OAuthProviderName, type RegistrationCredentialJSON } from "@/lib/api";
import { secureStorage } from "@/lib/storage";
import { deriveMasterKey, signChallenge, setupMasterKey } from "@/lib/crypto/masterKey";
import {
    generateIdentityKeys,
    InvalidIdentityBundleError,
    unwrapIdentityPrivateKeys,
    wrapIdentityPrivateKeys,
} from "@/lib/crypto/identity";
import { identityBundleAad, isAadEnvelope } from "@/lib/crypto/aad";
import { toBase64 } from "@/lib/crypto/utils";
import type { CipherEnvelope } from "@/lib/crypto/types";
import {
    derivePasskeyKek,
    extractPasskeyPrfOutput,
    passkeyPrfExtensionInput,
    unwrapMasterKeyWithPasskey,
    wrapMasterKeyWithPasskey,
} from "@/lib/crypto/passkey";
import {
    deriveRecoveryKek,
    normalizeRecoveryPassphrase,
    unwrapMasterKeyWithRecovery,
} from "@/lib/crypto/recovery";
import { rekeyMasterKey } from "@/lib/rekey";

/* ------------------------------------------------------------------ */
/*  Types                                                             */
/* ------------------------------------------------------------------ */

export type AuthState =
    | { stage: "loading" }
    | { stage: "unauthenticated" }
    | { stage: "oauth_done"; jwt: string; needsMasterKeySetup: boolean; userId: string; displayName: string }
    | { stage: "authenticated"; jwt: string; masterKey: Uint8Array | null; userId: string; displayName: string };

export interface AuthContextValue {
    state: AuthState;
    startOAuth: (provider: OAuthProviderName) => void;
    handleOAuthCallback: (provider: string, code: string, state?: string) => Promise<void>;
    loginWithPasskey: () => Promise<void>;
    registerPasskey: () => Promise<void>;
    enablePasskeyUnlock: (credentialId: string) => Promise<void>;
    setupMasterPassword: (password: string) => Promise<void>;
    verifyMasterPassword: (password: string) => Promise<void>;
    recoverMasterPassword: (recoveryPassphrase: string, newPassword: string) => Promise<void>;
    logout: () => void;
}

/* ------------------------------------------------------------------ */
/*  IndexedDB keys                                                    */
/* ------------------------------------------------------------------ */

const IDB_USER = "user";
const IDB_MASTER_KEY = "master_key";
const IDB_MASTER_KEY_EXPIRY = "master_key_expiry";
const MASTER_KEY_EXPIRY_MS = 30 * 60 * 1000; // 30 minutes

/** Saves user info to IndexedDB. JWT & refresh token are in httpOnly cookies. */
async function saveSession(_jwt: string, _refreshToken: string, userId: string, displayName: string) {
    await secureStorage.setItem(IDB_USER, JSON.stringify({ userId, displayName }));
}

/** Stores the master key in IndexedDB as hex with expiry timestamp */
async function persistMasterKey(masterKey: Uint8Array) {
    const hex = Array.from(masterKey).map((b) => b.toString(16).padStart(2, "0")).join("");
    await Promise.all([
        secureStorage.setItem(IDB_MASTER_KEY, hex),
        secureStorage.setItem(IDB_MASTER_KEY_EXPIRY, String(Date.now() + MASTER_KEY_EXPIRY_MS)),
    ]);
}

/** Loads master key from IndexedDB if not expired */
async function loadPersistedMasterKey(): Promise<Uint8Array | null> {
    try {
        const [hex, expiresAtStr] = await Promise.all([
            secureStorage.getItem(IDB_MASTER_KEY),
            secureStorage.getItem(IDB_MASTER_KEY_EXPIRY),
        ]);
        if (!hex || !expiresAtStr) return null;
        if (Date.now() > Number(expiresAtStr)) {
            await Promise.all([
                secureStorage.removeItem(IDB_MASTER_KEY),
                secureStorage.removeItem(IDB_MASTER_KEY_EXPIRY),
            ]);
            return null;
        }
        const bytes = new Uint8Array(32);
        for (let i = 0; i < 32; i++) {
            bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
        }
        return bytes;
    } catch {
        return null;
    }
}

/** Loads user info from IndexedDB. JWT is read from the httpOnly cookie by the server. */
async function loadStoredSession(): Promise<{ jwt: string; userId: string; displayName: string } | null> {
    if (typeof window === "undefined") return null;
    try {
        const userStr = await secureStorage.getItem(IDB_USER);
        if (userStr) {
            const parsed = JSON.parse(userStr);
            // JWT is in httpOnly cookie — use a dummy marker since the server reads it from the cookie
            return { jwt: "cookie", userId: parsed.userId, displayName: parsed.displayName };
        }
    } catch {
        // corrupted data
    }
    return null;
}

function base64UrlToBytes(value: string): Uint8Array {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}

/**
 * Requests a PRF evaluation for a specific credential. Some authenticators only
 * return PRF output on assertions, not on registration. Returns null when the
 * authenticator does not support PRF or the user cancels.
 */
async function requestPasskeyPrfAssertion(credentialIdBytes: Uint8Array): Promise<Uint8Array | null> {
    try {
        const extensions = await passkeyPrfExtensionInput();
        const credentialId = new Uint8Array(credentialIdBytes.length);
        credentialId.set(credentialIdBytes);
        const assertion = await navigator.credentials.get({
            publicKey: {
                challenge: crypto.getRandomValues(new Uint8Array(32)),
                allowCredentials: [{ id: credentialId, type: "public-key" }],
                userVerification: "preferred",
                extensions,
            },
        });
        if (!assertion) return null;
        return extractPasskeyPrfOutput(assertion as PublicKeyCredential).output;
    } catch (err) {
        console.warn("Passkey PRF assertion failed:", err);
        return null;
    }
}

/** Wraps the Master Key with a passkey PRF output and uploads the envelope. */
async function uploadWrappedMasterKey(params: {
    masterKey: Uint8Array;
    userId: string;
    credentialId: string;
    prfOutput: Uint8Array;
}): Promise<boolean> {
    try {
        const kek = await derivePasskeyKek(params.prfOutput, params.userId, params.credentialId);
        const envelope = await wrapMasterKeyWithPasskey(
            params.masterKey,
            kek,
            params.userId,
            params.credentialId,
        );
        await api.passkeyPutKeyEnvelope(params.credentialId, envelope);
        return true;
    } catch (err) {
        console.warn("Failed to upload passkey-wrapped master key:", err);
        return false;
    }
}

async function clearSession() {
    await Promise.all([
        secureStorage.removeItem(IDB_USER),
        secureStorage.removeItem(IDB_MASTER_KEY),
        secureStorage.removeItem(IDB_MASTER_KEY_EXPIRY),
    ]);
    // Decrypted entry text in the local search index must not outlive the session.
    try {
        const { clearSearchIndex } = await import("@/lib/searchIndex");
        await clearSearchIndex();
    } catch {
        // Best-effort cleanup.
    }
}

/**
 * One-time migration for users created before the "fixed identity key pair" change.
 *
 * Legacy users had their identity keys DERIVED from the Master Key, and only the
 * Ed25519 signing key was wrapped. We detect that format, reconstruct the legacy
 * derived identity (so the public keys stay identical), and re-upload it wrapped
 * as the new bundle format. This is idempotent: new-format users are skipped.
 */
async function migrateLegacyIdentityIfNeeded(masterKey: Uint8Array, ownerUserId: string): Promise<void> {
    try {
        const identity = await api.getCryptoIdentity();
        const wrappedEnvelope = identity.private_keys_wrapped_by_master as CipherEnvelope;
        const aad = identityBundleAad(
            ownerUserId,
            identity.identity_version,
            identity.signing_public_key_b64,
            identity.key_agreement_public_key_b64,
        );

        // Already in the new bundle format → nothing to do
        try {
            await unwrapIdentityPrivateKeys(masterKey, wrappedEnvelope, aad);
            return;
        } catch (err) {
            // Only a legacy v1 raw-key payload is eligible for migration. A
            // failed AEAD/AAD check or a tampered v2 envelope must not be
            // silently replaced with derived keys.
            if (isAadEnvelope(wrappedEnvelope) || !(err instanceof InvalidIdentityBundleError)) {
                console.warn("Identity migration skipped: wrapped identity failed integrity checks.");
                return;
            }
        }

        const { deriveLegacyIdentityKeys, wrapIdentityPrivateKeys: wrapBundle } =
            await import("@/lib/crypto/identity");

        // Reconstruct the exact same derived keys the legacy code would have produced
        const legacyIdentity = await deriveLegacyIdentityKeys(masterKey);

        // Sanity check: the derived public keys must match what the server has,
        // otherwise we would silently overwrite a different identity.
        if (
            toBase64(legacyIdentity.signingKey.publicKey) !== identity.signing_public_key_b64 ||
            toBase64(legacyIdentity.keyAgreementKey.publicKey) !== identity.key_agreement_public_key_b64
        ) {
            console.warn("Identity migration skipped: derived public keys do not match server record.");
            return;
        }

        const wrapped = await wrapBundle(masterKey, legacyIdentity, aad);
        await api.setCryptoIdentity({
            identity_version: identity.identity_version,
            signing_public_key_b64: identity.signing_public_key_b64,
            key_agreement_public_key_b64: identity.key_agreement_public_key_b64,
            private_keys_wrapped_by_master: wrapped,
            device_label: identity.device_label,
        });
        console.log("Identity migrated to fixed-key bundle format.");
    } catch (err) {
        // Best-effort migration — never block login on failure
        console.warn("Identity migration failed:", err);
    }
}

/* ------------------------------------------------------------------ */
/*  Context                                                           */
/* ------------------------------------------------------------------ */

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error("useAuth must be used within AuthProvider");
    return ctx;
}

/* ------------------------------------------------------------------ */
/*  Provider                                                          */
/* ------------------------------------------------------------------ */

export function AuthProvider({ children }: { children: React.ReactNode }) {
    const [state, setState] = useState<AuthState>({ stage: "loading" });
    // `stateRef` mirrors `state` for use inside async callbacks. It is synced
    // in an effect (not during render) because refs must not be written while
    // rendering (react-hooks/refs).
    const stateRef = useRef<AuthState>(state);
    useEffect(() => {
        stateRef.current = state;
    }, [state]);

    /** Calls /me to check if the current session (via httpOnly cookie) is valid, returns user info */
    async function fetchMeWithCookie(): Promise<{ jwt: string; userId: string; displayName: string } | null> {
        try {
            const res = await fetch(`${getApiUrl()}/api/v1/me`, {
                credentials: 'include',
            });
            if (res.ok) {
                const data = await res.json();
                return { jwt: "cookie", userId: data.user_id, displayName: data.display_name };
            }
        } catch {
            // offline
        }
        return null;
    }

    /** Checks if master key is setup by hitting the challenge endpoint with the cookie */
    async function checkMasterKeySetupFromCookie(): Promise<"setup_needed" | "setup_not_needed" | "auth_error"> {
        try {
            const res = await fetch(
                `${getApiUrl()}/api/v1/me/master-key/challenge`,
                { credentials: 'include' }
            );
            if (res.status === 200) return "setup_not_needed";
            if (res.status === 404) return "setup_needed";
            // 401 = session expired
            return "auth_error";
        } catch {
            return "auth_error";
        }
    }

    /* ---------- restore persisted session on mount ---------- */
    useEffect(() => {
        let cancelled = false;
        const restore = async () => {
            // Try to restore from IndexedDB user info first
            const stored = await loadStoredSession();
            if (cancelled) return;

            // If we have stored user info, try to validate the httpOnly cookie session
            if (stored) {
                const me = await fetchMeWithCookie();
                if (cancelled) return;
                if (me) {
                    setState({
                        stage: "oauth_done",
                        jwt: "cookie",
                        needsMasterKeySetup: false,
                        userId: me.userId,
                        displayName: me.displayName,
                    });
                    const setupStatus = await checkMasterKeySetupFromCookie();
                    if (cancelled) return;
                    if (setupStatus === "setup_needed") {
                        // User is authenticated but has no master key verifier → show setup UI
                        setState({
                            stage: "oauth_done",
                            jwt: "cookie",
                            needsMasterKeySetup: true,
                            userId: me.userId,
                            displayName: me.displayName,
                        });
                    } else if (setupStatus === "auth_error") {
                        await clearSession();
                        setState({ stage: "unauthenticated" });
                    } else {
                        const persistedKey = await loadPersistedMasterKey();
                        if (persistedKey) {
                            setState({ stage: "authenticated", jwt: "cookie", masterKey: persistedKey, userId: me.userId, displayName: me.displayName });
                        } else {
                            setState({ stage: "authenticated", jwt: "cookie", masterKey: null, userId: me.userId, displayName: me.displayName });
                        }
                    }
                    return;
                }
            }

            // No stored session or cookie invalid
            setState({ stage: "unauthenticated" });
        };
        restore();
        return () => { cancelled = true; };
    }, []);

    /* ---------- OAuth ---------- */
    const startOAuth = useCallback(async (provider: OAuthProviderName) => {
        try {
            const providersRes = await api.getOAuthProviders();
            const target = providersRes.providers.find((p) => p.provider === provider);
            if (target) {
                window.location.href = target.auth_url;
            } else {
                console.error(`OAuth provider "${provider}" not found in provider list`);
            }
        } catch (err) {
            console.error("Failed to get OAuth providers:", err);
        }
    }, []);

    const handleOAuthCallback = useCallback(async (provider: string, code: string, state?: string) => {
        setState({ stage: "loading" });
        try {
            const data = await api.oauthCallback({
                provider: provider as OAuthProviderName,
                code,
                redirect_uri: window.location.origin + "/auth/login",
                state: state || "",
            });

            const jwt = data.access_token;
            const refreshToken = data.refresh_token;
            const userId = data.user?.user_id || "me";
            const displayName = data.user?.display_name || "User";

            await saveSession(jwt, refreshToken, userId, displayName);

            const needsSetup = data.onboarding_required;
            setState({
                stage: "oauth_done",
                jwt,
                needsMasterKeySetup: needsSetup,
                userId,
                displayName,
            });
        } catch (err: unknown) {
            console.error("OAuth callback error:", err);
            setState({ stage: "unauthenticated" });
            throw err;
        }
    }, []);

    /* ---------- Master Key ---------- */
    const setupMasterPassword = useCallback(async (password: string) => {
        const current = stateRef.current;
        const canSetup =
            current.stage === "oauth_done" ||
            (current.stage === "authenticated" && current.masterKey === null);
        if (!canSetup) return;
        const { jwt, userId, displayName } = current;
        setState({ stage: "loading" });
        try {
            const { masterKey: mk, kdfParams, verifier_b64 } = await setupMasterKey(password);

            await api.setVerifier({
                verifier_version: 1,
                kdf_params: {
                    name: "argon2id" as const,
                    m: kdfParams.memlimit,
                    t: kdfParams.opslimit,
                    p: 1,
                },
                salt_b64: kdfParams.salt_b64,
                verifier_b64,
            });

            // Generate a RANDOM, long-lived identity key pair.
            // It is generated exactly once and then protected (wrapped) by the Master Key.
            // Changing the Master Key later only re-wraps these same keys, so the
            // identity public keys stay stable.
            const identity = await generateIdentityKeys();

            // Wrap the identity private keys (Ed25519 signing + X25519 agreement)
            // with the Master Key. There are no prekeys: handshakes are interactive.
            const signingPublicKeyB64 = toBase64(identity.signingKey.publicKey);
            const agreementPublicKeyB64 = toBase64(identity.keyAgreementKey.publicKey);
            const wrappedIdentity = await wrapIdentityPrivateKeys(
                mk,
                identity,
                identityBundleAad(userId, 1, signingPublicKeyB64, agreementPublicKeyB64),
            );

            await api.setCryptoIdentity({
                identity_version: 1,
                signing_public_key_b64: signingPublicKeyB64,
                key_agreement_public_key_b64: agreementPublicKeyB64,
                private_keys_wrapped_by_master: wrappedIdentity,
                device_label: navigator.userAgent?.slice(0, 128) || "web",
            });

            await persistMasterKey(mk);
            setState({ stage: "authenticated", jwt, masterKey: mk, userId, displayName });
        } catch (err) {
            console.error("Master key setup error:", err);
            setState({ stage: "oauth_done", jwt, needsMasterKeySetup: false, userId, displayName });
        }
    }, []);

    const verifyMasterPassword = useCallback(async (password: string) => {
        const current = stateRef.current;
        const isValidStage =
            current.stage === "oauth_done" ||
            (current.stage === "authenticated" && current.masterKey === null);
        if (!isValidStage) return;

        const { jwt, userId, displayName } = current;
        const needsMasterKeySetup = current.stage === "oauth_done" ? current.needsMasterKeySetup : false;
        setState({ stage: "loading" });
        try {
            const challenge = await api.getChallenge();

            const kdfParams: { salt_b64?: string } = {};
            if (challenge.salt_b64) {
                kdfParams.salt_b64 = challenge.salt_b64;
            }

            const { masterKey: mk } = await deriveMasterKey(password, kdfParams);
            const proof = await signChallenge(mk, challenge.challenge_b64);
            const result = await api.verifyChallenge(challenge.challenge_id, proof);

            if (!result.valid) {
                throw new Error("Invalid master password");
            }

            // Best-effort: upgrade legacy (derived) identities to the fixed-key bundle format.
            // Runs before we hand control back so subsequent handshakes use the new format.
            await migrateLegacyIdentityIfNeeded(mk, userId);

            await persistMasterKey(mk);
            setState({ stage: "authenticated", jwt, masterKey: mk, userId, displayName });
        } catch (err) {
            console.error("Master key verify error:", err);
            // If the server says master key hasn't been set up, transition to setup mode
            if (err instanceof Error && (err as { errorCode?: string }).errorCode === "master_key_not_setup") {
                setState({ stage: "oauth_done", jwt, needsMasterKeySetup: true, userId, displayName });
                return;
            }
            if (current.stage === "oauth_done") {
                setState({ stage: "oauth_done", jwt, needsMasterKeySetup, userId, displayName });
            } else {
                setState({ stage: "authenticated", jwt, masterKey: null, userId, displayName });
            }
            throw err;
        }
    }, []);

    /**
     * Unlocks the Master Key with the recovery passphrase and immediately
     * re-keys to a new master password. The same recovery passphrase is
     * re-wrapped around the new Master Key so recovery stays configured.
     */
    const recoverMasterPassword = useCallback(async (recoveryPassphrase: string, newPassword: string) => {
        const current = stateRef.current;
        const isValidStage =
            current.stage === "oauth_done" ||
            (current.stage === "authenticated" && current.masterKey === null);
        if (!isValidStage) return;

        const { jwt, userId, displayName } = current;
        const needsMasterKeySetup = current.stage === "oauth_done" ? current.needsMasterKeySetup : false;
        setState({ stage: "loading" });
        try {
            const status = await api.getRecoveryKey();
            if (!status.configured || !status.envelope || !status.salt_b64 || !status.kdf_params) {
                throw new Error("Recovery passphrase is not configured for this account.");
            }

            const kek = await deriveRecoveryKek(
                recoveryPassphrase,
                {
                    salt_b64: status.salt_b64,
                    opslimit: status.kdf_params.t,
                    memlimit: status.kdf_params.m,
                },
                userId,
            );
            const recoveredMasterKey = await unwrapMasterKeyWithRecovery(status.envelope, kek, userId);

            const challenge = await api.getChallenge();
            const proof = await signChallenge(recoveredMasterKey, challenge.challenge_b64);
            const result = await api.verifyChallenge(challenge.challenge_id, proof);
            if (!result.valid) {
                throw new Error("Invalid recovery passphrase");
            }

            const newMasterKey = await rekeyMasterKey({
                masterKey: recoveredMasterKey,
                newPassword,
                ownerUserId: userId,
                recoveryPassphrase: normalizeRecoveryPassphrase(recoveryPassphrase),
            });

            await migrateLegacyIdentityIfNeeded(newMasterKey, userId);
            await persistMasterKey(newMasterKey);
            setState({ stage: "authenticated", jwt, masterKey: newMasterKey, userId, displayName });
        } catch (err) {
            console.error("Recovery passphrase error:", err);
            if (current.stage === "oauth_done") {
                setState({ stage: "oauth_done", jwt, needsMasterKeySetup, userId, displayName });
            } else {
                setState({ stage: "authenticated", jwt, masterKey: null, userId, displayName });
            }
            throw err;
        }
    }, []);

    const logout = useCallback(async () => {
        // Clear session on client side; server will clear the httpOnly cookies via /auth/logout
        try {
            await api.logout();
        } catch {
            // ignore
        }
        await clearSession();
        setState({ stage: "unauthenticated" });
    }, []);

    /* ---------- Passkey ---------- */
    const loginWithPasskey = useCallback(async () => {
        setState({ stage: "loading" });
        try {
            // 1. Begin passkey login — get challenge from server
            const { request_options } = await api.passkeyLoginBegin();

            // 2. Ask browser for passkey assertion, requesting a PRF evaluation so
            //    passkeys configured for unlock can unwrap the Master Key locally.
            const prfExtensions = await passkeyPrfExtensionInput();
            const credential = await navigator.credentials.get({
                publicKey: {
                    challenge: Uint8Array.from(atob(request_options.challenge), (c) => c.charCodeAt(0)),
                    rpId: request_options.rpId,
                    userVerification: request_options.userVerification,
                    timeout: request_options.timeout,
                    extensions: prfExtensions,
                },
            });

            if (!credential) {
                throw new Error("Passkey assertion failed");
            }

            // 3. Convert credential to JSON for the API
            const pkCred = credential as PublicKeyCredential;
            const assertion = pkCred.response as AuthenticatorAssertionResponse;
            // Extract PRF output for local Master Key unlock, but never forward it
            // to the server.
            const prfOutput = extractPasskeyPrfOutput(pkCred).output;

            const credentialJson: AuthenticationCredentialJSON = {
                id: pkCred.id,
                rawId: btoa(String.fromCharCode(...new Uint8Array(pkCred.rawId))),
                type: pkCred.type as PublicKeyCredentialType,
                response: {
                    clientDataJSON: btoa(String.fromCharCode(...new Uint8Array(assertion.clientDataJSON))),
                    authenticatorData: btoa(String.fromCharCode(...new Uint8Array(assertion.authenticatorData))),
                    signature: btoa(String.fromCharCode(...new Uint8Array(assertion.signature))),
                },
                clientExtensionResults: {},
            };

            // 4. Complete passkey login
            const data = await api.passkeyLoginComplete(credentialJson);

            const jwt = data.access_token;
            const refreshToken = data.refresh_token;
            const userId = data.user?.user_id || "me";
            const displayName = data.user?.display_name || "User";

            await saveSession(jwt, refreshToken, userId, displayName);

            const needsSetup = data.onboarding_required;

            // 5. If this passkey has a wrapped Master Key and PRF output is
            //    available, unlock locally and skip the master password screen.
            if (!needsSetup && data.key_envelope && prfOutput) {
                try {
                    const kek = await derivePasskeyKek(prfOutput, userId, pkCred.id);
                    const mk = await unwrapMasterKeyWithPasskey(
                        data.key_envelope,
                        kek,
                        userId,
                        pkCred.id,
                    );
                    const challenge = await api.getChallenge();
                    const proof = await signChallenge(mk, challenge.challenge_b64);
                    const verifyResult = await api.verifyChallenge(challenge.challenge_id, proof);
                    if (!verifyResult.valid) {
                        throw new Error("Unwrapped master key does not match verifier");
                    }
                    await migrateLegacyIdentityIfNeeded(mk, userId);
                    await persistMasterKey(mk);
                    setState({ stage: "authenticated", jwt, masterKey: mk, userId, displayName });
                    return;
                } catch (err) {
                    console.warn("Passkey master key unlock failed; falling back to master password:", err);
                }
            }

            setState({
                stage: "oauth_done",
                jwt,
                needsMasterKeySetup: needsSetup,
                userId,
                displayName,
            });
        } catch (err: unknown) {
            console.error("Passkey login error:", err);
            setState({ stage: "unauthenticated" });
            throw err;
        }
    }, []);

    const registerPasskey = useCallback(async () => {
        const current = stateRef.current;
        if (current.stage !== "oauth_done" && current.stage !== "authenticated") {
            console.error("Cannot register passkey: not authenticated");
            return;
        }

        try {
            // 1. Begin passkey registration
            const { creation_options, challenge_id } = await api.passkeyRegisterBegin();

            // 2. Helper: convert base64 string to ArrayBuffer
            const b64ToArrayBuffer = (b64: string): ArrayBuffer => {
                const binary = atob(b64);
                const bytes = new Uint8Array(binary.length);
                for (let i = 0; i < binary.length; i++) {
                    bytes[i] = binary.charCodeAt(i);
                }
                return bytes.buffer as ArrayBuffer;
            };

            // 3. Build WebAuthn creation options
            const prfExtensions = await passkeyPrfExtensionInput();
            const publicKey: PublicKeyCredentialCreationOptions = {
                rp: creation_options.rp,
                user: {
                    id: b64ToArrayBuffer(creation_options.user.id),
                    name: creation_options.user.name,
                    displayName: creation_options.user.displayName,
                },
                challenge: b64ToArrayBuffer(creation_options.challenge),
                pubKeyCredParams: creation_options.pubKeyCredParams.map((p) => ({
                    alg: p.alg,
                    type: p.type,
                })),
                timeout: creation_options.timeout,
                attestation: creation_options.attestation,
                authenticatorSelection: {
                    userVerification: "preferred",
                    residentKey: "preferred",
                },
                extensions: prfExtensions,
            };

            // 4. Ask browser to create a passkey
            const credential = await navigator.credentials.create({
                publicKey,
            });

            if (!credential) {
                throw new Error("Passkey creation failed: browser returned null. Ensure your device supports WebAuthn and this site uses HTTPS (localhost is also OK).");
            }

            // 5. Convert credential to JSON for the API
            const pkCred = credential as PublicKeyCredential;
            const attestation = pkCred.response as AuthenticatorAttestationResponse;

            const abToB64 = (ab: ArrayBuffer): string => {
                const bytes = new Uint8Array(ab);
                let binary = "";
                for (let i = 0; i < bytes.byteLength; i++) {
                    binary += String.fromCharCode(bytes[i]);
                }
                return btoa(binary);
            };

            const credentialJson: RegistrationCredentialJSON = {
                id: pkCred.id,
                rawId: abToB64(pkCred.rawId),
                type: pkCred.type as PublicKeyCredentialType,
                response: {
                    clientDataJSON: abToB64(attestation.clientDataJSON),
                    attestationObject: abToB64(attestation.attestationObject),
                },
                // Never forward PRF outputs to the server.
                clientExtensionResults: {},
                transports: attestation.getTransports?.() ?? [],
                displayName: creation_options.user.displayName || "Passkey",
            };

            // 6. Complete passkey registration
            await api.passkeyRegisterComplete(credentialJson, challenge_id);

            // 7. Best-effort: if the Master Key is unlocked and the authenticator
            //    supports PRF, wrap the Master Key with this passkey so future
            //    logins can skip the master password.
            const current = stateRef.current;
            if (current.stage === "authenticated" && current.masterKey) {
                let prfOutput = extractPasskeyPrfOutput(pkCred).output;
                if (!prfOutput) {
                    prfOutput = await requestPasskeyPrfAssertion(new Uint8Array(pkCred.rawId));
                }
                if (prfOutput) {
                    await uploadWrappedMasterKey({
                        masterKey: current.masterKey,
                        userId: current.userId,
                        credentialId: pkCred.id,
                        prfOutput,
                    });
                } else {
                    console.warn("Passkey does not support PRF unlock; registered for login only.");
                }
            }
        } catch (err: unknown) {
            console.error("Passkey registration error:", err);
            throw err;
        }
    }, []);

    const enablePasskeyUnlock = useCallback(async (credentialId: string): Promise<void> => {
        const current = stateRef.current;
        if (current.stage !== "authenticated" || !current.masterKey) {
            throw new Error("Master key must be unlocked to enable passkey unlock.");
        }
        const prfOutput = await requestPasskeyPrfAssertion(base64UrlToBytes(credentialId));
        if (!prfOutput) {
            throw new Error("This passkey does not support PRF unlock.");
        }
        const ok = await uploadWrappedMasterKey({
            masterKey: current.masterKey,
            userId: current.userId,
            credentialId,
            prfOutput,
        });
        if (!ok) {
            throw new Error("Failed to store passkey unlock envelope.");
        }
    }, []);

    const value = useMemo<AuthContextValue>(
        () => ({ state, startOAuth, handleOAuthCallback, loginWithPasskey, registerPasskey, enablePasskeyUnlock, setupMasterPassword, verifyMasterPassword, recoverMasterPassword, logout }),
        [state, startOAuth, handleOAuthCallback, loginWithPasskey, registerPasskey, enablePasskeyUnlock, setupMasterPassword, verifyMasterPassword, recoverMasterPassword, logout]
    );

    return <AuthContext value={value}>{children}</AuthContext>;
}
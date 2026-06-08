"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { secureStorage } from "@/lib/storage";
import { deriveMasterKey, signChallenge, setupMasterKey } from "@/lib/crypto/masterKey";
import { encryptPrivateKey } from "@/lib/crypto/identity";
import { toBase64 } from "@/lib/crypto/utils";
import { generatePrekeys, signPrekeyPublic } from "@/lib/crypto/prekeys";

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
    startOAuth: (provider: "google" | "github") => void;
    handleOAuthCallback: (provider: string, code: string) => Promise<void>;
    loginWithPasskey: () => Promise<void>;
    registerPasskey: () => Promise<void>;
    setupMasterPassword: (password: string) => Promise<void>;
    verifyMasterPassword: (password: string) => Promise<void>;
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

async function clearSession() {
    await Promise.all([
        secureStorage.removeItem(IDB_USER),
        secureStorage.removeItem(IDB_MASTER_KEY),
        secureStorage.removeItem(IDB_MASTER_KEY_EXPIRY),
    ]);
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
    const stateRef = useRef<AuthState>(state);
    stateRef.current = state;

    /** Calls /me to check if the current session (via httpOnly cookie) is valid, returns user info */
    async function fetchMeWithCookie(): Promise<{ jwt: string; userId: string; displayName: string } | null> {
        try {
            const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"}/api/v1/me`, {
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
    async function checkMasterKeySetupFromCookie(): Promise<boolean> {
        try {
            const res = await fetch(
                `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"}/api/v1/me/master-key/challenge`,
                { credentials: 'include' }
            );
            return res.status === 404 || res.status === 401;
        } catch {
            return false;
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
                    const needsSetup = await checkMasterKeySetupFromCookie();
                    if (cancelled) return;
                    if (needsSetup) {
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
    const startOAuth = useCallback(async (provider: "google" | "github") => {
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

    const handleOAuthCallback = useCallback(async (provider: string, code: string) => {
        setState({ stage: "loading" });
        try {
            const data = await api.oauthCallback({
                provider: provider as "google" | "github",
                code,
                redirect_uri: window.location.origin + "/auth/login",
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

            const sodium = (await import("libsodium-wrappers-sumo")).default;
            await sodium.ready;

            // Derive identity keys deterministically from master key (Ed25519 seed)
            const identitySigningKeyPair = sodium.crypto_sign_seed_keypair(mk);
            const signingPrivateKey = identitySigningKeyPair.privateKey;
            const signingPublicKey = identitySigningKeyPair.publicKey;

            // Convert Ed25519 signing key to X25519 key agreement key
            const keyAgreementPrivateKey = sodium.crypto_sign_ed25519_sk_to_curve25519(signingPrivateKey);
            const keyAgreementPublicKey = sodium.crypto_sign_ed25519_pk_to_curve25519(signingPublicKey);

            const wrappedSigning = await encryptPrivateKey(mk, signingPrivateKey);

            const signingPubB64 = toBase64(signingPublicKey);
            const agreementPubB64 = toBase64(keyAgreementPublicKey);

            await api.setCryptoIdentity({
                identity_version: 1,
                signing_public_key_b64: signingPubB64,
                key_agreement_public_key_b64: agreementPubB64,
                private_keys_wrapped_by_master: wrappedSigning,
                device_label: navigator.userAgent?.slice(0, 128) || "web",
            });

            const prekeys = await generatePrekeys(1, 50);
            const signedPrekeys = [];
            for (const pk of prekeys) {
                const signature = await signPrekeyPublic(signingPrivateKey, pk.publicKey);
                signedPrekeys.push({
                    prekey_id: pk.id,
                    public_key_b64: sodium.to_base64(pk.publicKey, sodium.base64_variants.ORIGINAL),
                    signature_b64: signature,
                });
            }

            await api.uploadPrekeys({
                identity_version: 1,
                prekeys: signedPrekeys,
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

            await persistMasterKey(mk);
            setState({ stage: "authenticated", jwt, masterKey: mk, userId, displayName });
        } catch (err) {
            console.error("Master key verify error:", err);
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

            // 2. Ask browser for passkey assertion
            const credential = await navigator.credentials.get({
                publicKey: {
                    challenge: Uint8Array.from(atob(request_options.challenge), (c) => c.charCodeAt(0)),
                    rpId: request_options.rpId,
                    userVerification: request_options.userVerification,
                    timeout: request_options.timeout,
                },
            });

            if (!credential) {
                throw new Error("Passkey assertion failed");
            }

            // 3. Convert credential to JSON for the API
            const pkCred = credential as PublicKeyCredential;
            const assertion = pkCred.response as AuthenticatorAssertionResponse;

            const credentialJson = {
                id: pkCred.id,
                rawId: btoa(String.fromCharCode(...new Uint8Array(pkCred.rawId))),
                type: pkCred.type,
                response: {
                    clientDataJSON: btoa(String.fromCharCode(...new Uint8Array(assertion.clientDataJSON))),
                    authenticatorData: btoa(String.fromCharCode(...new Uint8Array(assertion.authenticatorData))),
                    signature: btoa(String.fromCharCode(...new Uint8Array(assertion.signature))),
                },
                clientExtensionResults: pkCred.getClientExtensionResults(),
            };

            // 4. Complete passkey login
            const data = await api.passkeyLoginComplete(credentialJson);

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
            const { creation_options } = await api.passkeyRegisterBegin();

            // 2. Ask browser to create a passkey
            const publicKeyCredentialCreationOptions: PublicKeyCredentialCreationOptions = {
                rp: creation_options.rp,
                user: {
                    id: Uint8Array.from(atob(creation_options.user.id), (c) => c.charCodeAt(0)),
                    name: creation_options.user.name,
                    displayName: creation_options.user.displayName,
                },
                challenge: Uint8Array.from(atob(creation_options.challenge), (c) => c.charCodeAt(0)),
                pubKeyCredParams: creation_options.pubKeyCredParams,
                timeout: creation_options.timeout,
                attestation: creation_options.attestation,
                authenticatorSelection: creation_options.authenticatorSelection,
            };

            const credential = await navigator.credentials.create({
                publicKey: publicKeyCredentialCreationOptions,
            });

            if (!credential) {
                throw new Error("Passkey creation failed");
            }

            // 3. Convert credential to JSON for the API
            const pkCred = credential as PublicKeyCredential;
            const attestation = pkCred.response as AuthenticatorAttestationResponse;
            const decoder = new TextDecoder();

            const credentialJson = {
                id: pkCred.id,
                rawId: btoa(String.fromCharCode(...new Uint8Array(pkCred.rawId))),
                type: pkCred.type,
                response: {
                    clientDataJSON: btoa(String.fromCharCode(...new Uint8Array(attestation.clientDataJSON))),
                    attestationObject: btoa(String.fromCharCode(...new Uint8Array(attestation.attestationObject))),
                },
                clientExtensionResults: pkCred.getClientExtensionResults(),
                transports: (attestation as any).getTransports?.() || [],
                displayName: creation_options.user.displayName || "Passkey",
            };

            // 4. Complete passkey registration
            await api.passkeyRegisterComplete(credentialJson);
        } catch (err: unknown) {
            console.error("Passkey registration error:", err);
            throw err;
        }
    }, []);

    const value = useMemo<AuthContextValue>(
        () => ({ state, startOAuth, handleOAuthCallback, loginWithPasskey, registerPasskey, setupMasterPassword, verifyMasterPassword, logout }),
        [state, startOAuth, handleOAuthCallback, loginWithPasskey, registerPasskey, setupMasterPassword, verifyMasterPassword, logout]
    );

    return <AuthContext value={value}>{children}</AuthContext>;
}
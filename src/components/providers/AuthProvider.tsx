"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, setApiToken as setApiTokenGlobal } from "@/lib/api";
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
    setupMasterPassword: (password: string) => Promise<void>;
    verifyMasterPassword: (password: string) => Promise<void>;
    logout: () => void;
}

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

const JWT_KEY = "tripper_jwt";
const REFRESH_KEY = "tripper_refresh";
const USER_KEY = "tripper_user";
const MASTER_KEY_STORAGE = "tripper_master_key";
const MASTER_KEY_EXPIRY_MS = 30 * 60 * 1000; // 30 minutes

function loadStoredSession(): { jwt: string; userId: string; displayName: string } | null {
    if (typeof window === "undefined") return null;
    const jwt = localStorage.getItem(JWT_KEY);
    const user = localStorage.getItem(USER_KEY);
    if (jwt && user) {
        try {
            const parsed = JSON.parse(user);
            return { jwt, userId: parsed.userId, displayName: parsed.displayName };
        } catch {
            return null;
        }
    }
    return null;
}

/** Stores the master key in sessionStorage as hex with a timestamp */
function persistMasterKey(masterKey: Uint8Array) {
    try {
        const hex = Array.from(masterKey).map((b) => b.toString(16).padStart(2, "0")).join("");
        sessionStorage.setItem(MASTER_KEY_STORAGE, JSON.stringify({
            hex,
            expiresAt: Date.now() + MASTER_KEY_EXPIRY_MS,
        }));
    } catch {
        // sessionStorage may be full or unavailable
    }
}

/** Loads master key from sessionStorage if not expired */
function loadPersistedMasterKey(): Uint8Array | null {
    try {
        const raw = sessionStorage.getItem(MASTER_KEY_STORAGE);
        if (!raw) return null;
        const { hex, expiresAt } = JSON.parse(raw);
        if (Date.now() > expiresAt) {
            sessionStorage.removeItem(MASTER_KEY_STORAGE);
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

function saveSession(jwt: string, refreshToken: string, userId: string, displayName: string) {
    localStorage.setItem(JWT_KEY, jwt);
    localStorage.setItem(REFRESH_KEY, refreshToken);
    localStorage.setItem(USER_KEY, JSON.stringify({ userId, displayName }));
    setApiTokenGlobal(jwt);
}

function clearSession() {
    localStorage.removeItem(JWT_KEY);
    localStorage.removeItem(REFRESH_KEY);
    localStorage.removeItem(USER_KEY);
    sessionStorage.removeItem(MASTER_KEY_STORAGE);
    setApiTokenGlobal(null);
}

async function checkMasterKeySetup(jwt: string): Promise<boolean> {
    try {
        const headers: Record<string, string> = { Authorization: `Bearer ${jwt}` };
        const res = await fetch(
            `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"}/api/v1/me/master-key/challenge`,
            { headers }
        );
        // 404 = no verifier found (needs setup)
        // 401 = token invalid (likely token_version mismatch from admin action - also needs setup)
        return res.status === 404 || res.status === 401;
    } catch {
        return false;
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
    const stateRef = useRef<AuthState>(state);
    stateRef.current = state;

    /* ---------- restore persisted session on mount ---------- */
    useEffect(() => {
        const stored = loadStoredSession();
        if (stored) {
            setApiTokenGlobal(stored.jwt);
            setState({
                stage: "oauth_done",
                jwt: stored.jwt,
                needsMasterKeySetup: false,
                userId: stored.userId,
                displayName: stored.displayName,
            });
            checkMasterKeySetup(stored.jwt).then((needsSetup) => {
                const { jwt, userId, displayName } = stored;
                if (needsSetup) {
                    // No master key verifier on server or token expired (admin reset)
                    // → user must log in again which will trigger re-setup
                    clearSession();
                    setState({ stage: "unauthenticated" });
                } else {
                    // Try to restore master key from sessionStorage (30 min expiry)
                    const persistedKey = loadPersistedMasterKey();
                    if (persistedKey) {
                        setState({ stage: "authenticated", jwt, masterKey: persistedKey, userId, displayName });
                    } else {
                        // No persisted key → go to authenticated with null master key
                        // Pages will redirect to /auth/master-key to verify the password
                        setState({ stage: "authenticated", jwt, masterKey: null, userId, displayName });
                    }
                }
            });
        } else {
            setState({ stage: "unauthenticated" });
        }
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

            saveSession(jwt, refreshToken, userId, displayName);
            setApiTokenGlobal(jwt);

            const needsSetup = data.onboarding_required ?? (await checkMasterKeySetup(jwt));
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
            // This MUST match the derivation in handleAddFriend (friends/page.tsx)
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

            persistMasterKey(mk);
            setState({ stage: "authenticated", jwt, masterKey: mk, userId, displayName });
        } catch (err) {
            console.error("Master key setup error:", err);
            setState({ stage: "oauth_done", jwt, needsMasterKeySetup: false, userId, displayName });
        }
    }, []);

    const verifyMasterPassword = useCallback(async (password: string) => {
        const current = stateRef.current;
        // Allow verify from both oauth_done (fresh login) and authenticated+null (page redirect)
        const isValidStage =
            current.stage === "oauth_done" ||
            (current.stage === "authenticated" && current.masterKey === null);
        if (!isValidStage) return;

        const { jwt, userId, displayName } = current;
        const needsMasterKeySetup = current.stage === "oauth_done" ? current.needsMasterKeySetup : false;
        setState({ stage: "loading" });
        try {
            const challenge = await api.getChallenge();

            // Use the salt from the server (stored when master key was first set)
            // so we derive the SAME master key, not a random new one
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

            persistMasterKey(mk);
            setState({ stage: "authenticated", jwt, masterKey: mk, userId, displayName });
        } catch (err) {
            console.error("Master key verify error:", err);
            // Restore previous stage so the master-key page stays visible and shows the error
            if (current.stage === "oauth_done") {
                setState({ stage: "oauth_done", jwt, needsMasterKeySetup, userId, displayName });
            } else {
                setState({ stage: "authenticated", jwt, masterKey: null, userId, displayName });
            }
            throw err;
        }
    }, []);

    const logout = useCallback(() => {
        // Attempt to revoke the refresh token on the server (best-effort)
        const refreshToken = localStorage.getItem(REFRESH_KEY);
        if (refreshToken) {
            api.logout(refreshToken).catch(() => {
                // Silently ignore — logout is best-effort on backend side
            });
        }
        clearSession();
        setState({ stage: "unauthenticated" });
    }, []);

    const value = useMemo<AuthContextValue>(
        () => ({ state, startOAuth, handleOAuthCallback, setupMasterPassword, verifyMasterPassword, logout }),
        [state, startOAuth, handleOAuthCallback, setupMasterPassword, verifyMasterPassword, logout]
    );

    return <AuthContext value={value}>{children}</AuthContext>;
}
"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, setApiToken as setApiTokenGlobal } from "@/lib/api";
import { deriveMasterKey, signChallenge, setupMasterKey } from "@/lib/crypto/masterKey";
import { generateIdentityKeys, encryptPrivateKey } from "@/lib/crypto/identity";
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
const USER_KEY = "tripper_user";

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

function saveSession(jwt: string, userId: string, displayName: string) {
    localStorage.setItem(JWT_KEY, jwt);
    localStorage.setItem(USER_KEY, JSON.stringify({ userId, displayName }));
    setApiTokenGlobal(jwt);
}

function clearSession() {
    localStorage.removeItem(JWT_KEY);
    localStorage.removeItem(USER_KEY);
    setApiTokenGlobal(null);
}

async function checkMasterKeySetup(jwt: string): Promise<boolean> {
    try {
        const res = await fetch(
            `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000"}/api/v1/me/master-key/challenge`,
            { headers: { Authorization: `Bearer ${jwt}` } }
        );
        return res.status === 404;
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
                    // No master key verifier on server → user must set one up first
                    setState({ stage: "oauth_done", jwt, needsMasterKeySetup: true, userId, displayName });
                } else {
                    // Verifier exists on server → go to authenticated with null master key
                    // Pages will redirect to /auth/master-key to verify the password
                    setState({ stage: "authenticated", jwt, masterKey: null, userId, displayName });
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
            const userId = data.user?.user_id || "me";
            const displayName = data.user?.display_name || "User";

            saveSession(jwt, userId, displayName);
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

            const identity = await generateIdentityKeys();
            const wrappedSigning = await encryptPrivateKey(mk, identity.signingKey.privateKey);

            const sodium = await import("libsodium-wrappers-sumo");
            await sodium.ready;
            const signingPubB64 = sodium.to_base64(identity.signingKey.publicKey, sodium.base64_variants.ORIGINAL);
            const agreementPubB64 = sodium.to_base64(identity.keyAgreementKey.publicKey, sodium.base64_variants.ORIGINAL);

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
                const signature = await signPrekeyPublic(identity.signingKey.privateKey, pk.publicKey);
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
        clearSession();
        setState({ stage: "unauthenticated" });
    }, []);

    const value = useMemo<AuthContextValue>(
        () => ({ state, startOAuth, handleOAuthCallback, setupMasterPassword, verifyMasterPassword, logout }),
        [state, startOAuth, handleOAuthCallback, setupMasterPassword, verifyMasterPassword, logout]
    );

    return <AuthContext value={value}>{children}</AuthContext>;
}
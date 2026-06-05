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
    | { stage: "authenticated"; jwt: string; masterKey: Uint8Array; userId: string; displayName: string };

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
            `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080"}/api/v1/me/master-key/challenge`,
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
                setState((prev) => {
                    if (prev.stage === "oauth_done") {
                        return { ...prev, needsMasterKeySetup: needsSetup };
                    }
                    return prev;
                });
            });
        } else {
            setState({ stage: "unauthenticated" });
        }
    }, []);

    /* ---------- OAuth ---------- */
    const startOAuth = useCallback((provider: "google" | "github") => {
        const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080";
        window.location.href = `${apiUrl}/api/v1/auth/oauth/providers/${provider}/login`;
    }, []);

    const handleOAuthCallback = useCallback(async (provider: string, code: string) => {
        setState({ stage: "loading" });
        try {
            const res = await fetch(
                `${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080"}/api/v1/auth/oauth/callback`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ provider, code, redirect_uri: window.location.origin + "/auth/login" }),
                }
            );
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err?.error?.message || `OAuth error: ${res.status}`);
            }
            const data = await res.json();
            const jwt = data.access_token || data.token;
            const userId = data.user_id || "me";
            const displayName = data.display_name || "User";

            saveSession(jwt, userId, displayName);
            setApiTokenGlobal(jwt);

            const needsSetup = await checkMasterKeySetup(jwt);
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
        if (current.stage !== "oauth_done") return;
        const { jwt, userId, displayName } = current;
        setState({ stage: "loading" });
        try {
            const { masterKey: mk, kdfParams, verifier_b64 } = await setupMasterKey(password);

            await api.setVerifier({
                verifier_version: 1,
                kdf_params: {
                    name: "Argon2id",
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

            await fetch(`${process.env.NEXT_PUBLIC_API_URL || "http://localhost:8080"}/api/v1/me/prekeys`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${jwt}`,
                },
                body: JSON.stringify({ prekeys: signedPrekeys }),
            });

            setState({ stage: "authenticated", jwt, masterKey: mk, userId, displayName });
        } catch (err) {
            console.error("Master key setup error:", err);
            setState({ stage: "oauth_done", jwt, needsMasterKeySetup: false, userId, displayName });
        }
    }, []);

    const verifyMasterPassword = useCallback(async (password: string) => {
        const current = stateRef.current;
        if (current.stage !== "oauth_done") return;
        const { jwt, needsMasterKeySetup, userId, displayName } = current;
        setState({ stage: "loading" });
        try {
            const challenge = await api.getChallenge();
            const { masterKey: mk } = await deriveMasterKey(password, {});
            const proof = await signChallenge(mk, challenge.challenge_b64);
            const result = await api.verifyChallenge(challenge.challenge_id, proof);

            if (!result.valid) {
                throw new Error("Invalid master password");
            }

            setState({ stage: "authenticated", jwt, masterKey: mk, userId, displayName });
        } catch (err) {
            console.error("Master key verify error:", err);
            setState({ stage: "oauth_done", jwt, needsMasterKeySetup, userId, displayName });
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
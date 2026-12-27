"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Shield, Fingerprint, CheckCircle, AlertCircle, User, Smartphone, History, Globe, MessageCircle, Copy, KeyRound, Eye, EyeOff, Trash2, Pencil } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { api, type ApiEntrySummary, type FriendSecretItem } from "@/lib/api";
import { formatDateTime } from "@/lib/formatDate";
import { signChallenge, setupMasterKey } from "@/lib/crypto/masterKey";
import type { CipherEnvelope } from "@/lib/crypto/types";
import { Modal, ConfirmModal } from "@/components/ui/Modal";

interface LoginRecord {
    id: string;
    ip_address: string;
    auth_method: string;
    success?: boolean;
    created_at: string;
}

// Change Master Key card component (extracted to prevent re-mount on parent re-render)
function ChangeMasterKeyCard({ masterKey, ownerUserId, t, onStatus, onLogout }: { masterKey: Uint8Array; ownerUserId: string; t: (key: string, params?: Record<string, string | number>) => string; onStatus: (s: { type: "success" | "error"; message: string }) => void; onLogout: () => void }) {
    const [open, setOpen] = useState(false);
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [changing, setChanging] = useState(false);
    const [showCurrent, setShowCurrent] = useState(false);
    const [showNew, setShowNew] = useState(false);
    const [showConfirm, setShowConfirm] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleChange = useCallback(async () => {
        setError(null);
        if (!masterKey) {
            setError(t("settings.master_key.no_current"));
            return;
        }
        if (newPassword.length < 6) {
            setError(t("settings.master_key.password_too_short"));
            return;
        }
        if (newPassword !== confirmPassword) {
            setError(t("settings.master_key.password_mismatch"));
            return;
        }

        setChanging(true);
        try {
            const challenge = await api.getChallenge();
            const challengeId = challenge.challenge_id;
            const challengeB64 = challenge.challenge_b64;
            const oldProofB64 = await signChallenge(masterKey, challengeB64);
            const newSetup = await setupMasterKey(newPassword);

            const sodium = (await import("libsodium-wrappers-sumo")).default;
            await sodium.ready;
            const { unwrapEntryKey, wrapEntryKey } = await import("@/lib/crypto/entries");
            const {
                unwrapIdentityPrivateKeys,
                wrapIdentityPrivateKeys,
                restoreIdentityFromBundle,
                deriveLegacyIdentityKeys,
                decryptPrivateKey,
                encryptPrivateKey,
                InvalidIdentityBundleError,
            } = await import("@/lib/crypto/identity");
            const { identityBundleAad, friendSecretAad, entryKeyAad, isAadEnvelope } =
                await import("@/lib/crypto/aad");
            const {
                rewrapLocalPendingHandshakes,
                unwrapPendingHandshakeKey,
                wrapPendingHandshakeKey,
                syncSharedSecretsToServer,
                uploadLocalPendingHandshakes,
            } = await import("@/lib/crypto/friends");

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

            // Flush any secret that currently exists only in this browser
            // before re-wrapping everything. Failures are retried on the next
            // friends/settings load; they must not silently remain local-only.
            try {
                const sharedSync = await syncSharedSecretsToServer(masterKey, ownerUserId);
                if (sharedSync.failed > 0) {
                    console.warn(
                        `${sharedSync.failed} shared secret(s) are still local-only`,
                    );
                }
            } catch (err) {
                console.warn("Failed to sync shared secrets before re-key", err);
            }
            try {
                const pendingSync = await uploadLocalPendingHandshakes(masterKey, ownerUserId);
                if (pendingSync.failed > 0) {
                    console.warn(
                        `${pendingSync.failed} pending handshake key(s) are still local-only`,
                    );
                }
            } catch (err) {
                console.warn("Failed to sync pending handshakes before re-key", err);
            }

            // Fetch all entries (with cursor pagination), friend secrets, and
            // pending handshakes whose ephemeral keys must be re-wrapped.
            const [friendSecretsRes, outgoingRes] = await Promise.all([
                api.getFriendSecrets(),
                // Older servers do not have the outgoing endpoint (and never
                // stored wrapped pending keys), so treat 404 as "none".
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
                    // Get entry detail to get the wrapped entry key
                    const entryDetail = await api.getEntry(entry.entry_id);
                    if (!entryDetail.entry_key_wrapped_by_master) return null;
                    const entryAad = entryKeyAad(
                        ownerUserId,
                        entryDetail.payload_objects.text_object_id,
                        entryDetail.payload_objects.image_object_ids,
                    );
                    // Unwrap with old master key, re-wrap with new master key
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

            // Re-wrap pending-handshake ephemeral keys, if any. A transient
            // failure here must abort the re-key: leaving a key wrapped by the
            // old Master Key would make that handshake unrecoverable.
            const rewrappedPendingHandshakeKeys = await Promise.all(
                (outgoingRes.requests || [])
                    .filter((req) => req.has_wrapped_ephemeral_key)
                    .map(async (req) => {
                        try {
                            const keyRes = await api.getPendingEphemeralKey(
                                req.friend_request_id,
                            );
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

            // Single atomic re-key call
            await api.reKey({
                old_challenge_id: challengeId,
                old_proof_b64: oldProofB64,
                new_verifier: {
                    verifier_version: 1,
                    kdf_params: { name: "argon2id", m: newSetup.kdfParams.memlimit, t: newSetup.kdfParams.opslimit, p: 1 },
                    salt_b64: newSetup.kdfParams.salt_b64,
                    verifier_b64: newSetup.verifier_b64,
                },
                new_private_keys_wrapped_by_master: newPrivateKeysWrapped,
                entries: rewrappedEntries.filter((e): e is NonNullable<typeof e> => e !== null),
                friend_secrets: rewrappedFriendSecrets,
                pending_handshake_keys: pendingHandshakeKeys,
            });

            // Keep locally cached pending handshakes usable with the new key.
            // Best-effort: the server copy is authoritative and can be restored.
            try {
                await rewrapLocalPendingHandshakes(masterKey, newSetup.masterKey, ownerUserId);
            } catch {
                // Ignore local cache failures after the server re-key committed.
            }

            onStatus({ type: "success", message: t("settings.master_key.success") });
            setOpen(false);
            // Force logout so user re-authenticates with a refreshed token
            onLogout();
            setCurrentPassword("");
            setNewPassword("");
            setConfirmPassword("");
        } catch (err) {
            setError(err instanceof Error ? err.message : t("settings.master_key.error"));
        } finally {
            setChanging(false);
        }
    }, [masterKey, ownerUserId, newPassword, confirmPassword, t, onStatus, onLogout]);

    return (
        <>
            <div data-testid="settings-master-key-card" className="card-glass border border-white/20 rounded-2xl p-6 mb-6">
                <div className="flex flex-col items-start gap-3 mb-4 sm:flex-row sm:items-center">
                    <div className="h-10 w-10 flex-shrink-0 rounded-lg bg-amber-500/20 flex items-center justify-center">
                        <KeyRound className="h-5 w-5 text-amber-300" />
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-base font-semibold text-white sm:text-lg">{t("settings.master_key.title")}</h2>
                        <p className="text-sm text-white/50">{t("settings.master_key.desc")}</p>
                    </div>
                </div>
                <Button variant="secondary" size="lg" data-testid="settings-master-key-change-button" onClick={() => setOpen(true)}
                    className="w-full bg-white/10 text-white hover:bg-white/20 border border-white/30"
                    leftIcon={<KeyRound className="h-5 w-5" />}>
                    {t("settings.master_key.change")}
                </Button>
            </div>

            <Modal open={open} onClose={() => { if (!changing) { setOpen(false); setError(null); } }}
                title={t("settings.master_key.title")}
                testId="settings-master-key-modal"
                footer={
                    <div className="flex justify-end gap-2">
                        <Button variant="ghost" data-testid="settings-master-key-modal-cancel-button" onClick={() => { setOpen(false); setError(null); }} disabled={changing}>
                            {t("common.cancel")}
                        </Button>
                        <Button variant="primary" data-testid="settings-master-key-modal-submit-button" onClick={handleChange} loading={changing}
                            disabled={changing || !currentPassword || !newPassword || !confirmPassword}>
                            {changing ? t("settings.master_key.changing") : t("settings.master_key.change")}
                        </Button>
                    </div>
                }>
                <div className="space-y-4">
                    {error && (
                        <div data-testid="settings-master-key-error" className="p-3 rounded-lg bg-red-500/10 border border-red-400/20 text-red-200 text-sm">{error}</div>
                    )}
                    <div>
                        <label className="block text-sm text-white/60 mb-1">{t("settings.master_key.current_password")}</label>
                        <div className="relative">
                            <input type={showCurrent ? "text" : "password"} data-testid="settings-master-key-current-password-input" value={currentPassword}
                                onChange={(e) => setCurrentPassword(e.target.value)}
                                className="w-full px-4 py-2.5 pr-10 bg-white/10 border border-white/20 rounded-xl text-sm text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-purple-400"
                                placeholder="••••••••" />
                            <button type="button" data-testid="settings-master-key-current-password-toggle" onClick={() => setShowCurrent(!showCurrent)}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70">
                                {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                        </div>
                    </div>
                    <div>
                        <label className="block text-sm text-white/60 mb-1">{t("settings.master_key.new_password")}</label>
                        <div className="relative">
                            <input type={showNew ? "text" : "password"} data-testid="settings-master-key-new-password-input" value={newPassword}
                                onChange={(e) => setNewPassword(e.target.value)}
                                className="w-full px-4 py-2.5 pr-10 bg-white/10 border border-white/20 rounded-xl text-sm text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-purple-400"
                                placeholder="••••••••" />
                            <button type="button" data-testid="settings-master-key-new-password-toggle" onClick={() => setShowNew(!showNew)}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70">
                                {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                        </div>
                    </div>
                    <div>
                        <label className="block text-sm text-white/60 mb-1">{t("settings.master_key.confirm_password")}</label>
                        <div className="relative">
                            <input type={showConfirm ? "text" : "password"} data-testid="settings-master-key-confirm-password-input" value={confirmPassword}
                                onChange={(e) => setConfirmPassword(e.target.value)}
                                className="w-full px-4 py-2.5 pr-10 bg-white/10 border border-white/20 rounded-xl text-sm text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-purple-400"
                                placeholder="••••••••" />
                            <button type="button" data-testid="settings-master-key-confirm-password-toggle" onClick={() => setShowConfirm(!showConfirm)}
                                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70">
                                {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>
        </>
    );
}

export default function SettingsPage() {
    const { t, locale } = useTranslation();
    const router = useRouter();
    const { state, registerPasskey, enablePasskeyUnlock, logout } = useAuth();
    const [status, setStatus] = useState<{ type: "success" | "error"; message: string } | null>(null);
    const [registering, setRegistering] = useState(false);
    const [loginRecords, setLoginRecords] = useState<LoginRecord[]>([]);
    const [loadingHistory, setLoadingHistory] = useState(true);
    const [telegramLinked, setTelegramLinked] = useState(false);
    const [telegramChatId, setTelegramChatId] = useState<string | null>(null);
    const [telegramCode, setTelegramCode] = useState<string | null>(null);
    const [telegramBotUsername, setTelegramBotUsername] = useState<string>("");
    const [telegramExpiresAt, setTelegramExpiresAt] = useState<string | null>(null);
    const [telegramCountdown, setTelegramCountdown] = useState<string>("");
    const [telegramLoading, setTelegramLoading] = useState(true);
    const [telegramGenerating, setTelegramGenerating] = useState(false);
    const [copied, setCopied] = useState(false);
    const [passkeyCredentials, setPasskeyCredentials] = useState<{ credential_id: string; display_name: string; created_at: string; has_key_envelope: boolean }[]>([]);
    const [credentialsLoading, setCredentialsLoading] = useState(true);
    const [enablingCredentialId, setEnablingCredentialId] = useState<string | null>(null);
    const [unlinkCredentialId, setUnlinkCredentialId] = useState<string | null>(null);
    const [renameCredential, setRenameCredential] = useState<{ credential_id: string; display_name: string } | null>(null);
    const [renameValue, setRenameValue] = useState("");
    const [renaming, setRenaming] = useState(false);

    // Fetch passkey credentials
    useEffect(() => {
        if (state.stage === "authenticated" || state.stage === "oauth_done") {
            api.passkeyListCredentials()
                .then((data) => setPasskeyCredentials(data.credentials))
                .catch(() => { })
                .finally(() => setCredentialsLoading(false));
        }
    }, [state.stage]);

    // Redirect to login if not authenticated
    useEffect(() => {
        if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
        }
    }, [state.stage, router]);

    // Fetch login history
    useEffect(() => {
        if (state.stage === "authenticated" || state.stage === "oauth_done") {
            api.getLoginHistory()
                .then((data) => setLoginRecords(data.records))
                .catch(() => { })
                .finally(() => setLoadingHistory(false));
        }
    }, [state.stage]);

    // Fetch Telegram linking status
    useEffect(() => {
        if (state.stage === "authenticated" || state.stage === "oauth_done") {
            api.getTelegramLinkStatus()
                .then((data) => {
                    setTelegramLinked(data.linked);
                    setTelegramChatId(data.chat_id);
                })
                .catch(() => { })
                .finally(() => setTelegramLoading(false));
        }
    }, [state.stage]);

    const handleTelegramLink = useCallback(async () => {
        setTelegramGenerating(true);
        setStatus(null);
        try {
            const data = await api.requestTelegramLink();
            setTelegramCode(data.code);
            setTelegramBotUsername(data.bot_username);
            setTelegramExpiresAt(data.expires_at);
            setCopied(false);
        } catch (err) {
            setStatus({ type: "error", message: err instanceof Error ? err.message : "Failed to generate link code" });
        } finally {
            setTelegramGenerating(false);
        }
    }, []);

    const handleCopyCode = useCallback(() => {
        if (telegramCode) {
            navigator.clipboard.writeText(`/link ${telegramCode}`).catch(() => { });
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        }
    }, [telegramCode]);

    // Countdown timer for Telegram verification code
    useEffect(() => {
        if (!telegramExpiresAt) return;
        const expiresMs = new Date(telegramExpiresAt).getTime();
        const interval = setInterval(() => {
            const remaining = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
            if (remaining <= 0) {
                setTelegramCountdown("");
                setTelegramExpiresAt(null);
                clearInterval(interval);
                return;
            }
            const mins = Math.floor(remaining / 60);
            const secs = remaining % 60;
            setTelegramCountdown(`${mins}:${String(secs).padStart(2, "0")}`);
        }, 1000);
        return () => clearInterval(interval);
    }, [telegramExpiresAt]);

    const handleRegisterPasskey = useCallback(async () => {
        setRegistering(true);
        setStatus(null);
        try {
            await registerPasskey();
            setStatus({ type: "success", message: t("settings.passkey.register_success") });
            // Refresh credentials list
            const data = await api.passkeyListCredentials();
            setPasskeyCredentials(data.credentials);
        } catch {
            setStatus({ type: "error", message: t("settings.passkey.register_error") });
        } finally {
            setRegistering(false);
        }
    }, [registerPasskey, t]);

    const handleEnablePasskeyUnlock = useCallback(async (credentialId: string) => {
        setEnablingCredentialId(credentialId);
        setStatus(null);
        try {
            await enablePasskeyUnlock(credentialId);
            setStatus({ type: "success", message: t("settings.passkey.unlock_enabled_success") });
            const data = await api.passkeyListCredentials();
            setPasskeyCredentials(data.credentials);
        } catch (err) {
            setStatus({
                type: "error",
                message: err instanceof Error ? err.message : t("settings.passkey.unlock_enabled_error"),
            });
        } finally {
            setEnablingCredentialId(null);
        }
    }, [enablePasskeyUnlock, t]);

    const handleUnlinkPasskey = useCallback(async () => {
        if (!unlinkCredentialId) return;
        try {
            await api.passkeyDeleteCredential(unlinkCredentialId);
            setPasskeyCredentials((prev) => prev.filter((c) => c.credential_id !== unlinkCredentialId));
            setStatus({ type: "success", message: t("settings.passkey.unlink_success") });
        } catch (err) {
            setStatus({ type: "error", message: err instanceof Error ? err.message : t("settings.passkey.register_error") });
        } finally {
            setUnlinkCredentialId(null);
        }
    }, [unlinkCredentialId, t]);

    const handleRenamePasskey = useCallback(async () => {
        if (!renameCredential) return;
        if (!renameValue.trim()) return;
        setRenaming(true);
        try {
            const result = await api.passkeyRenameCredential(renameCredential.credential_id, renameValue.trim());
            setPasskeyCredentials((prev) =>
                prev.map((c) =>
                    c.credential_id === renameCredential.credential_id
                        ? { ...c, display_name: result.display_name }
                        : c
                )
            );
            setStatus({ type: "success", message: t("settings.passkey.rename_success") });
            setRenameCredential(null);
        } catch (err) {
            setStatus({ type: "error", message: err instanceof Error ? err.message : t("settings.passkey.rename_error") });
        } finally {
            setRenaming(false);
        }
    }, [renameCredential, renameValue, t]);

    const methodLabel = (method: string): string => {
        const key = `settings.login_history.method_${method}`;
        const label = t(key);
        return label !== key ? label : method;
    };


    const displayName = state.stage === "authenticated" || state.stage === "oauth_done"
        ? state.displayName
        : "User";

    if (state.stage === "loading") {
        return (
            <div className="flex min-h-screen items-center justify-center psychedelic-bg">
                <div className="text-center">
                    <div className="h-16 w-16 rounded-full border-4 border-white border-t-transparent animate-spin mx-auto mb-4" />
                    <p className="text-white/70">{t("common.loading")}</p>
                </div>
            </div>
        );
    }

    return (
        <div id="main-content" data-testid="settings-page" className="min-h-screen psychedelic-bg">
            {/* Dark overlay to improve text readability against psychedelic background — fixed so it stays covering the background on scroll */}
            <div className="fixed inset-0 bg-black/40 pointer-events-none" />
            <div className="relative mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
                {/* Header */}
                <div className="text-center mb-10">
                    <div className="h-16 w-16 rounded-2xl bg-white/20 flex items-center justify-center mx-auto mb-4">
                        <Shield className="h-8 w-8 text-white" />
                    </div>
                    <h1 className="text-3xl font-bold text-white mb-2">{t("settings.title")}</h1>
                </div>

                {/* Status message */}
                {status && (
                    <div
                        data-testid="settings-status-message"
                        className={`mb-6 p-4 rounded-xl text-sm flex items-center gap-3 ${status.type === "success"
                            ? "bg-green-500/20 border border-green-400/30 text-green-200"
                            : "bg-red-500/20 border border-red-400/30 text-red-200"
                            }`}
                        role="alert"
                    >
                        {status.type === "success"
                            ? <CheckCircle className="h-5 w-5 flex-shrink-0" />
                            : <AlertCircle className="h-5 w-5 flex-shrink-0" />
                        }
                        <span>{status.message}</span>
                    </div>
                )}

                {/* Account Info Card */}
                <div data-testid="settings-account-card" className="card-glass border border-white/20 rounded-2xl p-6 mb-6">
                    <div className="flex flex-col items-start gap-3 mb-4 sm:flex-row sm:items-center">
                        <div className="h-10 w-10 flex-shrink-0 rounded-lg bg-purple-500/20 flex items-center justify-center">
                            <User className="h-5 w-5 text-purple-300" />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base font-semibold text-white sm:text-lg">{t("settings.account.title")}</h2>
                            <p className="text-sm text-white/50">{t("settings.account.desc")}</p>
                        </div>
                    </div>
                    <div className="space-y-3">
                        <div className="flex justify-between items-center py-2 border-b border-white/10">
                            <span className="text-white/60 text-sm">{t("settings.account.display_name")}</span>
                            <span className="text-white font-medium">{displayName}</span>
                        </div>
                        <div className="flex justify-between items-center py-2">
                            <span className="text-white/60 text-sm">{t("settings.account.locale")}</span>
                            <span className="text-white font-medium">{locale === "zh-TW" ? "繁體中文" : "English"}</span>
                        </div>
                    </div>
                </div>

                {/* Passkey Management Card */}
                <div data-testid="settings-passkey-card" className="card-glass border border-white/20 rounded-2xl p-6 mb-6">
                    <div className="flex flex-col items-start gap-3 mb-4 sm:flex-row sm:items-center">
                        <div className="h-10 w-10 flex-shrink-0 rounded-lg bg-cyan-500/20 flex items-center justify-center">
                            <Fingerprint className="h-5 w-5 text-cyan-300" />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base font-semibold text-white sm:text-lg">{t("settings.passkey.title")}</h2>
                            <p className="text-sm text-white/50">{t("settings.passkey.desc")}</p>
                        </div>
                    </div>

                    <div className="space-y-4">
                        <p className="text-white/60 text-sm leading-relaxed">
                            {t("settings.passkey.description")}
                        </p>
                        <p className="text-white/40 text-xs leading-relaxed">
                            {t("settings.passkey.unlock_hint")}
                        </p>

                        {credentialsLoading ? (
                            <div className="flex items-center justify-center py-4">
                                <div className="h-5 w-5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                            </div>
                        ) : passkeyCredentials.length > 0 ? (
                            <div className="space-y-2 mb-4">
                                <h3 className="text-sm font-medium text-white/70">{t("settings.passkey.registered_passkeys")}</h3>
                                {passkeyCredentials.map((cred) => (
                                    <div key={cred.credential_id} data-testid={`settings-passkey-credential-${cred.credential_id}`} className="flex items-center justify-between p-3 rounded-xl bg-white/5 border border-white/10">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <Fingerprint className="h-4 w-4 text-cyan-400 flex-shrink-0" />
                                            <div className="min-w-0">
                                                <p className="text-sm text-white font-medium truncate">{cred.display_name}</p>
                                                <p className="text-xs text-white/40">
                                                    {t("settings.passkey.registered_at")}: {formatDateTime(cred.created_at)}
                                                    {" · "}
                                                    <span
                                                        data-testid={`settings-passkey-unlock-status-${cred.credential_id}`}
                                                        className={cred.has_key_envelope ? "text-emerald-300" : "text-white/40"}
                                                    >
                                                        {cred.has_key_envelope ? t("settings.passkey.unlock_enabled") : t("settings.passkey.unlock_disabled")}
                                                    </span>
                                                </p>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1 flex-shrink-0">
                                            {!cred.has_key_envelope && state.stage === "authenticated" && state.masterKey !== null && (
                                                <button
                                                    onClick={() => handleEnablePasskeyUnlock(cred.credential_id)}
                                                    data-testid={`settings-passkey-enable-unlock-button-${cred.credential_id}`}
                                                    className="p-2 rounded-lg text-zinc-400 hover:text-emerald-400 hover:bg-emerald-500/10 transition-colors disabled:opacity-50"
                                                    title={t("settings.passkey.enable_unlock")}
                                                    disabled={enablingCredentialId === cred.credential_id}
                                                >
                                                    {enablingCredentialId === cred.credential_id ? (
                                                        <span className="block h-4 w-4 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                                                    ) : (
                                                        <KeyRound className="h-4 w-4" />
                                                    )}
                                                </button>
                                            )}
                                            <button
                                                onClick={() => { setRenameCredential({ credential_id: cred.credential_id, display_name: cred.display_name }); setRenameValue(cred.display_name); }}
                                                data-testid={`settings-passkey-rename-button-${cred.credential_id}`}
                                                className="p-2 rounded-lg text-zinc-400 hover:text-cyan-400 hover:bg-cyan-500/10 transition-colors"
                                                title={t("settings.passkey.rename")}
                                            >
                                                <Pencil className="h-4 w-4" />
                                            </button>
                                            <button
                                                onClick={() => setUnlinkCredentialId(cred.credential_id)}
                                                data-testid={`settings-passkey-unlink-button-${cred.credential_id}`}
                                                className="p-2 rounded-lg text-zinc-400 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                                                title={t("settings.passkey.unlink")}
                                            >
                                                <Trash2 className="h-4 w-4" />
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : null}

                        <Button
                            variant="secondary"
                            size="lg"
                            data-testid="settings-register-passkey-button"
                            onClick={handleRegisterPasskey}
                            loading={registering}
                            disabled={registering}
                            className="w-full bg-white/10 text-white hover:bg-white/20 border border-white/30"
                            leftIcon={<Smartphone className="h-5 w-5" />}
                        >
                            {registering ? t("common.loading") : t("settings.passkey.register")}
                        </Button>
                    </div>
                </div>

                {/* Telegram Notification Card */}
                <div data-testid="settings-telegram-card" className="card-glass border border-white/20 rounded-2xl p-6 mb-6">
                    <div className="flex flex-col items-start gap-3 mb-4 sm:flex-row sm:items-center">
                        <div className="h-10 w-10 flex-shrink-0 rounded-lg bg-sky-500/20 flex items-center justify-center">
                            <MessageCircle className="h-5 w-5 text-sky-300" />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base font-semibold text-white sm:text-lg">{t("settings.telegram.title")}</h2>
                            <p className="text-sm text-white/50">{t("settings.telegram.desc")}</p>
                        </div>
                    </div>

                    {telegramLoading ? (
                        <div className="flex items-center justify-center py-8">
                            <div className="h-6 w-6 rounded-full border-2 border-white border-t-transparent animate-spin" />
                        </div>
                    ) : telegramLinked ? (
                        <div className="space-y-4">
                            <div data-testid="settings-telegram-linked-status" className="flex items-center gap-3 p-4 rounded-xl bg-green-500/10 border border-green-400/20">
                                <CheckCircle className="h-5 w-5 text-green-400 flex-shrink-0" />
                                <div>
                                    <p className="text-green-200 text-sm font-medium">{t("settings.telegram.linked")}</p>
                                    {telegramChatId && (
                                        <p className="text-green-300/60 text-xs font-mono mt-1">Chat ID: {telegramChatId}</p>
                                    )}
                                </div>
                            </div>
                            <p className="text-white/60 text-sm">
                                {t("settings.telegram.notifications_active")}
                            </p>
                            <Button
                                variant="secondary"
                                size="lg"
                                onClick={async () => {
                                    if (!confirm(t("settings.telegram.unlink_confirm"))) return;
                                    try {
                                        await api.unlinkTelegram();
                                        setTelegramLinked(false);
                                        setTelegramChatId(null);
                                        setStatus({ type: "success", message: t("settings.telegram.unlink_success") });
                                    } catch (err) {
                                        setStatus({ type: "error", message: err instanceof Error ? err.message : "Failed to unlink Telegram" });
                                    }
                                }}
                                data-testid="settings-telegram-unlink-button"
                                className="w-full bg-red-500/10 text-red-200 hover:bg-red-500/20 border border-red-400/30"
                                leftIcon={<Trash2 className="h-5 w-5" />}
                            >
                                {t("settings.telegram.unlink_button")}
                            </Button>
                        </div>
                    ) : telegramCode ? (
                        <div className="space-y-4">
                            <p className="text-white/60 text-sm leading-relaxed">
                                {t("settings.telegram.instructions")}
                            </p>
                            <div className="flex flex-col items-center gap-3 p-4 rounded-xl bg-white/5 border border-white/10">
                                <p className="text-white/70 text-sm">
                                    {t("settings.telegram.step1", { botUsername: `@${telegramBotUsername}` })}
                                </p>
                                <p className="text-white/70 text-sm">
                                    {t("settings.telegram.step2")}
                                </p>
                                <div className="flex items-center gap-2 w-full">
                                    <code data-testid="settings-telegram-link-code" className="flex-1 p-3 rounded-lg bg-black/30 text-cyan-300 font-mono text-sm text-center border border-white/10 select-all">
                                        /link {telegramCode}
                                    </code>
                                    <Button
                                        variant="secondary"
                                        size="sm"
                                        data-testid="settings-telegram-copy-button"
                                        onClick={handleCopyCode}
                                        className="bg-white/10 text-white hover:bg-white/20 border border-white/30 flex-shrink-0"
                                        leftIcon={copied ? <CheckCircle className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                                    >
                                        {copied ? t("common.copied") : t("common.copy")}
                                    </Button>
                                </div>
                            </div>
                            <p className="text-white/40 text-xs text-center">
                                {telegramCountdown ? t("settings.telegram.code_expires", { time: telegramCountdown }) : t("settings.telegram.code_expired")}
                            </p>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            <p className="text-white/60 text-sm leading-relaxed">
                                {t("settings.telegram.not_linked")}
                            </p>
                            <Button
                                variant="secondary"
                                size="lg"
                                data-testid="settings-telegram-link-button"
                                onClick={handleTelegramLink}
                                loading={telegramGenerating}
                                disabled={telegramGenerating}
                                className="w-full bg-white/10 text-white hover:bg-white/20 border border-white/30"
                                leftIcon={<MessageCircle className="h-5 w-5" />}
                            >
                                {telegramGenerating ? t("common.loading") : t("settings.telegram.link_button")}
                            </Button>
                        </div>
                    )}
                </div>

                {/* Change Master Key Card */}
                {state.stage === "authenticated" && state.masterKey && (
                    <ChangeMasterKeyCard masterKey={state.masterKey} ownerUserId={state.userId} t={t} onStatus={setStatus} onLogout={logout} />
                )}

                {/* Login History Card */}
                <div data-testid="settings-login-history-card" className="card-glass border border-white/20 rounded-2xl p-6">
                    <div className="flex flex-col items-start gap-3 mb-4 sm:flex-row sm:items-center">
                        <div className="h-10 w-10 flex-shrink-0 rounded-lg bg-amber-500/20 flex items-center justify-center">
                            <History className="h-5 w-5 text-amber-300" />
                        </div>
                        <div className="min-w-0">
                            <h2 className="text-base font-semibold text-white sm:text-lg">{t("settings.login_history.title")}</h2>
                            <p className="text-sm text-white/50">{t("settings.login_history.desc")}</p>
                        </div>
                    </div>

                    {loadingHistory ? (
                        <div className="flex items-center justify-center py-8">
                            <div className="h-6 w-6 rounded-full border-2 border-white border-t-transparent animate-spin" />
                        </div>
                    ) : loginRecords.length === 0 ? (
                        <p className="text-white/40 text-sm text-center py-8">{t("settings.login_history.empty")}</p>
                    ) : (
                        <div className="overflow-x-auto">
                            <table data-testid="settings-login-history-table" className="w-full text-sm">
                                <thead>
                                    <tr className="border-b border-white/10">
                                        <th className="text-left py-2 pr-4 text-white/50 font-medium">{t("settings.login_history.time")}</th>
                                        <th className="text-left py-2 pr-4 text-white/50 font-medium">{t("settings.login_history.method")}</th>
                                        <th className="text-left py-2 pr-4 text-white/50 font-medium">{t("settings.login_history.result")}</th>
                                        <th className="text-left py-2 text-white/50 font-medium">{t("settings.login_history.ip")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {loginRecords.map((record) => {
                                        const isSuccess = record.success !== false;
                                        return (
                                            <tr key={record.id} data-testid={`settings-login-record-${record.id}`} className="border-b border-white/5 hover:bg-white/5 transition-colors">
                                                <td className="py-3 pr-4 text-white/80 whitespace-nowrap">{formatDateTime(record.created_at)}</td>
                                                <td className="py-3 pr-4 text-white/80">
                                                    <span className="inline-flex items-center gap-1.5">
                                                        <Globe className="h-3.5 w-3.5 text-amber-400/70" />
                                                        {methodLabel(record.auth_method)}
                                                    </span>
                                                </td>
                                                <td className="py-3 pr-4">
                                                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${isSuccess
                                                        ? "bg-green-500/15 text-green-300 border border-green-400/20"
                                                        : "bg-red-500/15 text-red-300 border border-red-400/20"
                                                        }`}>
                                                        {isSuccess
                                                            ? <CheckCircle className="h-3 w-3" />
                                                            : <AlertCircle className="h-3 w-3" />
                                                        }
                                                        {isSuccess ? t("settings.login_history.success") : t("settings.login_history.failed")}
                                                    </span>
                                                </td>
                                                <td className="py-3 text-white/60 font-mono text-xs">{record.ip_address}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>

            <ConfirmModal
                open={!!unlinkCredentialId}
                onClose={() => setUnlinkCredentialId(null)}
                onConfirm={handleUnlinkPasskey}
                title={t("settings.passkey.unlink")}
                message={t("settings.passkey.unlink_confirm")}
                confirmLabel={t("settings.passkey.unlink")}
                testId="settings-unlink-passkey-confirm-modal"
            />

            {renameCredential && (
                <Modal
                    open={!!renameCredential}
                    onClose={() => { if (!renaming) { setRenameCredential(null); } }}
                    title={t("settings.passkey.rename")}
                    testId="settings-rename-passkey-modal"
                    footer={
                        <div className="flex justify-end gap-2">
                            <Button variant="ghost" data-testid="settings-rename-passkey-cancel-button" onClick={() => setRenameCredential(null)} disabled={renaming}>
                                {t("common.cancel")}
                            </Button>
                            <Button variant="primary" data-testid="settings-rename-passkey-submit-button" onClick={handleRenamePasskey} loading={renaming}
                                disabled={renaming || !renameValue.trim()}>
                                {renaming ? t("common.loading") : t("settings.passkey.rename")}
                            </Button>
                        </div>
                    }
                >
                    <div>
                        <label className="block text-sm text-white/60 mb-1">{t("settings.passkey.rename_label")}</label>
                        <input
                            type="text"
                            data-testid="settings-rename-passkey-input"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            className="w-full px-4 py-2.5 bg-white/10 border border-white/20 rounded-xl text-sm text-white placeholder-white/30 focus:outline-none focus:ring-2 focus:ring-purple-400"
                            placeholder={renameCredential.display_name}
                            autoFocus
                        />
                    </div>
                </Modal>
            )}
        </div>
    );
}

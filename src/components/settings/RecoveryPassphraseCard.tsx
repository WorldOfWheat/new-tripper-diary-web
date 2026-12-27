"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle, AlertCircle, Shield, Copy, RefreshCw, Trash2 } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { Modal, ConfirmModal } from "@/components/ui/Modal";
import { api } from "@/lib/api";
import { signChallenge } from "@/lib/crypto/masterKey";
import { createRecoveryEnvelope, generateRecoveryPassphrase } from "@/lib/crypto/recovery";

export function RecoveryPassphraseCard() {
    const { t } = useTranslation();
    const { state } = useAuth();
    const [loading, setLoading] = useState(true);
    const [configured, setConfigured] = useState(false);
    const [generatedPassphrase, setGeneratedPassphrase] = useState("");
    const [savedConfirmed, setSavedConfirmed] = useState(false);
    const [copied, setCopied] = useState(false);
    const [modalOpen, setModalOpen] = useState(false);
    const [disableOpen, setDisableOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [statusMessage, setStatusMessage] = useState<string | null>(null);

    const masterKey = state.stage === "authenticated" ? state.masterKey : null;
    const ownerUserId = state.stage === "authenticated" ? state.userId : null;

    useEffect(() => {
        let cancelled = false;
        api.getRecoveryKey()
            .then((data) => {
                if (!cancelled) setConfigured(data.configured);
            })
            .catch(() => { /* status stays unknown */ })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, []);

    const openGenerateModal = useCallback(() => {
        setGeneratedPassphrase(generateRecoveryPassphrase());
        setSavedConfirmed(false);
        setCopied(false);
        setError(null);
        setStatusMessage(null);
        setModalOpen(true);
    }, []);

    const handleCopy = useCallback(() => {
        if (!generatedPassphrase) return;
        navigator.clipboard.writeText(generatedPassphrase).catch(() => { });
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    }, [generatedPassphrase]);

    const signFreshChallenge = useCallback(async (mk: Uint8Array) => {
        const challenge = await api.getChallenge();
        const proof = await signChallenge(mk, challenge.challenge_b64);
        return { challengeId: challenge.challenge_id, proof };
    }, []);

    const handleEnable = useCallback(async () => {
        if (!masterKey || !ownerUserId || !generatedPassphrase || !savedConfirmed) return;
        setBusy(true);
        setError(null);
        try {
            const { challengeId, proof } = await signFreshChallenge(masterKey);
            const setup = await createRecoveryEnvelope(
                masterKey,
                generatedPassphrase,
                ownerUserId,
            );
            await api.putRecoveryKey({
                challenge_id: challengeId,
                proof_b64: proof,
                kdf_params: {
                    name: "argon2id",
                    m: setup.kdfParams.memlimit,
                    t: setup.kdfParams.opslimit,
                    p: 1,
                },
                salt_b64: setup.kdfParams.salt_b64,
                envelope: setup.envelope,
            });
            setConfigured(true);
            setModalOpen(false);
            setGeneratedPassphrase("");
            setSavedConfirmed(false);
            setStatusMessage(t("settings.recovery.success"));
        } catch (err) {
            setError(err instanceof Error ? err.message : t("settings.recovery.error"));
        } finally {
            setBusy(false);
        }
    }, [masterKey, ownerUserId, generatedPassphrase, savedConfirmed, signFreshChallenge, t]);

    const handleDisable = useCallback(async () => {
        if (!masterKey) return;
        setBusy(true);
        setError(null);
        try {
            const { challengeId, proof } = await signFreshChallenge(masterKey);
            await api.deleteRecoveryKey({ challenge_id: challengeId, proof_b64: proof });
            setConfigured(false);
            setDisableOpen(false);
            setStatusMessage(t("settings.recovery.disabled_success"));
        } catch (err) {
            setError(err instanceof Error ? err.message : t("settings.recovery.error"));
        } finally {
            setBusy(false);
        }
    }, [masterKey, signFreshChallenge, t]);

    if (!masterKey || !ownerUserId) return null;

    return (
        <>
            <div data-testid="settings-recovery-card" className="card-glass border border-white/20 rounded-2xl p-6 mb-6">
                <div className="flex flex-col items-start gap-3 mb-4 sm:flex-row sm:items-center">
                    <div className="h-10 w-10 flex-shrink-0 rounded-lg bg-emerald-500/20 flex items-center justify-center">
                        <Shield className="h-5 w-5 text-emerald-300" />
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-base font-semibold text-white sm:text-lg">{t("settings.recovery.title")}</h2>
                        <p className="text-sm text-white/50">{t("settings.recovery.desc")}</p>
                    </div>
                </div>

                <div className="space-y-4">
                    <p className="text-white/60 text-sm leading-relaxed">
                        {t("settings.recovery.description")}
                    </p>

                    {statusMessage && (
                        <div
                            data-testid="settings-recovery-status"
                            className="flex items-center gap-2 text-sm text-emerald-200"
                        >
                            <CheckCircle className="h-4 w-4 flex-shrink-0" />
                            <span>{statusMessage}</span>
                        </div>
                    )}

                    {error && (
                        <div
                            data-testid="settings-recovery-error"
                            className="flex items-center gap-2 text-sm text-red-200"
                            role="alert"
                        >
                            <AlertCircle className="h-4 w-4 flex-shrink-0" />
                            <span>{error}</span>
                        </div>
                    )}

                    {loading ? (
                        <div className="flex items-center justify-center py-4">
                            <div className="h-5 w-5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                        </div>
                    ) : (
                        <>
                            <div
                                data-testid="settings-recovery-status-badge"
                                className="flex items-center gap-3 p-3 rounded-xl bg-white/5 border border-white/10"
                            >
                                {configured ? (
                                    <CheckCircle className="h-4 w-4 text-emerald-400 flex-shrink-0" />
                                ) : (
                                    <AlertCircle className="h-4 w-4 text-amber-300 flex-shrink-0" />
                                )}
                                <p className="text-sm text-white/80">
                                    {configured ? t("settings.recovery.configured") : t("settings.recovery.not_configured")}
                                </p>
                            </div>

                            <div className="flex flex-col gap-2 sm:flex-row">
                                <Button
                                    variant="secondary"
                                    size="lg"
                                    data-testid="settings-recovery-generate-button"
                                    onClick={openGenerateModal}
                                    disabled={busy}
                                    className="w-full bg-white/10 text-white hover:bg-white/20 border border-white/30"
                                    leftIcon={<RefreshCw className="h-5 w-5" />}
                                >
                                    {configured ? t("settings.recovery.regenerate") : t("settings.recovery.enable")}
                                </Button>
                                {configured && (
                                    <Button
                                        variant="ghost"
                                        size="lg"
                                        data-testid="settings-recovery-disable-button"
                                        onClick={() => { setError(null); setStatusMessage(null); setDisableOpen(true); }}
                                        disabled={busy}
                                        className="w-full text-white/70 hover:text-red-300"
                                        leftIcon={<Trash2 className="h-5 w-5" />}
                                    >
                                        {t("settings.recovery.disable")}
                                    </Button>
                                )}
                            </div>

                            <p className="text-white/40 text-xs leading-relaxed">
                                {t("settings.recovery.note")}
                            </p>
                        </>
                    )}
                </div>
            </div>

            <Modal
                open={modalOpen}
                onClose={() => { if (!busy) { setModalOpen(false); setGeneratedPassphrase(""); setError(null); } }}
                title={t("settings.recovery.modal_title")}
                testId="settings-recovery-modal"
                footer={
                    <div className="flex justify-end gap-2">
                        <Button
                            variant="ghost"
                            data-testid="settings-recovery-modal-cancel-button"
                            onClick={() => { setModalOpen(false); setGeneratedPassphrase(""); setError(null); }}
                            disabled={busy}
                        >
                            {t("common.cancel")}
                        </Button>
                        <Button
                            variant="primary"
                            data-testid="settings-recovery-modal-confirm-button"
                            onClick={handleEnable}
                            loading={busy}
                            disabled={busy || !savedConfirmed}
                        >
                            {t("settings.recovery.confirm")}
                        </Button>
                    </div>
                }
            >
                <div className="space-y-4">
                    <p className="text-zinc-600 dark:text-zinc-400 text-sm leading-relaxed">
                        {t("settings.recovery.modal_warning")}
                    </p>

                    <div className="flex items-center gap-2 p-3 rounded-xl bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700">
                        <code
                            data-testid="settings-recovery-passphrase-value"
                            className="flex-1 text-sm sm:text-base font-mono tracking-wider text-zinc-900 dark:text-white break-all select-all"
                        >
                            {generatedPassphrase}
                        </code>
                        <button
                            type="button"
                            data-testid="settings-recovery-copy-button"
                            onClick={handleCopy}
                            className="p-2 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-200 dark:hover:bg-zinc-700 transition-colors flex-shrink-0"
                            title={t("common.copy")}
                            aria-label={t("common.copy")}
                        >
                            {copied ? <CheckCircle className="h-5 w-5 text-emerald-500" /> : <Copy className="h-5 w-5" />}
                        </button>
                    </div>

                    {error && (
                        <p className="text-red-500 dark:text-red-400 text-sm" role="alert">{error}</p>
                    )}

                    <label className="flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300 cursor-pointer">
                        <input
                            type="checkbox"
                            data-testid="settings-recovery-saved-checkbox"
                            checked={savedConfirmed}
                            onChange={(e) => setSavedConfirmed(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-zinc-300 text-purple-600 focus:ring-purple-500"
                        />
                        <span>{t("settings.recovery.confirm_saved")}</span>
                    </label>
                </div>
            </Modal>

            <ConfirmModal
                open={disableOpen}
                onClose={() => { if (!busy) setDisableOpen(false); }}
                onConfirm={handleDisable}
                title={t("settings.recovery.disable")}
                message={t("settings.recovery.disable_confirm")}
                confirmLabel={t("settings.recovery.disable")}
                loading={busy}
                testId="settings-recovery-disable-confirm-modal"
            />
        </>
    );
}

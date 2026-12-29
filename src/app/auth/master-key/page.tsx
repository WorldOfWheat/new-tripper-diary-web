"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Shield, Eye, EyeOff, AlertCircle } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";

export default function MasterKeyPage() {
    const { t } = useTranslation();
    const router = useRouter();
    const { state, setupMasterPassword, verifyMasterPassword, recoverMasterPassword } = useAuth();
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [showPassword, setShowPassword] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [recoveryMode, setRecoveryMode] = useState(false);
    const [recoveryPassphrase, setRecoveryPassphrase] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmNewPassword, setConfirmNewPassword] = useState("");

    useEffect(() => {
        if (state.stage === "authenticated" && state.masterKey !== null) {
            router.replace("/");
        } else if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
        }
    }, [state, router]);

    const needsSetup =
        (state.stage === "oauth_done" && state.needsMasterKeySetup);

    const handleSubmit = async () => {
        setError(null);
        if (!password) {
            setError(t("auth.master_key.placeholder"));
            return;
        }
        if (needsSetup && password !== confirmPassword) {
            setError(t("auth.master_key.passwords_mismatch"));
            return;
        }
        if (password.length < 6) {
            setError(t("auth.master_key.password_too_short"));
            return;
        }

        setLoading(true);
        try {
            if (needsSetup) {
                await setupMasterPassword(password);
            } else {
                await verifyMasterPassword(password);
            }
        } catch {
            setError(t("auth.master_key.error_try_again"));
        } finally {
            setLoading(false);
        }
    };

    const handleRecover = async () => {
        setError(null);
        if (!recoveryPassphrase.trim()) {
            setError(t("auth.master_key.recovery_passphrase_required"));
            return;
        }
        if (newPassword.length < 6) {
            setError(t("auth.master_key.password_too_short"));
            return;
        }
        if (newPassword !== confirmNewPassword) {
            setError(t("auth.master_key.passwords_mismatch"));
            return;
        }

        setLoading(true);
        try {
            await recoverMasterPassword(recoveryPassphrase, newPassword);
        } catch {
            setError(t("auth.master_key.recovery_error"));
        } finally {
            setLoading(false);
        }
    };

    if (state.stage === "loading") {
        return (
            <div data-testid="master-key-loading" className="flex min-h-screen items-center justify-center psychedelic-bg">
                <div className="text-center">
                    <div className="h-16 w-16 rounded-full border-4 border-white border-t-transparent animate-spin mx-auto mb-4" />
                    <h1 className="text-2xl font-bold text-white mb-2">{t("auth.fullscreen.title")}</h1>
                    <p className="text-white/70">{t("auth.fullscreen.desc")}</p>
                </div>
            </div>
        );
    }

    if (state.stage === "unauthenticated") return null;

    return (
        <div data-testid="master-key-page" className="flex min-h-screen items-center justify-center psychedelic-bg p-4">
            <div className="w-full max-w-md">
                <div className="text-center mb-8">
                    <div className={`h-20 w-20 rounded-2xl flex items-center justify-center mx-auto mb-4 ${needsSetup ? "bg-orange-500/20" : "bg-purple-500/20"} backdrop-blur-sm`}>
                        {needsSetup ? (
                            <AlertCircle className="h-10 w-10 text-orange-300" />
                        ) : (
                            <Shield className="h-10 w-10 text-purple-300" />
                        )}
                    </div>
                    <h1 className="text-3xl font-bold text-white mb-2">
                        {needsSetup
                            ? t("auth.master_key.setup")
                            : recoveryMode
                                ? t("auth.master_key.recovery_title")
                                : t("auth.master_key.title")}
                    </h1>
                    <p className="text-white/70">
                        {needsSetup
                            ? t("auth.master_key.setup_desc")
                            : recoveryMode
                                ? t("auth.master_key.recovery_desc")
                                : t("auth.master_key.placeholder")}
                    </p>
                </div>

                <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-8">
                    {error && (
                        <div
                            data-testid="master-key-error"
                            className="bg-red-500/20 border border-red-400/30 rounded-xl p-3 mb-6 text-red-200 text-sm flex items-center gap-2"
                            role="alert"
                        >
                            <AlertCircle className="h-4 w-4 flex-shrink-0" />
                            {error}
                        </div>
                    )}

                    {recoveryMode ? (
                        <div className="space-y-4">
                            <div>
                                <label htmlFor="recovery-passphrase" className="block text-sm font-medium text-white/70 mb-1">
                                    {t("auth.master_key.recovery_passphrase")}
                                </label>
                                <input
                                    id="recovery-passphrase"
                                    data-testid="master-key-recovery-passphrase-input"
                                    type="text"
                                    value={recoveryPassphrase}
                                    onChange={(e) => setRecoveryPassphrase(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === "Enter") handleRecover(); }}
                                    placeholder={t("auth.master_key.recovery_passphrase_placeholder")}
                                    className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-purple-400 focus:border-transparent transition-all font-mono tracking-wider"
                                    autoFocus
                                    autoCapitalize="off"
                                    autoCorrect="off"
                                    spellCheck={false}
                                    aria-label={t("auth.master_key.recovery_passphrase")}
                                />
                            </div>

                            <div>
                                <label htmlFor="recovery-new-password" className="block text-sm font-medium text-white/70 mb-1">
                                    {t("auth.master_key.recovery_new_password")}
                                </label>
                                <input
                                    id="recovery-new-password"
                                    data-testid="master-key-recovery-new-password-input"
                                    type="password"
                                    value={newPassword}
                                    onChange={(e) => setNewPassword(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === "Enter") handleRecover(); }}
                                    placeholder={t("auth.master_key.recovery_new_password")}
                                    className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-purple-400 focus:border-transparent transition-all"
                                    aria-label={t("auth.master_key.recovery_new_password")}
                                />
                            </div>

                            <div>
                                <label htmlFor="recovery-confirm-password" className="block text-sm font-medium text-white/70 mb-1">
                                    {t("auth.master_key.recovery_confirm_password")}
                                </label>
                                <input
                                    id="recovery-confirm-password"
                                    data-testid="master-key-recovery-confirm-password-input"
                                    type="password"
                                    value={confirmNewPassword}
                                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === "Enter") handleRecover(); }}
                                    placeholder={t("auth.master_key.recovery_confirm_password")}
                                    className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-purple-400 focus:border-transparent transition-all"
                                    aria-label={t("auth.master_key.recovery_confirm_password")}
                                />
                            </div>

                            <Button
                                variant="secondary"
                                size="lg"
                                data-testid="master-key-recovery-submit-button"
                                onClick={handleRecover}
                                loading={loading}
                                className="w-full bg-white text-purple-700 hover:bg-white/90 font-bold"
                            >
                                {loading ? t("auth.master_key.recovery_recovering") : t("auth.master_key.recovery_submit")}
                            </Button>

                            <button
                                type="button"
                                data-testid="master-key-recovery-back-button"
                                onClick={() => { setRecoveryMode(false); setError(null); }}
                                disabled={loading}
                                className="w-full text-center text-sm text-white/60 hover:text-white/90 transition-colors disabled:opacity-50"
                            >
                                {t("auth.master_key.back_to_password")}
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            <div>
                                <label htmlFor="master-password" className="block text-sm font-medium text-white/70 mb-1">
                                    {t("auth.master_key.password")}
                                </label>
                                <div className="relative">
                                    <input
                                        id="master-password"
                                        data-testid="master-key-password-input"
                                        type={showPassword ? "text" : "password"}
                                        value={password}
                                        onChange={(e) => setPassword(e.target.value)}
                                        onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
                                        placeholder={t("auth.master_key.placeholder")}
                                        className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-purple-400 focus:border-transparent transition-all pr-12"
                                        autoFocus
                                        aria-label={t("auth.master_key.password")}
                                    />
                                    <button
                                        type="button"
                                        data-testid="master-key-toggle-password-visibility"
                                        onClick={() => setShowPassword(!showPassword)}
                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-white/50 hover:text-white/80 transition-colors"
                                        aria-label={showPassword ? t("auth.master_key.hide_password") : t("auth.master_key.show_password")}
                                    >
                                        {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                                    </button>
                                </div>
                            </div>

                            {needsSetup && (
                                <div>
                                    <label htmlFor="confirm-password" className="block text-sm font-medium text-white/70 mb-1">
                                        {t("auth.master_key.confirm")}
                                    </label>
                                    <input
                                        id="confirm-password"
                                        data-testid="master-key-confirm-password-input"
                                        type={showPassword ? "text" : "password"}
                                        value={confirmPassword}
                                        onChange={(e) => setConfirmPassword(e.target.value)}
                                        onKeyDown={(e) => { if (e.key === "Enter") handleSubmit(); }}
                                        placeholder={t("auth.master_key.confirm")}
                                        className="w-full px-4 py-3 bg-white/10 border border-white/20 rounded-xl text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-purple-400 focus:border-transparent transition-all"
                                        aria-label={t("auth.master_key.confirm")}
                                    />
                                </div>
                            )}

                            <Button
                                variant="secondary"
                                size="lg"
                                data-testid="master-key-submit-button"
                                onClick={handleSubmit}
                                loading={loading}
                                className="w-full bg-white text-purple-700 hover:bg-white/90 font-bold"
                            >
                                {needsSetup ? t("auth.master_key.setup") : t("auth.master_key.verify")}
                            </Button>

                            {!needsSetup && (
                                <button
                                    type="button"
                                    data-testid="master-key-forgot-button"
                                    onClick={() => { setRecoveryMode(true); setError(null); }}
                                    className="w-full text-center text-sm text-white/60 hover:text-white/90 transition-colors"
                                >
                                    {t("auth.master_key.forgot")}
                                </button>
                            )}
                        </div>
                    )}

                    {/* Security note */}
                    <p className="text-center text-white/40 text-xs mt-6">
                        {t("auth.master_key.security_note")}
                    </p>
                </div>
            </div>
        </div>
    );
}

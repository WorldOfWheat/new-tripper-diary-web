"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Shield, Fingerprint, CheckCircle, AlertCircle, User, Smartphone, History, Globe } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/formatDate";

interface LoginRecord {
    id: string;
    ip_address: string;
    auth_method: string;
    created_at: string;
}

export default function SettingsPage() {
    const { t, locale } = useTranslation();
    const router = useRouter();
    const { state, registerPasskey } = useAuth();
    const [status, setStatus] = useState<{ type: "success" | "error"; message: string } | null>(null);
    const [registering, setRegistering] = useState(false);
    const [loginRecords, setLoginRecords] = useState<LoginRecord[]>([]);
    const [loadingHistory, setLoadingHistory] = useState(true);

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

    const handleRegisterPasskey = useCallback(async () => {
        setRegistering(true);
        setStatus(null);
        try {
            await registerPasskey();
            setStatus({ type: "success", message: t("settings.passkey.register_success") });
        } catch (err) {
            setStatus({ type: "error", message: t("settings.passkey.register_error") });
        } finally {
            setRegistering(false);
        }
    }, [registerPasskey, t]);

    const methodLabel = (method: string): string => {
        const key = `settings.login_history.method_${method}`;
        const label = t(key);
        return label !== key ? label : method;
    };


    const displayName = state.stage === "authenticated" || state.stage === "oauth_done"
        ? state.displayName
        : "User";

    const userId = state.stage === "authenticated" || state.stage === "oauth_done"
        ? state.userId
        : "";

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
        <div className="min-h-screen psychedelic-bg">
            <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:px-8">
                {/* Header */}
                <div className="text-center mb-10">
                    <div className="h-16 w-16 rounded-2xl bg-white/20 backdrop-blur-sm flex items-center justify-center mx-auto mb-4">
                        <Shield className="h-8 w-8 text-white" />
                    </div>
                    <h1 className="text-3xl font-bold text-white mb-2">{t("settings.title")}</h1>
                </div>

                {/* Status message */}
                {status && (
                    <div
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
                <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-6 mb-6">
                    <div className="flex items-center gap-3 mb-4">
                        <div className="h-10 w-10 rounded-lg bg-purple-500/20 flex items-center justify-center">
                            <User className="h-5 w-5 text-purple-300" />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-white">{t("settings.account.title")}</h2>
                            <p className="text-sm text-white/50">{t("settings.account.desc")}</p>
                        </div>
                    </div>
                    <div className="space-y-3">
                        <div className="flex justify-between items-center py-2 border-b border-white/10">
                            <span className="text-white/60 text-sm">Display Name</span>
                            <span className="text-white font-medium">{displayName}</span>
                        </div>
                        <div className="flex justify-between items-center py-2 border-b border-white/10">
                            <span className="text-white/60 text-sm">User ID</span>
                            <span className="text-white/70 font-mono text-xs truncate max-w-[200px]" title={userId}>
                                {userId}
                            </span>
                        </div>
                        <div className="flex justify-between items-center py-2">
                            <span className="text-white/60 text-sm">Locale</span>
                            <span className="text-white font-medium">{locale === "zh-TW" ? "繁體中文" : "English"}</span>
                        </div>
                    </div>
                </div>

                {/* Passkey Management Card */}
                <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-6 mb-6">
                    <div className="flex items-center gap-3 mb-4">
                        <div className="h-10 w-10 rounded-lg bg-cyan-500/20 flex items-center justify-center">
                            <Fingerprint className="h-5 w-5 text-cyan-300" />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-white">{t("settings.passkey.title")}</h2>
                            <p className="text-sm text-white/50">{t("settings.passkey.desc")}</p>
                        </div>
                    </div>

                    <div className="space-y-4">
                        <p className="text-white/60 text-sm leading-relaxed">
                            Passkeys let you sign in quickly and securely using Face ID, Touch ID,
                            or your device's screen lock — with no password needed. Each passkey
                            is unique to your device and can't be phished.
                        </p>

                        <Button
                            variant="secondary"
                            size="lg"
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

                {/* Login History Card */}
                <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-6">
                    <div className="flex items-center gap-3 mb-4">
                        <div className="h-10 w-10 rounded-lg bg-amber-500/20 flex items-center justify-center">
                            <History className="h-5 w-5 text-amber-300" />
                        </div>
                        <div>
                            <h2 className="text-lg font-semibold text-white">{t("settings.login_history.title")}</h2>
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
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b border-white/10">
                                        <th className="text-left py-2 pr-4 text-white/50 font-medium">{t("settings.login_history.time")}</th>
                                        <th className="text-left py-2 pr-4 text-white/50 font-medium">{t("settings.login_history.method")}</th>
                                        <th className="text-left py-2 text-white/50 font-medium">{t("settings.login_history.ip")}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {loginRecords.map((record) => (
                                        <tr key={record.id} className="border-b border-white/5 hover:bg-white/5 transition-colors">
                                            <td className="py-3 pr-4 text-white/80 whitespace-nowrap">{formatDateTime(record.created_at)}</td>
                                            <td className="py-3 pr-4 text-white/80">
                                                <span className="inline-flex items-center gap-1.5">
                                                    <Globe className="h-3.5 w-3.5 text-amber-400/70" />
                                                    {methodLabel(record.auth_method)}
                                                </span>
                                            </td>
                                            <td className="py-3 text-white/60 font-mono text-xs">{record.ip_address}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { LogIn, Shield, Fingerprint } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";

function LoginContent() {
    const { t } = useTranslation();
    const router = useRouter();
    const searchParams = useSearchParams();
    const { state, startOAuth, handleOAuthCallback, loginWithPasskey } = useAuth();
    const [error, setError] = useState<string | null>(null);
    const [callbacking, setCallbacking] = useState(false);

    // Handle OAuth callback
    useEffect(() => {
        const code = searchParams.get("code");
        const provider = searchParams.get("provider") || searchParams.get("state");
        if (code && !callbacking) {
            setCallbacking(true);
            handleOAuthCallback(provider || "google", code).catch((err) => {
                setError(err instanceof Error ? err.message : "OAuth failed");
                setCallbacking(false);
            });
        }
    }, [searchParams, callbacking, handleOAuthCallback]);

    // Redirect when OAuth is done and master key is verified
    useEffect(() => {
        if (state.stage === "authenticated") {
            router.replace("/");
        } else if (state.stage === "oauth_done") {
            router.replace("/auth/master-key");
        }
    }, [state.stage, router]);

    // Check if API URL is set
    const apiUrl = process.env.NEXT_PUBLIC_API_URL;

    if (!apiUrl) {
        return (
            <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-purple-900 via-pink-900 to-orange-900">
                <div className="text-center p-8 max-w-md">
                    <Shield className="h-16 w-16 text-red-400 mx-auto mb-4" />
                    <h1 className="text-2xl font-bold text-white mb-4">{t("error.title")}</h1>
                    <p className="text-white/70 mb-6">{t("error.no_api")}</p>
                    <p className="text-sm text-white/50 font-mono">
                        NEXT_PUBLIC_API_URL is not set
                    </p>
                </div>
            </div>
        );
    }

    if (state.stage === "loading" || callbacking) {
        return (
            <div className="flex min-h-screen items-center justify-center psychedelic-bg">
                <div className="text-center">
                    <div className="h-16 w-16 rounded-full border-4 border-white border-t-transparent animate-spin mx-auto mb-4" />
                    <h1 className="text-2xl font-bold text-white mb-2">{t("auth.fullscreen.title")}</h1>
                    <p className="text-white/70">{t("auth.fullscreen.desc")}</p>
                </div>
            </div>
        );
    }

    return (
        <div className="flex min-h-screen items-center justify-center psychedelic-bg p-4">
            <div className="w-full max-w-md">
                <div className="text-center mb-8">
                    <div className="h-20 w-20 rounded-2xl bg-white/20 backdrop-blur-sm flex items-center justify-center mx-auto mb-4">
                        <Shield className="h-10 w-10 text-white" />
                    </div>
                    <h1 className="text-3xl font-bold text-white mb-2">{t("app.name")}</h1>
                    <p className="text-white/70">{t("app.tagline")}</p>
                </div>

                <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-8">
                    <h2 className="text-xl font-semibold text-white text-center mb-2">{t("auth.login.title")}</h2>
                    <p className="text-white/60 text-center text-sm mb-8">{t("auth.login.subtitle")}</p>

                    {error && (
                        <div className="bg-red-500/20 border border-red-400/30 rounded-xl p-3 mb-6 text-red-200 text-sm text-center" role="alert">
                            {error}
                        </div>
                    )}

                    <div className="flex flex-col gap-4">
                        <Button
                            variant="secondary"
                            size="lg"
                            onClick={() => startOAuth("google")}
                            className="w-full bg-white text-zinc-800 hover:bg-white/90"
                            leftIcon={<LogIn className="h-5 w-5" />}
                        >
                            {t("auth.login.oauth.google")}
                        </Button>

                        <Button
                            variant="secondary"
                            size="lg"
                            onClick={() => startOAuth("github")}
                            className="w-full bg-white text-zinc-800 hover:bg-white/90"
                            leftIcon={<LogIn className="h-5 w-5" />}
                        >
                            {t("auth.login.oauth.github")}
                        </Button>

                        <div className="relative my-2">
                            <div className="absolute inset-0 flex items-center">
                                <div className="w-full border-t border-white/20"></div>
                            </div>
                            <div className="relative flex justify-center text-xs">
                                <span className="bg-transparent px-2 text-white/40">or</span>
                            </div>
                        </div>

                        <Button
                            variant="secondary"
                            size="lg"
                            onClick={() => loginWithPasskey().catch((err) => setError(err instanceof Error ? err.message : t("auth.login.passkey_error")))}
                            className="w-full bg-white/10 text-white hover:bg-white/20 border border-white/30"
                            leftIcon={<Fingerprint className="h-5 w-5" />}
                        >
                            {t("auth.login.passkey")}
                        </Button>

                    </div>
                </div>

                <p className="text-center text-white/40 text-xs mt-6">
                    {t("about.feature.e2ee_desc")}
                </p>
            </div>
        </div>
    );
}

export default function LoginPage() {
    return (
        <Suspense
            fallback={
                <div className="flex min-h-screen items-center justify-center psychedelic-bg">
                    <div className="text-center">
                        <div className="h-16 w-16 rounded-full border-4 border-white border-t-transparent animate-spin mx-auto mb-4" />
                        <p className="text-white/70">Loading...</p>
                    </div>
                </div>
            }
        >
            <LoginContent />
        </Suspense>
    );
}
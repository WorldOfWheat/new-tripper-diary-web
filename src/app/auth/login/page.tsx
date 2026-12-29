"use client";

import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { LogIn, Shield, Fingerprint, KeyRound } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { api, getApiUrl, OAuthProvider } from "@/lib/api";

function LoginContent() {
    const { t } = useTranslation();
    const router = useRouter();
    const searchParams = useSearchParams();
    const { state, startOAuth, handleOAuthCallback, loginWithPasskey } = useAuth();
    const [error, setError] = useState<{ message: string; statusCode?: number } | null>(null);
    const callbackAttempted = useRef(false);
    // Derived directly from the URL — no effect/setState needed.
    const oauthError = searchParams.get("error");
    const [callbacking, setCallbacking] = useState(false);
    const [providers, setProviders] = useState<OAuthProvider[]>([]);
    const [registrationEnabled, setRegistrationEnabled] = useState(true);
    const [loadingProviders, setLoadingProviders] = useState(true);

    // Handle OAuth callback — runs at most once via callbackAttempted ref
    useEffect(() => {
        const code = searchParams.get("code");
        const rawState = searchParams.get("state");
        // The state token is formatted as "provider:random_token" by the server
        // If no explicit ?provider= param, extract it from the state
        let provider = searchParams.get("provider");
        if (!provider && rawState) {
            const colonIdx = rawState.indexOf(":");
            if (colonIdx > 0) {
                provider = rawState.slice(0, colonIdx);
            }
        }
        if (code && !callbackAttempted.current) {
            callbackAttempted.current = true;
            setCallbacking(true);
            // Silently strip query params from URL without triggering React navigation
            window.history.replaceState(null, "", "/auth/login");
            handleOAuthCallback(provider || "google", code, rawState || undefined).catch((err) => {
                const statusCode = err instanceof Error ? (err as { statusCode?: number }).statusCode : undefined;
                setError({
                    message: err instanceof Error ? err.message : t("auth.login.oauth_failed"),
                    statusCode,
                });
                setCallbacking(false);
            });
        }
    }, [searchParams, handleOAuthCallback, t]);

    // Redirect when OAuth is done and master key is verified
    useEffect(() => {
        if (state.stage === "authenticated") {
            router.replace("/");
        } else if (state.stage === "oauth_done") {
            router.replace("/auth/master-key");
        }
    }, [state.stage, router]);

    // Fetch available OAuth providers on mount
    useEffect(() => {
        api.getOAuthProviders()
            .then((data) => {
                setProviders(data.providers);
                setRegistrationEnabled(data.registration_enabled);
            })
            .catch(() => { })
            .finally(() => setLoadingProviders(false));
    }, []);

    // Check if API URL is set.
    // Use getApiUrl() which reads from window.__RUNTIME_CONFIG__ (injected at
    // request time by the server component), rather than process.env which is
    // baked into the client bundle at build time.
    // `getApiUrl()` reads `window.__RUNTIME_CONFIG__`, which is injected at
    // request time and never changes. `useSyncExternalStore` reads it without
    // a synchronous setState inside an effect.
    const apiUrl = useSyncExternalStore(
        () => () => { },
        getApiUrl,
        () => "",
    );

    if (!apiUrl) {
        return (
            <div data-testid="login-missing-api-url" className="flex min-h-screen items-center justify-center bg-gradient-to-br from-purple-900 via-pink-900 to-orange-900">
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
            <div data-testid="login-loading" className="flex min-h-screen items-center justify-center psychedelic-bg">
                <div className="text-center">
                    <div className="h-16 w-16 rounded-full border-4 border-white border-t-transparent animate-spin mx-auto mb-4" />
                    <h1 className="text-2xl font-bold text-white mb-2">{t("auth.fullscreen.title")}</h1>
                    <p className="text-white/70">{t("auth.fullscreen.desc")}</p>
                </div>
            </div>
        );
    }

    return (
        <div data-testid="login-page" className="flex min-h-screen items-center justify-center psychedelic-bg p-4">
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

                    {(oauthError || error) && (
                        <div data-testid="login-error" className="bg-red-500/20 border border-red-400/30 rounded-xl p-3 mb-6 text-red-200 text-sm text-center" role="alert">
                            <p>{t("auth.login.error")}</p>
                            {error?.statusCode === 403 && (
                                <p className="text-xs text-red-300/70 mt-1">{t("auth.login.registration_disabled_hint")}</p>
                            )}
                        </div>
                    )}

                    <div className="flex flex-col gap-4">
                        {loadingProviders ? (
                            <div className="flex justify-center py-4">
                                <div className="h-6 w-6 rounded-full border-2 border-white border-t-transparent animate-spin" />
                            </div>
                        ) : (
                            <>
                                {providers.map((provider) => {
                                    const isOidc = provider.provider === "oidc";
                                    return (
                                        <Button
                                            key={provider.provider}
                                            data-testid={`login-oauth-${provider.provider}`}
                                            variant="secondary"
                                            size="lg"
                                            onClick={() => startOAuth(provider.provider)}
                                            className={isOidc
                                                ? "w-full bg-white/10 text-white hover:bg-white/20 border border-white/30"
                                                : "w-full bg-white text-zinc-800 hover:bg-white/90"}
                                            leftIcon={isOidc ? <KeyRound className="h-5 w-5" /> : <LogIn className="h-5 w-5" />}
                                        >
                                            {t(`auth.login.oauth.${provider.provider}`)}
                                        </Button>
                                    );
                                })}

                                {registrationEnabled === false && (
                                    <div className="text-center text-white/40 text-xs py-2">
                                        {t("auth.login.registration_disabled")}
                                    </div>
                                )}
                            </>
                        )}

                        <div className="relative my-2">
                            <div className="absolute inset-0 flex items-center">
                                <div className="w-full border-t border-white/20"></div>
                            </div>
                            <div className="relative flex justify-center text-xs">
                                <span className="bg-transparent px-2 text-white/40">{t("auth.login.or")}</span>
                            </div>
                        </div>

                        <Button
                            variant="secondary"
                            size="lg"
                            data-testid="login-passkey-button"
                            onClick={() => loginWithPasskey().catch((err) => setError({ message: err instanceof Error ? err.message : t("auth.login.passkey_error") }))}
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
    const { t } = useTranslation();
    return (
        <Suspense
            fallback={
                <div data-testid="login-suspense-loading" className="flex min-h-screen items-center justify-center psychedelic-bg">
                    <div className="text-center">
                        <div className="h-16 w-16 rounded-full border-4 border-white border-t-transparent animate-spin mx-auto mb-4" />
                        <p className="text-white/70">{t("common.loading")}</p>
                    </div>
                </div>
            }
        >
            <LoginContent />
        </Suspense>
    );
}
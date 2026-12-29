"use client";

import Link from "next/link";
import { Info, Mail, Code2 } from "@/components/ui/icons";
import { useTranslation } from "@/lib/i18n";
import { useSyncExternalStore } from "react";
import type { RuntimeConfig } from "@/lib/api";

// Runtime config is injected by a server component and never changes after
// load, so the store never notifies subscribers.
const subscribe = () => () => { };
// `useSyncExternalStore` requires getSnapshot/getServerSnapshot to return a
// cached value; returning a fresh object on every call triggers an infinite
// render loop (React warns about this).
const EMPTY_RUNTIME_CONFIG: RuntimeConfig = {};
const getRuntimeConfig = (): RuntimeConfig =>
    typeof window === "undefined"
        ? EMPTY_RUNTIME_CONFIG
        : (window.__RUNTIME_CONFIG__ ?? EMPTY_RUNTIME_CONFIG);
const getServerRuntimeConfig = (): RuntimeConfig => EMPTY_RUNTIME_CONFIG;

export function Footer() {
    const { t } = useTranslation();
    const year = new Date().getFullYear();
    // Read version from runtime config injected by server component.
    // `useSyncExternalStore` avoids a synchronous setState inside an effect.
    const cfg = useSyncExternalStore(
        subscribe,
        getRuntimeConfig,
        getServerRuntimeConfig,
    );
    const appVersion = cfg.APP_VERSION ?? "";
    const gitHash = cfg.GIT_HASH ?? "";

    return (
        <footer
            data-testid="footer"
            className="mt-auto border-t border-purple-200/50 dark:border-purple-800/30 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-md"
            role="contentinfo"
        >
            <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
                <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-between">
                    <div className="flex flex-col items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400 sm:flex-row sm:items-center sm:gap-3">
                        <span>{t("footer.copyright", { year })}</span>
                        {appVersion && (
                            <span
                                data-testid="footer-version"
                                className="inline-flex items-center gap-1 rounded-full border border-purple-200/50 dark:border-purple-800/30 bg-purple-50 dark:bg-purple-900/20 px-2 py-0.5 text-xs font-medium text-purple-600 dark:text-purple-400"
                                title={gitHash ? `${t("footer.commit")}: ${gitHash}` : undefined}
                            >
                                <Code2 className="h-3 w-3" />
                                v{appVersion}{gitHash ? ` (${gitHash})` : ''}
                            </span>
                        )}
                    </div>
                    <nav data-testid="footer-nav" className="flex items-center gap-6" aria-label={t("footer.navigation")}>
                        <Link
                            href="/help"
                            data-testid="footer-help-link"
                            className="inline-flex items-center justify-center min-h-11 min-w-11 px-2 text-sm text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 transition-colors"
                        >
                            {t("nav.help")}
                        </Link>
                        <Link
                            href="/about"
                            data-testid="footer-about-link"
                            className="inline-flex items-center justify-center min-h-11 min-w-11 px-2 text-sm text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 transition-colors"
                        >
                            {t("nav.about")}
                        </Link>
                    </nav>
                    <div className="flex items-center gap-4">
                        <Link
                            href="/about"
                            data-testid="footer-about-icon-link"
                            className="inline-flex items-center justify-center min-h-11 min-w-11 text-zinc-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"
                            aria-label={t("nav.about")}
                        >
                            <Info className="h-5 w-5" />
                        </Link>
                        <a
                            href="mailto:4b2g0003@stust.edu.tw"
                            data-testid="footer-email-link"
                            className="inline-flex items-center justify-center min-h-11 min-w-11 text-zinc-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"
                            aria-label={t("about.author.email")}
                        >
                            <Mail className="h-5 w-5" />
                        </a>
                    </div>
                </div>
            </div>
        </footer>
    );
}
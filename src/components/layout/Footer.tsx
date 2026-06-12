"use client";

import Link from "next/link";
import { Globe, Mail, Code2 } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { useEffect, useState } from "react";

export function Footer() {
    const { t } = useTranslation();
    const year = new Date().getFullYear();
    const [appVersion, setAppVersion] = useState("");
    const [gitHash, setGitHash] = useState("");

    useEffect(() => {
        // Read version from runtime config injected by server component
        const cfg = (window as any).__RUNTIME_CONFIG__;
        if (cfg?.APP_VERSION) {
            setAppVersion(cfg.APP_VERSION);
        }
        if (cfg?.GIT_HASH) {
            setGitHash(cfg.GIT_HASH);
        }
    }, []);

    return (
        <footer
            className="mt-auto border-t border-purple-200/50 dark:border-purple-800/30 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-md"
            role="contentinfo"
        >
            <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
                <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-between">
                    <div className="flex items-center gap-3 text-sm text-zinc-500 dark:text-zinc-400">
                        <span>{t("footer.copyright", { year })}</span>
                        {appVersion && (
                            <span
                                className="inline-flex items-center gap-1 rounded-full border border-purple-200/50 dark:border-purple-800/30 bg-purple-50 dark:bg-purple-900/20 px-2 py-0.5 text-xs font-medium text-purple-600 dark:text-purple-400"
                                title={gitHash ? `Commit: ${gitHash}` : undefined}
                            >
                                <Code2 className="h-3 w-3" />
                                v{appVersion}{gitHash ? ` (${gitHash})` : ''}
                            </span>
                        )}
                    </div>
                    <nav className="flex items-center gap-6" aria-label="Footer navigation">
                        <Link
                            href="/help"
                            className="text-sm text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 transition-colors"
                        >
                            {t("nav.help")}
                        </Link>
                        <Link
                            href="/about"
                            className="text-sm text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 transition-colors"
                        >
                            {t("nav.about")}
                        </Link>
                        <Link
                            href="/contact"
                            className="text-sm text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 transition-colors"
                        >
                            {t("nav.contact")}
                        </Link>
                    </nav>
                    <div className="flex items-center gap-4">
                        <a
                            href="https://github.com"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-zinc-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"
                            aria-label={t("contact.github")}
                        >
                            <Globe className="h-5 w-5" />
                        </a>
                        <a
                            href="mailto:support@tripper-diary.app"
                            className="text-zinc-400 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"
                            aria-label={t("contact.email")}
                        >
                            <Mail className="h-5 w-5" />
                        </a>
                    </div>
                </div>
            </div>
        </footer>
    );
}
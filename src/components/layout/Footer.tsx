"use client";

import Link from "next/link";
import { Globe, Mail } from "lucide-react";
import { useTranslation } from "@/lib/i18n";

export function Footer() {
    const { t } = useTranslation();
    const year = new Date().getFullYear();

    return (
        <footer
            className="mt-auto border-t border-purple-200/50 dark:border-purple-800/30 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-md"
            role="contentinfo"
        >
            <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
                <div className="flex flex-col items-center gap-4 sm:flex-row sm:justify-between">
                    <div className="flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400">
                        <span>{t("footer.copyright", { year })}</span>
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
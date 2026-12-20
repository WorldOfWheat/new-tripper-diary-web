"use client";

import Link from "next/link";
import { Home, Compass } from "@/components/ui/icons";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";

export default function NotFoundPage() {
    const { t } = useTranslation();

    return (
        <div id="main-content" data-testid="not-found-page" className="flex min-h-screen items-center justify-center px-4">
            <div className="text-center max-w-md">
                <div className="psychedelic-bg h-24 w-24 rounded-full flex items-center justify-center mx-auto mb-6">
                    <Compass className="h-12 w-12 text-white" />
                </div>
                <h1 className="text-6xl font-bold psychedelic-text mb-4">404</h1>
                <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-3">
                    {t("not_found.title")}
                </h2>
                <p className="text-zinc-500 dark:text-zinc-400 mb-8">
                    {t("not_found.desc")}
                </p>
                <Link href="/" data-testid="not-found-back-home-link">
                    <Button variant="primary" size="lg" data-testid="not-found-back-home-button" leftIcon={<Home className="h-5 w-5" />}>
                        {t("not_found.back_home")}
                    </Button>
                </Link>
            </div>
        </div>
    );
}
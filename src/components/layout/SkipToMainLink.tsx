"use client";

import { useTranslation } from "@/lib/i18n";

export function SkipToMainLink() {
    const { t } = useTranslation();

    return (
        <a
            href="#main-content"
            data-testid="skip-to-main-content"
            className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] focus:px-4 focus:py-2 focus:bg-purple-600 focus:text-white focus:rounded-lg focus:shadow-lg"
        >
            {t("common.skip_to_main")}
        </a>
    );
}

"use client";

import React, { useEffect } from "react";
import { ThemeProvider } from "./ThemeProvider";
import { AuthProvider } from "./AuthProvider";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { PsychedelicOrbs } from "@/components/ui/PsychedelicBackground";
import { usePathname } from "next/navigation";
import { useTranslation } from "@/lib/i18n";

function HtmlLangSync() {
    const { locale } = useTranslation();

    useEffect(() => {
        document.documentElement.lang = locale;
    }, [locale]);

    return null;
}

function AppShell({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const isAuthPage = pathname.startsWith("/auth");

    return (
        <>
            <HtmlLangSync />
            <PsychedelicOrbs />
            {!isAuthPage && <Navbar />}
            <main data-testid="app-main" className="flex-1 w-full">{children}</main>
            {!isAuthPage && <Footer />}
        </>
    );
}

export function Providers({ children }: { children: React.ReactNode }) {
    return (
        <ThemeProvider>
            <AuthProvider>
                <AppShell>{children}</AppShell>
            </AuthProvider>
        </ThemeProvider>
    );
}
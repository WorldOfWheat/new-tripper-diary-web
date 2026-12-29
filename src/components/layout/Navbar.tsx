"use client";

import React, { useState, useEffect, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X, Moon, Sun, LogOut, BookOpen, Users, Home, Info, HelpCircle, Globe, UserCheck, Shield, Languages } from "@/components/ui/icons";
import { useTheme } from "next-themes";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation, setLocale } from "@/lib/i18n";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { PsychedelicLogo } from "@/components/ui/PsychedelicLogo";

export function Navbar() {
    const { t, locale } = useTranslation();
    const pathname = usePathname();
    const { state, logout } = useAuth();
    const { theme, setTheme } = useTheme();
    const [mobileOpen, setMobileOpen] = useState(false);
    const [isAdmin, setIsAdmin] = useState(false);

    const isAuth = state.stage === "authenticated";

    // Prevent hydration mismatch for theme-dependent UI.
    // `useSyncExternalStore` returns `false` during SSR/hydration and `true`
    // on the client without a synchronous setState inside an effect.
    const mounted = useSyncExternalStore(
        () => () => { },
        () => true,
        () => false,
    );

    useEffect(() => {
        if (isAuth) {
            api.checkAdmin().then((res) => setIsAdmin(res.is_admin)).catch(() => { });
        }
    }, [isAuth]);

    const navLinks = [
        { href: "/", label: t("nav.home"), icon: Home },
        { href: "/diary", label: t("nav.diary"), icon: BookOpen },
        { href: "/diary/wall", label: t("nav.friends_wall"), icon: UserCheck },
        { href: "/diary/public", label: t("nav.public_wall"), icon: Globe },
        { href: "/friends", label: t("nav.friends"), icon: Users },
        { href: "/settings", label: t("nav.settings"), icon: Shield },
        { href: "/help", label: t("nav.help"), icon: HelpCircle },
        { href: "/about", label: t("nav.about"), icon: Info },
        ...(isAdmin ? [{ href: "/admin", label: t("nav.admin"), icon: Shield }] : []),
    ];

    const isActive = (href: string) => {
        if (href === "/") return pathname === "/";
        return pathname.startsWith(href);
    };

    const linkTestId = (href: string) =>
        `navbar-link-${href === "/" ? "home" : href.slice(1).replaceAll("/", "-")}`;

    const toggleTheme = () => {
        setTheme(theme === "dark" ? "light" : "dark");
    };

    return (
        <header data-testid="navbar" className="sticky top-0 z-40 border-b border-purple-200/50 dark:border-purple-800/30 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-md">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                <div className="flex flex-col items-start gap-2 py-3 sm:h-16 sm:flex-row sm:items-center sm:justify-between sm:gap-0 sm:py-0">
                    {/* Logo */}
                    <Link href="/" data-testid="navbar-logo" className="flex items-center gap-2 group" aria-label={t("app.name")}>
                        <PsychedelicLogo size={32} />
                        <span className="text-lg font-bold psychedelic-text">{t("app.name")}</span>
                    </Link>

                    {/* Desktop nav */}
                    <nav data-testid="navbar-desktop" className="hidden md:flex items-center gap-1" aria-label={t("nav.main_navigation")}>
                        {isAuth &&
                            navLinks.map((link) => {
                                const Icon = link.icon;
                                return (
                                    <Link
                                        key={link.href}
                                        href={link.href}
                                        data-testid={linkTestId(link.href)}
                                        className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${isActive(link.href)
                                            ? "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                                            : "text-zinc-600 dark:text-zinc-400 hover:text-purple-600 dark:hover:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/10"
                                            }`}
                                        aria-current={isActive(link.href) ? "page" : undefined}
                                    >
                                        <Icon className="h-4 w-4" />
                                        {link.label}
                                    </Link>
                                );
                            })}
                    </nav>

                    {/* Right side */}
                    <div className="flex w-full items-center justify-end gap-1 sm:w-auto sm:justify-start">
                        {/* Language toggle */}
                        <button
                            onClick={() => {
                                const newLocale = locale === "zh-TW" ? "en" : "zh-TW";
                                setLocale(newLocale);
                                // Force page reload so all strings update
                                window.location.reload();
                            }}
                            data-testid="navbar-language-toggle"
                            className="p-3 rounded-lg text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
                            aria-label={t("nav.switch_language")}
                        >
                            <Languages className="h-5 w-5" />
                            <span className="sr-only">{mounted ? (locale === "zh-TW" ? "English" : "中文") : ""}</span>
                        </button>

                        <button
                            onClick={toggleTheme}
                            data-testid="navbar-theme-toggle"
                            className="p-3 rounded-lg text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
                            aria-label={mounted ? (theme === "dark" ? t("theme.light") : t("theme.dark")) : t("theme.toggle")}
                        >
                            {mounted ? (theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />) : <div className="h-5 w-5" />}
                        </button>

                        {isAuth && (
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={logout}
                                data-testid="navbar-logout-button"
                                leftIcon={<LogOut className="h-4 w-4" />}
                                className="hidden md:flex"
                            >
                                {t("nav.logout")}
                            </Button>
                        )}

                        {/* Mobile menu button */}
                        <button
                            onClick={() => setMobileOpen(!mobileOpen)}
                            data-testid="navbar-mobile-toggle"
                            className="p-3 rounded-lg text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 md:hidden"
                            aria-label={mobileOpen ? t("nav.close_menu") : t("nav.open_menu")}
                            aria-expanded={mobileOpen}
                        >
                            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                        </button>
                    </div>
                </div>

                {/* Mobile nav */}
                {mobileOpen && (
                    <nav data-testid="navbar-mobile-menu" className="md:hidden border-t border-purple-100 dark:border-purple-800/30 py-3" aria-label={t("nav.mobile_navigation")}>
                        {isAuth &&
                            navLinks.map((link) => {
                                const Icon = link.icon;
                                return (
                                    <Link
                                        key={link.href}
                                        href={link.href}
                                        data-testid={`${linkTestId(link.href)}-mobile`}
                                        onClick={() => setMobileOpen(false)}
                                        className={`flex items-center gap-3 px-3 py-3 rounded-lg text-sm font-medium transition-colors ${isActive(link.href)
                                            ? "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                                            : "text-zinc-600 dark:text-zinc-400 hover:bg-purple-50 dark:hover:bg-purple-900/10"
                                            }`}
                                        aria-current={isActive(link.href) ? "page" : undefined}
                                    >
                                        <Icon className="h-5 w-5" />
                                        {link.label}
                                    </Link>
                                );
                            })}
                        {isAuth && (
                            <button
                                onClick={() => { logout(); setMobileOpen(false); }}
                                data-testid="navbar-logout-button-mobile"
                                className="flex items-center gap-3 w-full px-3 py-3 rounded-lg text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                            >
                                <LogOut className="h-5 w-5" />
                                {t("nav.logout")}
                            </button>
                        )}
                    </nav>
                )}
            </div>
        </header>
    );
}
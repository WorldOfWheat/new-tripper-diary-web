"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, X, Moon, Sun, LogOut, BookOpen, Users, Home, Info, HelpCircle, Mail, Globe, UserCheck, Shield } from "lucide-react";
import { useTheme } from "next-themes";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/Button";

export function Navbar() {
    const { t } = useTranslation();
    const pathname = usePathname();
    const { state, logout } = useAuth();
    const { theme, setTheme } = useTheme();
    const [mobileOpen, setMobileOpen] = useState(false);
    const [isAdmin, setIsAdmin] = useState(false);
    const [mounted, setMounted] = useState(false);

    const isAuth = state.stage === "authenticated";

    // Prevent hydration mismatch for theme-dependent UI
    useEffect(() => {
        setMounted(true);
    }, []);

    useEffect(() => {
        if (isAuth) {
            api.checkAdmin().then((res) => setIsAdmin(res.is_admin)).catch(() => { });
        }
    }, [isAuth]);

    const navLinks = [
        { href: "/", label: t("nav.home"), icon: Home },
        { href: "/diary", label: t("nav.diary"), icon: BookOpen },
        { href: "/diary/wall", label: "Friends Wall", icon: UserCheck },
        { href: "/diary/public", label: "Public Wall", icon: Globe },
        { href: "/friends", label: t("nav.friends"), icon: Users },
        { href: "/help", label: t("nav.help"), icon: HelpCircle },
        { href: "/about", label: t("nav.about"), icon: Info },
        { href: "/contact", label: t("nav.contact"), icon: Mail },
        ...(isAdmin ? [{ href: "/admin", label: "Admin", icon: Shield }] : []),
    ];

    const isActive = (href: string) => {
        if (href === "/") return pathname === "/";
        return pathname.startsWith(href);
    };

    const toggleTheme = () => {
        setTheme(theme === "dark" ? "light" : "dark");
    };

    return (
        <header className="sticky top-0 z-40 border-b border-purple-200/50 dark:border-purple-800/30 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-md">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                <div className="flex h-16 items-center justify-between">
                    {/* Logo */}
                    <Link href="/" className="flex items-center gap-2 group" aria-label={t("app.name")}>
                        <div className="h-8 w-8 rounded-lg psychedelic-bg flex items-center justify-center psychedelic-glow">
                            <BookOpen className="h-5 w-5 text-white" />
                        </div>
                        <span className="text-lg font-bold psychedelic-text">{t("app.name")}</span>
                    </Link>

                    {/* Desktop nav */}
                    <nav className="hidden md:flex items-center gap-1" aria-label="Main navigation">
                        {isAuth &&
                            navLinks.map((link) => {
                                const Icon = link.icon;
                                return (
                                    <Link
                                        key={link.href}
                                        href={link.href}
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
                    <div className="flex items-center gap-2">
                        <button
                            onClick={toggleTheme}
                            className="p-2 rounded-lg text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
                            aria-label={mounted ? (theme === "dark" ? t("theme.light") : t("theme.dark")) : ""}
                        >
                            {mounted ? (theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />) : <div className="h-5 w-5" />}
                        </button>

                        {isAuth && (
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={logout}
                                leftIcon={<LogOut className="h-4 w-4" />}
                                className="hidden md:flex"
                            >
                                {t("nav.logout")}
                            </Button>
                        )}

                        {/* Mobile menu button */}
                        <button
                            onClick={() => setMobileOpen(!mobileOpen)}
                            className="p-2 rounded-lg text-zinc-500 hover:text-purple-600 dark:text-zinc-400 dark:hover:text-purple-400 md:hidden"
                            aria-label={mobileOpen ? "Close menu" : "Open menu"}
                            aria-expanded={mobileOpen}
                        >
                            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                        </button>
                    </div>
                </div>

                {/* Mobile nav */}
                {mobileOpen && (
                    <nav className="md:hidden border-t border-purple-100 dark:border-purple-800/30 py-3" aria-label="Mobile navigation">
                        {isAuth &&
                            navLinks.map((link) => {
                                const Icon = link.icon;
                                return (
                                    <Link
                                        key={link.href}
                                        href={link.href}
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
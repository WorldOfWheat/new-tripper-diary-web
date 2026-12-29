"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { Shield, Trash2, Key, Search, RefreshCw, ChevronLeft, Users, ScrollText, MessageCircle, ExternalLink, Globe, Trash, Database, Eye, LogIn } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { Modal, ConfirmModal } from "@/components/ui/Modal";
import { api, getApiUrl, type AdminUser } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/formatDate";

interface AuditLogEntry {
    line: string;
}

type Tab = "users" | "telegram" | "audit-log" | "s3-cleanup";

export default function AdminPage() {
    const { t } = useTranslation();
    const router = useRouter();
    const { state } = useAuth();
    const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
    const [users, setUsers] = useState<AdminUser[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [deleteUserConfirm, setDeleteUserConfirm] = useState<string | null>(null);
    const [actionLoading, setActionLoading] = useState<string | null>(null);

    // Audit log state
    const AUDIT_LOG_PAGE_SIZE = 50;
    const [activeTab, setActiveTab] = useState<Tab>("users");
    const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
    const [auditLoading, setAuditLoading] = useState(false);
    const [auditLoadingMore, setAuditLoadingMore] = useState(false);
    const [auditTotal, setAuditTotal] = useState(0);
    const [auditOffset, setAuditOffset] = useState(0);
    const [auditHasMore, setAuditHasMore] = useState(true);

    // Telegram webhook state
    const [webhookStatus, setWebhookStatus] = useState<{ configured: boolean; url: string | null; error: string | null } | null>(null);
    const [webhookLoading, setWebhookLoading] = useState(false);
    const [webhookSetting, setWebhookSetting] = useState(false);
    const [entriesUser, setEntriesUser] = useState<AdminUser | null>(null);
    const [userEntries, setUserEntries] = useState<{ entry_id: string; title: string; visibility: string; starred: boolean; occurred_on: string; created_at: string }[]>([]);
    const [entriesLoading, setEntriesLoading] = useState(false);
    const [deleteEntryConfirm, setDeleteEntryConfirm] = useState<string | null>(null);
    const [entriesStatus, setEntriesStatus] = useState<string | null>(null);
    const [webhookUrl, setWebhookUrl] = useState("");

    // Stats for passkey warning
    const noPasskeyUsers = users.filter((u) => u.passkey_count === 0);

    // Login records state
    const [loginRecordsUser, setLoginRecordsUser] = useState<AdminUser | null>(null);
    const [loginRecords, setLoginRecords] = useState<{ id: string; ip_address: string; auth_method: string; created_at: string }[]>([]);
    const [loginRecordsLoading, setLoginRecordsLoading] = useState(false);

    // S3 cleanup state
    const [s3Orphans, setS3Orphans] = useState<{ object_id: string; user_id: string; kind: string; status: string; byte_size: number; created_at: string; reason: string }[]>([]);
    const [s3OrphansLoading, setS3OrphansLoading] = useState(false);
    const [s3CleanupLoading, setS3CleanupLoading] = useState(false);
    const [s3CleanupResult, setS3CleanupResult] = useState<string | null>(null);

    const defaultWebhookUrl = `${getApiUrl()}/api/v1/telegram/webhook`;

    const translateOr = useCallback((key: string, fallback: string) => {
        const value = t(key);
        return value !== key ? value : fallback;
    }, [t]);

    const loadWebhookStatus = useCallback(async () => {
        setWebhookLoading(true);
        setError(null);
        try {
            const data = await api.getTelegramWebhookStatus();
            setWebhookStatus(data);
            setWebhookUrl(data.url || defaultWebhookUrl);
        } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            setError(msg || t("errors.failed_load_webhook_status"));
        } finally {
            setWebhookLoading(false);
        }
    }, [defaultWebhookUrl, t]);

    const handleSetWebhook = useCallback(async () => {
        setWebhookSetting(true);
        setError(null);
        try {
            const data = await api.setTelegramWebhook(webhookUrl);
            if (data.ok) {
                await loadWebhookStatus();
            } else {
                setError(data.description || t("errors.failed_set_webhook"));
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_set_webhook"));
        } finally {
            setWebhookSetting(false);
        }
    }, [webhookUrl, loadWebhookStatus, t]);

    const handleDeleteWebhook = useCallback(async () => {
        setWebhookSetting(true);
        setError(null);
        try {
            await api.deleteTelegramWebhook();
            await loadWebhookStatus();
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_delete_webhook"));
        } finally {
            setWebhookSetting(false);
        }
    }, [loadWebhookStatus, t]);

    // Plain event handler — no reactive dependencies, so memoisation is
    // unnecessary and the React Compiler cannot preserve it.
    const handleViewLoginRecords = async (user: AdminUser) => {
        setLoginRecordsUser(user);
        setLoginRecordsLoading(true);
        setError(null);
        try {
            const data = await api.adminListLoginRecords(user.user_id);
            setLoginRecords(data.login_records);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_load_login_records"));
        } finally {
            setLoginRecordsLoading(false);
        }
    };

    const handleLoadS3Orphans = useCallback(async () => {
        setS3OrphansLoading(true);
        setError(null);
        setS3CleanupResult(null);
        try {
            const data = await api.adminListS3Orphans();
            setS3Orphans(data.orphaned);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_load_s3_orphans"));
        } finally {
            setS3OrphansLoading(false);
        }
    }, [t]);

    const handleCleanupS3Orphans = useCallback(async () => {
        setS3CleanupLoading(true);
        setError(null);
        try {
            const data = await api.adminCleanupS3Orphans();
            setS3CleanupResult(t("admin.s3.deleted", { deleted: data.deleted_count, failed: data.failed_count }));
            setS3Orphans([]);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_cleanup_s3_orphans"));
        } finally {
            setS3CleanupLoading(false);
        }
    }, [t]);

    const loadUsers = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            await api.checkAdmin();
            setIsAdmin(true);
            const usersRes = await api.listUsers();
            setUsers(usersRes.users as AdminUser[]);
        } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            if (msg.includes("403") || msg.includes("forbidden") || msg.includes("Admin access required")) {
                setIsAdmin(false);
            } else {
                setError(msg || t("errors.failed_load_admin_data"));
            }
        } finally {
            setLoading(false);
        }
    }, [t]);

    const loadAuditLog = useCallback(async () => {
        setAuditLoading(true);
        setAuditOffset(0);
        setAuditHasMore(true);
        setError(null);
        try {
            const res = await api.getAuditLog(AUDIT_LOG_PAGE_SIZE, 0);
            setAuditEntries(res.entries);
            setAuditTotal(res.total_lines);
            setAuditHasMore(res.entries.length >= AUDIT_LOG_PAGE_SIZE);
        } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            setError(msg || t("errors.failed_load_audit_log"));
        } finally {
            setAuditLoading(false);
        }
    }, [t]);

    const loadMoreAuditLog = useCallback(async () => {
        if (auditLoadingMore || !auditHasMore) return;
        setAuditLoadingMore(true);
        const newOffset = auditOffset + AUDIT_LOG_PAGE_SIZE;
        try {
            const res = await api.getAuditLog(AUDIT_LOG_PAGE_SIZE, newOffset);
            if (res.entries.length === 0) {
                setAuditHasMore(false);
            } else {
                setAuditEntries((prev) => [...prev, ...res.entries]);
                setAuditOffset(newOffset);
                setAuditHasMore(res.entries.length >= AUDIT_LOG_PAGE_SIZE);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : "";
            setError(msg || t("errors.failed_load_more_audit_log"));
        } finally {
            setAuditLoadingMore(false);
        }
    }, [auditOffset, auditLoadingMore, auditHasMore, t]);

    // IntersectionObserver for infinite scroll
    const sentinelRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (activeTab !== "audit-log") return;
        const el = sentinelRef.current;
        if (!el) return;
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0].isIntersecting && auditHasMore && !auditLoadingMore && !auditLoading) {
                    loadMoreAuditLog();
                }
            },
            { rootMargin: "200px" }
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [activeTab, auditHasMore, auditLoadingMore, auditLoading, loadMoreAuditLog]);

    useEffect(() => {
        if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
            return;
        }
        if (state.stage !== "authenticated") return;
        // Kick the fetch off asynchronously so the effect body itself does not
        // call setState synchronously (react-hooks/set-state-in-effect).
        void (async () => {
            await loadUsers();
        })();
    }, [state.stage, state, router, loadUsers]);

    // Load audit log when tab switches to it
    useEffect(() => {
        if (activeTab !== "audit-log" || isAdmin !== true) return;
        void (async () => {
            await loadAuditLog();
        })();
    }, [activeTab, isAdmin, loadAuditLog]);

    const handleViewEntries = useCallback(async (user: AdminUser) => {
        setEntriesUser(user);
        setEntriesLoading(true);
        setEntriesStatus(null);
        setError(null);
        try {
            const data = await api.adminListUserEntries(user.user_id);
            setUserEntries(data.entries);
        } catch (err) {
            setEntriesStatus("error");
            setError(err instanceof Error ? err.message : t("errors.failed_load_entries"));
        } finally {
            setEntriesLoading(false);
        }
    }, [t]);

    const handleDeleteEntry = async () => {
        if (!deleteEntryConfirm || !entriesUser) return;
        setActionLoading("entry:" + deleteEntryConfirm);
        setError(null);
        try {
            await api.deletePublicEntry(deleteEntryConfirm);
            setUserEntries((prev) => prev.filter((e) => e.entry_id !== deleteEntryConfirm));
            setEntriesStatus("success");
            setDeleteEntryConfirm(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_delete_entry"));
        } finally {
            setActionLoading(null);
        }
    };

    const handleDeleteUser = async () => {
        if (!deleteUserConfirm) return;
        setActionLoading(deleteUserConfirm);
        setError(null);
        try {
            await api.deleteUser(deleteUserConfirm);
            setUsers((prev) => prev.filter((u) => u.user_id !== deleteUserConfirm));
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_delete_user"));
        } finally {
            setActionLoading(null);
            setDeleteUserConfirm(null);
        }
    };

    if (state.stage === "loading") {
        return (
            <div data-testid="admin-loading" className="flex flex-1 items-center justify-center min-h-screen">
                <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
            </div>
        );
    }

    if (state.stage === "authenticated" && isAdmin === false) {
        return (
            <div id="main-content" data-testid="admin-access-denied" className="min-h-screen">
                <div className="psychedelic-bg text-white py-12">
                    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                        <h1 className="text-3xl font-bold">{t("admin.title")}</h1>
                    </div>
                </div>
                <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 text-center">
                    <Shield className="h-16 w-16 text-red-400 mx-auto mb-4" />
                    <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-2">{t("admin.access_denied")}</h2>
                    <p className="text-zinc-500 dark:text-zinc-400">{t("admin.no_privileges")}</p>
                    <Button variant="outline" data-testid="admin-go-home-button" className="mt-6" onClick={() => router.push("/")}>
                        <ChevronLeft className="h-4 w-4 mr-1" /> {t("admin.go_home")}
                    </Button>
                </div>
            </div>
        );
    }

    const filteredUsers = users.filter((u) =>
        u.display_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (u.email && u.email.toLowerCase().includes(searchQuery.toLowerCase()))
    );

    return (
        <div id="main-content" data-testid="admin-page" className="min-h-screen">
            <div className="bg-gradient-to-r from-red-600 via-purple-600 to-blue-600 text-white py-12">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                    <div className="flex items-center gap-3 mb-4">
                        <Shield className="h-8 w-8" />
                        <h1 className="text-3xl font-bold">{t("admin.title")}</h1>
                    </div>
                    <p className="text-white/70">{t("admin.panel_desc")}</p>
                </div>
            </div>

            {/* Tab bar */}
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 mt-6">
                <div className="flex gap-1 bg-zinc-100 dark:bg-zinc-800 rounded-xl p-1">
                    <button
                        onClick={() => setActiveTab("users")}
                        data-testid="admin-tab-users"
                        className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-all ${activeTab === "users"
                            ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm"
                            : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300"
                            }`}
                    >
                        <Users className="h-4 w-4" />
                        {t("admin.tab.users")}
                    </button>
                    <button
                        onClick={() => setActiveTab("audit-log")}
                        data-testid="admin-tab-audit-log"
                        className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-all ${activeTab === "audit-log"
                            ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm"
                            : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300"
                            }`}
                    >
                        <ScrollText className="h-4 w-4" />
                        {t("admin.tab.audit_log")}
                    </button>
                    <button
                        onClick={() => setActiveTab("telegram")}
                        data-testid="admin-tab-telegram"
                        className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-all ${activeTab === "telegram"
                            ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm"
                            : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300"
                            }`}
                    >
                        <MessageCircle className="h-4 w-4" />
                        {t("admin.tab.telegram")}
                    </button>
                    <button
                        onClick={() => setActiveTab("s3-cleanup")}
                        data-testid="admin-tab-s3-cleanup"
                        className={`flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-all ${activeTab === "s3-cleanup"
                            ? "bg-white dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 shadow-sm"
                            : "text-zinc-500 dark:text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-300"
                            }`}
                    >
                        <Database className="h-4 w-4" />
                        {t("admin.tab.s3")}
                    </button>
                </div>
            </div>

            <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
                {error && (
                    <div data-testid="admin-error" className="mb-6 p-4 rounded-xl text-sm font-medium bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300">
                        {error}
                    </div>
                )}

                {/* ── Users Tab ── */}
                {activeTab === "users" && (
                    <>
                        {/* Search and refresh */}
                        <div className="flex gap-2 mb-8">
                            <div className="relative flex-1">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-zinc-400" />
                                <input
                                    type="text"
                                    data-testid="admin-users-search-input"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder={t("admin.search_placeholder")}
                                    className="w-full pl-10 pr-4 py-3 bg-white dark:bg-zinc-900 border border-red-200 dark:border-red-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-red-400 text-zinc-900 dark:text-zinc-100"
                                />
                            </div>
                            <Button variant="outline" size="sm" data-testid="admin-users-refresh-button" onClick={loadUsers} leftIcon={<RefreshCw className="h-4 w-4" />}>
                                {t("admin.refresh")}
                            </Button>
                        </div>

                        {/* Stats */}
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 mb-8">
                            <div className="bg-white dark:bg-zinc-900 rounded-xl p-5 psychedelic-border">
                                <p className="text-3xl font-bold text-zinc-900 dark:text-zinc-100">{users.length}</p>
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("admin.stats.total_users")}</p>
                            </div>
                            <div className="bg-white dark:bg-zinc-900 rounded-xl p-5 psychedelic-border">
                                <p className="text-3xl font-bold text-green-600">{users.filter((u) => u.has_master_key).length}</p>
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("admin.stats.with_master_key")}</p>
                            </div>
                            <div className="bg-white dark:bg-zinc-900 rounded-xl p-5 psychedelic-border">
                                <p className="text-3xl font-bold text-purple-600">{users.reduce((sum, u) => sum + u.entry_count, 0)}</p>
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("admin.stats.total_entries")}</p>
                            </div>
                            <div className="bg-white dark:bg-zinc-900 rounded-xl p-5 psychedelic-border">
                                <p className="text-3xl font-bold text-amber-600">{noPasskeyUsers.length}</p>
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("admin.stats.no_passkey")}</p>
                            </div>
                        </div>

                        {/* Passkey warning banner */}
                        {noPasskeyUsers.length > 0 && (
                            <div className="mb-6 p-4 rounded-xl text-sm font-medium bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300">
                                ⚠️ {t("admin.passkey_warning", { count: noPasskeyUsers.length })}
                            </div>
                        )}

                        {/* Users table */}
                        {loading ? (
                            <div data-testid="admin-users-loading" className="flex justify-center py-12">
                                <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                            </div>
                        ) : filteredUsers.length === 0 ? (
                            <div data-testid="admin-users-empty-state" className="text-center py-12 bg-white dark:bg-zinc-900 rounded-2xl psychedelic-border">
                                <Users className="h-16 w-16 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
                                <p className="text-zinc-500 dark:text-zinc-400 text-lg">{t("admin.users_empty")}</p>
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table data-testid="admin-users-table" className="w-full bg-white dark:bg-zinc-900 rounded-xl overflow-hidden psychedelic-border">
                                    <thead>
                                        <tr className="border-b border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/50">
                                            <th className="text-left px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.th.name")}</th>
                                            <th className="text-left px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.th.email")}</th>
                                            <th className="text-center px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.th.master_key")}</th>
                                            <th className="text-center px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.th.passkeys")}</th>
                                            <th className="text-center px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.th.entries")}</th>
                                            <th className="text-left px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.th.created")}</th>
                                            <th className="text-right px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.th.actions")}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                                        {filteredUsers.map((user) => (
                                            <tr key={user.user_id} data-testid={`admin-user-row-${user.user_id}`} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30 transition-colors">
                                                <td className="px-4 py-3">
                                                    <div className="flex items-center gap-3">
                                                        <div className="h-8 w-8 rounded-full psychedelic-bg flex items-center justify-center text-white font-bold text-sm">
                                                            {user.display_name?.[0]?.toUpperCase() || "?"}
                                                        </div>
                                                        <span className="font-medium text-zinc-900 dark:text-zinc-100">
                                                            {user.display_name}
                                                        </span>
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3 text-sm text-zinc-500 dark:text-zinc-400">
                                                    {user.email || "—"}
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    {user.has_master_key ? (
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300">
                                                            <Key className="h-3 w-3 mr-1" />
                                                            {t("admin.yes")}
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-zinc-100 dark:bg-zinc-800 text-zinc-500">
                                                            {t("admin.no")}
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 text-center">
                                                    {user.passkey_count > 0 ? (
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300">
                                                            {user.passkey_count}
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300" title={t("admin.passkey_missing")}>
                                                            0
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-4 py-3 text-center text-sm text-zinc-600 dark:text-zinc-400">
                                                    {user.entry_count}
                                                </td>
                                                <td className="px-4 py-3 text-sm text-zinc-500 dark:text-zinc-400">
                                                    {formatDate(user.created_at)}
                                                </td>
                                                <td className="px-4 py-3 text-right flex items-center justify-end gap-1">
                                                    <button
                                                        onClick={() => handleViewLoginRecords(user)}
                                                        data-testid={`admin-user-logins-button-${user.user_id}`}
                                                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-colors"
                                                        title={t("admin.logins")}
                                                    >
                                                        <LogIn className="h-3.5 w-3.5 inline mr-1" />
                                                        {t("admin.logins")}
                                                    </button>
                                                    <button
                                                        onClick={() => handleViewEntries(user)}
                                                        data-testid={`admin-user-entries-button-${user.user_id}`}
                                                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-purple-600 dark:hover:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-colors"
                                                        title={t("admin.entries")}
                                                    >
                                                        <ScrollText className="h-3.5 w-3.5 inline mr-1" />
                                                        {t("admin.entries")}
                                                    </button>
                                                    <button
                                                        onClick={() => setDeleteUserConfirm(user.user_id)}
                                                        data-testid={`admin-user-delete-button-${user.user_id}`}
                                                        disabled={actionLoading === user.user_id}
                                                        className="p-2 rounded-lg text-zinc-400 hover:text-red-500 transition-colors hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-30"
                                                        title={t("admin.delete")}
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </>
                )}

                {/* ── Audit Log Tab ── */}
                {activeTab === "audit-log" && (
                    <div data-testid="admin-audit-log-panel">
                        <div className="flex items-center justify-between mb-4">
                            <div className="flex items-center gap-2">
                                <ScrollText className="h-5 w-5 text-zinc-500" />
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                                    {t("admin.audit.total_entries", { count: auditTotal })}
                                    {auditHasMore && auditEntries.length > 0 && (
                                        <span className="ml-1 text-amber-500">{t("admin.audit.showing_last", { count: auditEntries.length })}</span>
                                    )}
                                </p>
                            </div>
                            <Button
                                variant="outline"
                                size="sm"
                                data-testid="admin-audit-log-refresh-button"
                                onClick={loadAuditLog}
                                leftIcon={<RefreshCw className="h-4 w-4" />}
                                loading={auditLoading}
                            >
                                {t("admin.refresh")}
                            </Button>
                        </div>

                        {auditLoading ? (
                            <div data-testid="admin-audit-log-loading" className="flex justify-center py-12">
                                <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                            </div>
                        ) : auditEntries.length === 0 ? (
                            <div data-testid="admin-audit-log-empty-state" className="text-center py-12 bg-white dark:bg-zinc-900 rounded-2xl psychedelic-border">
                                <ScrollText className="h-16 w-16 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
                                <p className="text-zinc-500 dark:text-zinc-400 text-lg">{t("admin.audit.empty")}</p>
                                <p className="text-sm text-zinc-400 dark:text-zinc-500 mt-1">{t("admin.audit.configure_hint")}</p>
                            </div>
                        ) : (
                            <div className="bg-white dark:bg-zinc-900 rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 shadow-sm">
                                <div className="overflow-x-auto max-h-[65vh] overflow-y-auto">
                                    <table data-testid="admin-audit-log-table" className="w-full text-sm">
                                        <thead className="bg-zinc-50 dark:bg-zinc-800/50 sticky top-0">
                                            <tr className="border-b border-zinc-200 dark:border-zinc-700">
                                                <th className="text-left px-4 py-3 font-semibold text-zinc-600 dark:text-zinc-400 whitespace-nowrap">{t("admin.audit.th.time")}</th>
                                                <th className="text-left px-4 py-3 font-semibold text-zinc-600 dark:text-zinc-400 whitespace-nowrap">{t("admin.audit.th.type")}</th>
                                                <th className="text-left px-4 py-3 font-semibold text-zinc-600 dark:text-zinc-400 whitespace-nowrap">{t("admin.audit.th.actor")}</th>
                                                <th className="text-left px-4 py-3 font-semibold text-zinc-600 dark:text-zinc-400 whitespace-nowrap">{t("admin.audit.th.action")}</th>
                                                <th className="text-left px-4 py-3 font-semibold text-zinc-600 dark:text-zinc-400 whitespace-nowrap">{t("admin.audit.th.target")}</th>
                                                <th className="text-left px-4 py-3 font-semibold text-zinc-600 dark:text-zinc-400 whitespace-nowrap">{t("admin.audit.th.details")}</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                                            {auditEntries.map((entry, i) => {
                                                // Strip HMAC suffix and parse JSON
                                                let formatted = entry.line;
                                                const hmacIdx = entry.line.lastIndexOf("|hmac=");
                                                if (hmacIdx !== -1) {
                                                    formatted = entry.line.slice(0, hmacIdx);
                                                }
                                                let parsed: Record<string, unknown> | null = null;
                                                try {
                                                    parsed = JSON.parse(formatted);
                                                } catch {
                                                    // fallback: show raw
                                                }
                                                if (!parsed) {
                                                    return (
                                                        <tr key={i} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30">
                                                            <td colSpan={6} className="px-4 py-3 text-xs font-mono text-green-600 dark:text-green-400 break-all">{entry.line}</td>
                                                        </tr>
                                                    );
                                                }
                                                // Extract fields
                                                const eventType = parsed.event_type as string;
                                                const timestamp = parsed.timestamp as string;
                                                const action = parsed.action as string | undefined;
                                                const actorEmail = parsed.actor_email as string | undefined;
                                                const actorId = parsed.actor_id as string | undefined;
                                                const actorType = parsed.actor_type as string | undefined;
                                                const targetEmail = parsed.target_email as string | undefined;
                                                const targetUserId = parsed.target_user_id as string | undefined;
                                                // Extract extra fields not in standard columns
                                                const standardKeys = new Set(["event_schema_version", "event_type", "timestamp", "prev_hash", "actor_type", "actor_id", "actor_email", "action", "target_user_id", "target_email"]);
                                                const extraFields = Object.entries(parsed).filter(([k]) => !standardKeys.has(k));
                                                // Translate type and action
                                                const typeLabel = translateOr(`admin.audit.type_${eventType}`, eventType);
                                                const actionLabel = action ? translateOr(`admin.audit.action_${action}`, action) : "";
                                                // Actor display
                                                const actorDisplay = actorEmail || (actorType === "admin" ? t("admin.audit.actor_self") : actorId?.slice(0, 8) || "—");
                                                // Target display
                                                const targetDisplay = targetEmail || (targetUserId ? targetUserId.slice(0, 8) + "…" : "—");
                                                // Format timestamp to local time
                                                const timeDisplay = formatDateTime(timestamp);
                                                // Details
                                                const detailsStr = extraFields.length > 0
                                                    ? extraFields.map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ")
                                                    : "—";
                                                return (
                                                    <tr key={i} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30 transition-colors">
                                                        <td className="px-4 py-3 text-xs text-zinc-500 dark:text-zinc-400 font-mono whitespace-nowrap">{timeDisplay}</td>
                                                        <td className="px-4 py-3">
                                                            <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${eventType === "admin_action"
                                                                ? "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                                                                : eventType === "auth_failure" || eventType === "unauthorized_access"
                                                                    ? "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300"
                                                                    : "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300"
                                                                }`}>{typeLabel}</span>
                                                        </td>
                                                        <td className="px-4 py-3 text-sm text-zinc-700 dark:text-zinc-300">{actorDisplay}</td>
                                                        <td className="px-4 py-3 text-sm text-zinc-700 dark:text-zinc-300">{actionLabel}</td>
                                                        <td className="px-4 py-3 text-sm text-zinc-500 dark:text-zinc-400 font-mono">{targetDisplay}</td>
                                                        <td className="px-4 py-3 text-xs text-zinc-400 dark:text-zinc-500">
                                                            <div className="flex items-center gap-1.5">
                                                                <span className="truncate max-w-[160px]" title={detailsStr}>{detailsStr}</span>
                                                                <button
                                                                    onClick={() => navigator.clipboard.writeText(entry.line)}
                                                                    className="shrink-0 p-1 rounded text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors"
                                                                    title={t("common.copy")}
                                                                >
                                                                    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                                        <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                                                    </svg>
                                                                </button>
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                    {/* Infinite scroll sentinel */}
                                    <div ref={sentinelRef} className="flex items-center justify-center py-4">
                                        {auditLoadingMore && (
                                            <div className="h-6 w-6 rounded-full border-2 border-purple-500 border-t-transparent animate-spin" />
                                        )}
                                        {!auditHasMore && auditEntries.length > 0 && (
                                            <p className="text-xs text-zinc-400 dark:text-zinc-500">— {t("admin.audit.total_entries", { count: auditTotal })} —</p>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {/* ── Telegram Tab ── */}
                {activeTab === "telegram" && (
                    <div data-testid="admin-telegram-panel">
                        <div className="flex items-center justify-between mb-4">
                            <div className="flex items-center gap-2">
                                <MessageCircle className="h-5 w-5 text-zinc-500" />
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">{t("admin.telegram.config")}</p>
                            </div>
                            <Button
                                variant="outline"
                                size="sm"
                                data-testid="admin-telegram-refresh-button"
                                onClick={loadWebhookStatus}
                                leftIcon={<RefreshCw className="h-4 w-4" />}
                                loading={webhookLoading}
                            >
                                {t("admin.refresh")}
                            </Button>
                        </div>

                        {/* Webhook status */}
                        {webhookLoading ? (
                            <div className="flex justify-center py-12">
                                <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                            </div>
                        ) : webhookStatus === null ? (
                            <div className="flex justify-center py-8">
                                <Button variant="secondary" data-testid="admin-telegram-load-status-button" onClick={loadWebhookStatus}>
                                    {t("admin.telegram.load_status")}
                                </Button>
                            </div>
                        ) : (
                            <div className="space-y-6">
                                {/* Status card */}
                                <div data-testid="admin-webhook-status" className={`rounded-xl p-5 border ${webhookStatus.configured
                                    ? "bg-green-50 dark:bg-green-900/10 border-green-200 dark:border-green-800"
                                    : "bg-amber-50 dark:bg-amber-900/10 border-amber-200 dark:border-amber-800"
                                    }`}>
                                    <div className="flex items-center gap-3 mb-3">
                                        <div className={`h-3 w-3 rounded-full ${webhookStatus.configured ? "bg-green-500" : "bg-amber-500"}`} />
                                        <p className="font-semibold text-zinc-900 dark:text-zinc-100">
                                            {webhookStatus.configured ? t("admin.telegram.configured") : t("admin.telegram.not_configured")}
                                        </p>
                                    </div>
                                    {webhookStatus.url && (
                                        <div className="flex items-center gap-2 mt-2">
                                            <Globe className="h-4 w-4 text-zinc-400 flex-shrink-0" />
                                            <code className="text-sm text-zinc-600 dark:text-zinc-400 truncate">{webhookStatus.url}</code>
                                        </div>
                                    )}
                                    {webhookStatus.error && (
                                        <p className="text-sm text-red-500 mt-2">{webhookStatus.error}</p>
                                    )}
                                </div>

                                {/* Set webhook form */}
                                <div className="bg-white dark:bg-zinc-900 rounded-xl p-5 border border-zinc-200 dark:border-zinc-800">
                                    <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 mb-3">{t("admin.telegram.set_url")}</h3>
                                    <div className="flex gap-2">
                                        <input
                                            type="text"
                                            data-testid="admin-webhook-url-input"
                                            value={webhookUrl}
                                            onChange={(e) => setWebhookUrl(e.target.value)}
                                            placeholder={defaultWebhookUrl}
                                            className="flex-1 px-4 py-2.5 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-purple-400 text-zinc-900 dark:text-zinc-100"
                                        />
                                        <Button
                                            variant="primary"
                                            size="sm"
                                            data-testid="admin-webhook-set-button"
                                            onClick={handleSetWebhook}
                                            loading={webhookSetting}
                                            disabled={webhookSetting || !webhookUrl}
                                            leftIcon={<ExternalLink className="h-4 w-4" />}
                                        >
                                            {t("admin.telegram.set")}
                                        </Button>
                                    </div>
                                </div>

                                {/* Delete webhook */}
                                {webhookStatus.configured && (
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        data-testid="admin-webhook-delete-button"
                                        onClick={handleDeleteWebhook}
                                        loading={webhookSetting}
                                        disabled={webhookSetting}
                                        className="text-red-500 border-red-300 hover:bg-red-50 dark:hover:bg-red-900/20"
                                        leftIcon={<Trash className="h-4 w-4" />}
                                    >
                                        {t("admin.telegram.delete")}
                                    </Button>
                                )}
                            </div>
                        )}
                    </div>
                )}

                {/* ── S3 Cleanup Tab ── */}
                {activeTab === "s3-cleanup" && (
                    <div data-testid="admin-s3-panel">
                        <div className="flex items-center justify-between mb-4">
                            <div className="flex items-center gap-2">
                                <Database className="h-5 w-5 text-zinc-500" />
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                                    {s3CleanupResult && (
                                        <span className="text-green-600 dark:text-green-400 font-medium">{s3CleanupResult}</span>
                                    )}
                                </p>
                            </div>
                            <div className="flex gap-2">
                                <Button
                                    variant="outline"
                                    size="sm"
                                    data-testid="admin-s3-scan-button"
                                    onClick={handleLoadS3Orphans}
                                    leftIcon={<Eye className="h-4 w-4" />}
                                    loading={s3OrphansLoading}
                                >
                                    {t("admin.s3.scan")}
                                </Button>
                                <Button
                                    variant="outline"
                                    size="sm"
                                    data-testid="admin-s3-cleanup-button"
                                    onClick={handleCleanupS3Orphans}
                                    leftIcon={<Trash className="h-4 w-4" />}
                                    loading={s3CleanupLoading}
                                    disabled={s3Orphans.length === 0}
                                    className="text-red-500 border-red-300 hover:bg-red-50 dark:hover:bg-red-900/20"
                                >
                                    {t("admin.s3.delete_all", { count: s3Orphans.length })}
                                </Button>
                            </div>
                        </div>

                        {s3OrphansLoading ? (
                            <div className="flex justify-center py-12">
                                <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                            </div>
                        ) : s3CleanupResult ? (
                            <div data-testid="admin-s3-cleanup-result" className="p-6 rounded-xl bg-green-50 dark:bg-green-900/10 border border-green-200 dark:border-green-800 text-center">
                                <Database className="h-12 w-12 text-green-500 mx-auto mb-3" />
                                <p className="text-green-700 dark:text-green-300 font-medium">{s3CleanupResult}</p>
                            </div>
                        ) : s3Orphans.length === 0 ? (
                            <div data-testid="admin-s3-empty-state" className="text-center py-12 bg-white dark:bg-zinc-900 rounded-2xl psychedelic-border">
                                <Database className="h-16 w-16 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
                                <p className="text-zinc-500 dark:text-zinc-400 text-lg">{t("admin.s3.empty")}</p>
                                <p className="text-sm text-zinc-400 dark:text-zinc-500 mt-1">{t("admin.s3.scan_hint")}</p>
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table data-testid="admin-s3-orphans-table" className="w-full bg-white dark:bg-zinc-900 rounded-xl overflow-hidden psychedelic-border">
                                    <thead>
                                        <tr className="border-b border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-800/50">
                                            <th className="text-left px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.s3.th.object_id")}</th>
                                            <th className="text-left px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.s3.th.user_id")}</th>
                                            <th className="text-center px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.s3.th.kind")}</th>
                                            <th className="text-center px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.s3.th.status")}</th>
                                            <th className="text-right px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.s3.th.size")}</th>
                                            <th className="text-left px-4 py-3 text-sm font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.s3.th.reason")}</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                                        {s3Orphans.map((obj) => (
                                            <tr key={obj.object_id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30 transition-colors">
                                                <td className="px-4 py-3 text-xs font-mono text-zinc-600 dark:text-zinc-400" title={obj.object_id || "—"}>
                                                    {obj.object_id ? obj.object_id.toString().slice(0, 8) + "…" : "—"}
                                                </td>
                                                <td className="px-4 py-3 text-xs font-mono text-zinc-500" title={obj.user_id || "—"}>
                                                    {obj.user_id ? obj.user_id.toString().slice(0, 8) + "…" : "—"}
                                                </td>
                                                <td className="px-4 py-3 text-center text-sm text-zinc-600 dark:text-zinc-400">{obj.kind}</td>
                                                <td className="px-4 py-3 text-center">
                                                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${obj.status === "presigned"
                                                        ? "bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300"
                                                        : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                                                        }`}>
                                                        {obj.status}
                                                    </span>
                                                </td>
                                                <td className="px-4 py-3 text-right text-sm text-zinc-500">{(obj.byte_size / 1024).toFixed(1)} KB</td>
                                                <td className="px-4 py-3">
                                                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${obj.reason === "presigned_expired"
                                                        ? "bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300"
                                                        : "bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300"
                                                        }`}>
                                                        {obj.reason === "presigned_expired" ? t("admin.s3.reason_stale") : t("admin.s3.reason_orphaned")}
                                                    </span>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* ── Entries Modal ── */}
            {entriesUser && (
                <Modal
                    open={!!entriesUser}
                    onClose={() => { setEntriesUser(null); setEntriesStatus(null); }}
                    title={`${entriesUser.display_name}${t("admin.entries_title")}`}
                    testId="admin-user-entries-modal"
                >
                    {entriesLoading ? (
                        <div className="flex justify-center py-8">
                            <div className="h-8 w-8 rounded-full border-3 border-purple-500 border-t-transparent animate-spin" />
                        </div>
                    ) : entriesStatus === "success" ? (
                        <div className="p-4 rounded-xl text-sm bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 text-green-700 dark:text-green-300 mb-4">
                            {t("admin.entries_delete_success")}
                        </div>
                    ) : userEntries.length === 0 ? (
                        <p className="text-zinc-500 dark:text-zinc-400 text-center py-8">{t("admin.entries_empty")}</p>
                    ) : (
                        <div className="max-h-[50vh] overflow-y-auto">
                            <table className="w-full text-sm">
                                <thead className="bg-zinc-50 dark:bg-zinc-800/50 sticky top-0">
                                    <tr className="border-b border-zinc-200 dark:border-zinc-700">
                                        <th className="text-left px-3 py-2 font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.entries.th.title")}</th>
                                        <th className="text-center px-3 py-2 font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.entries.th.visibility")}</th>
                                        <th className="text-left px-3 py-2 font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.entries.th.date")}</th>
                                        <th className="text-right px-3 py-2 font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.entries.th.actions")}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                                    {userEntries.map((entry) => (
                                        <tr key={entry.entry_id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30 transition-colors">
                                            <td className="px-3 py-2 text-zinc-900 dark:text-zinc-100 truncate max-w-[200px]" title={entry.title}>
                                                {entry.title || "—"}
                                            </td>
                                            <td className="px-3 py-2 text-center">
                                                <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${entry.visibility === "public"
                                                    ? "bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300"
                                                    : entry.visibility === "friends"
                                                        ? "bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300"
                                                        : "bg-zinc-100 dark:bg-zinc-800 text-zinc-500"
                                                    }`}>
                                                    {translateOr(`diary.visibility.${entry.visibility}`, entry.visibility)}
                                                </span>
                                            </td>
                                            <td className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                                                {formatDate(entry.occurred_on)}
                                            </td>
                                            <td className="px-3 py-2 text-right">
                                                {entry.visibility === "public" && (
                                                    <button
                                                        onClick={() => setDeleteEntryConfirm(entry.entry_id)}
                                                        data-testid={`admin-user-entry-delete-button-${entry.entry_id}`}
                                                        disabled={actionLoading === "entry:" + entry.entry_id}
                                                        className="p-1.5 rounded-lg text-zinc-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-30 transition-colors"
                                                        title={t("admin.entries.delete")}
                                                    >
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    </button>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Modal>
            )}

            <ConfirmModal
                open={!!deleteEntryConfirm}
                onClose={() => setDeleteEntryConfirm(null)}
                onConfirm={handleDeleteEntry}
                title={t("admin.entries.delete")}
                message={t("admin.entries_delete_confirm")}
                confirmLabel={t("admin.entries.delete")}
                loading={actionLoading?.startsWith("entry:")}
                testId="admin-delete-entry-confirm-modal"
            />

            {loginRecordsUser && (
                <Modal
                    open={!!loginRecordsUser}
                    onClose={() => setLoginRecordsUser(null)}
                    title={`${t("admin.login_records_title")} - ${loginRecordsUser.display_name}`}
                    testId="admin-login-records-modal"
                >
                    {loginRecordsLoading ? (
                        <div className="flex justify-center py-8">
                            <div className="h-8 w-8 rounded-full border-3 border-purple-500 border-t-transparent animate-spin" />
                        </div>
                    ) : loginRecords.length === 0 ? (
                        <p className="text-zinc-500 dark:text-zinc-400 text-center py-8">{t("admin.login_records_empty")}</p>
                    ) : (
                        <div className="max-h-[50vh] overflow-y-auto">
                            <table className="w-full text-sm">
                                <thead className="bg-zinc-50 dark:bg-zinc-800/50 sticky top-0">
                                    <tr className="border-b border-zinc-200 dark:border-zinc-700">
                                        <th className="text-left px-3 py-2 font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.login_records.time")}</th>
                                        <th className="text-left px-3 py-2 font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.login_records.ip")}</th>
                                        <th className="text-left px-3 py-2 font-semibold text-zinc-600 dark:text-zinc-400">{t("admin.login_records.method")}</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                                    {loginRecords.map((r) => (
                                        <tr key={r.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30 transition-colors">
                                            <td className="px-3 py-2 text-xs text-zinc-500 dark:text-zinc-400 font-mono whitespace-nowrap">
                                                {formatDateTime(r.created_at)}
                                            </td>
                                            <td className="px-3 py-2 text-xs font-mono text-zinc-700 dark:text-zinc-300">{r.ip_address}</td>
                                            <td className="px-3 py-2">
                                                {translateOr(`settings.login_history.method_${r.auth_method}`, r.auth_method)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </Modal>
            )}

            <ConfirmModal
                open={!!deleteUserConfirm}
                onClose={() => setDeleteUserConfirm(null)}
                onConfirm={handleDeleteUser}
                title={t("admin.delete_user_title")}
                message={t("admin.delete_user_message")}
                confirmLabel={t("admin.delete_user_confirm")}
                loading={actionLoading === deleteUserConfirm}
                testId="admin-delete-user-confirm-modal"
            />
        </div>
    );
}
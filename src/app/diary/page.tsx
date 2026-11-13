"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, Star, ArrowUpDown, BookOpen, AlertTriangle, Download, Upload, Loader2 } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { api, ApiEntrySummary } from "@/lib/api";
import { formatDate } from "@/lib/formatDate";
import { exportAllEntriesAsZip, downloadBlob } from "@/lib/exportArchive";
import type { ExportProgress } from "@/lib/exportArchive";
import { BulkImportModal } from "@/components/diary/BulkImportModal";

const PAGE_SIZE = 30;

type FilterMode = "all" | "starred";
type SortMode = "date_desc" | "date_asc";

export default function DiaryListPage() {
    const { t } = useTranslation();
    const router = useRouter();
    const { state } = useAuth();
    const missingMasterKey = state.stage === "authenticated" && state.masterKey === null;
    const [entries, setEntries] = useState<ApiEntrySummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<FilterMode>("all");
    const [sort, setSort] = useState<SortMode>("date_desc");
    const [search, setSearch] = useState("");
    const [exporting, setExporting] = useState(false);
    const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
    const [exportStatus, setExportStatus] = useState<"idle" | "progress" | "success" | "error">("idle");
    const [exportError, setExportError] = useState<string | null>(null);
    const [importOpen, setImportOpen] = useState(false);

    // Cursor-based pagination.
    // `cursor` and `hasMore` are state (not refs) because they are read
    // during render — refs must not be accessed while rendering.
    const [cursor, setCursor] = useState<string | null>(null);
    const [hasMore, setHasMore] = useState(true);
    const sentinelRef = useRef<HTMLDivElement | null>(null);

    // Sort direction for API
    const apiSort = sort === "date_desc" ? "occurred_on_desc" : "occurred_on_asc";

    const loadEntries = useCallback(async (nextCursor?: string | null) => {
        const isInitial = !nextCursor;
        if (isInitial) {
            setLoading(true);
        } else {
            setLoadingMore(true);
        }
        setError(null);
        try {
            const params: Parameters<typeof api.getEntries>[0] = {
                limit: PAGE_SIZE,
                sort: apiSort,
                cursor: nextCursor ?? undefined,
            };
            // Pass starred filter to API so cursor pagination works correctly
            if (filter === "starred") {
                params.starred = true;
            }
            const res = await api.getEntries(params);
            const newEntries = res.entries || [];
            if (isInitial) {
                setEntries(newEntries);
            } else {
                setEntries((prev) => [...prev, ...newEntries]);
            }
            setCursor(res.next_cursor ?? null);
            setHasMore(res.next_cursor != null);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to load entries");
        } finally {
            setLoading(false);
            setLoadingMore(false);
        }
    }, [apiSort, filter]);

    // Initial load + reset when filter/sort changes
    useEffect(() => {
        if (state.stage !== "authenticated") return;
        // Reset pagination then fetch the first page. The resets live inside
        // the async callback so the effect body itself does not setState
        // synchronously (react-hooks/set-state-in-effect).
        void (async () => {
            setCursor(null);
            setHasMore(true);
            await loadEntries(null);
        })();
    }, [filter, sort, state.stage, loadEntries]);

    // IntersectionObserver for infinite scroll
    useEffect(() => {
        if (loading || loadingMore || !hasMore) return;
        const sentinel = sentinelRef.current;
        if (!sentinel) return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0].isIntersecting && hasMore && !loadingMore && !loading) {
                    loadEntries(cursor);
                }
            },
            { rootMargin: "200px" }
        );
        observer.observe(sentinel);
        return () => observer.disconnect();
    }, [loading, loadingMore, hasMore, cursor, loadEntries]);

    const filtered = useMemo(() => {
        // Show ALL loaded entries when no search; apply filter + search client-side
        let result = [...entries];
        if (filter === "starred") {
            result = result.filter((e) => e.starred);
        }
        if (search.trim()) {
            const q = search.toLowerCase();
            result = result.filter((e) => e.title.toLowerCase().includes(q));
        }
        // No client-side sort needed — API already returns sorted
        return result;
    }, [entries, filter, search]);

    const handleExportAll = useCallback(async () => {
        setExporting(true);
        setExportError(null);
        setExportStatus("progress");
        setExportProgress({ current: 0, total: 0, message: t("diary.export_fetching") });
        const mk = state.stage === "authenticated" ? state.masterKey : null;
        try {
            const blob = await exportAllEntriesAsZip(
                mk as Uint8Array | null,
                (progress) => setExportProgress({ ...progress }),
            );
            const now = new Date();
            const dateStr = now.toISOString().slice(0, 10);
            downloadBlob(blob, `tripper-diary-export-${dateStr}.zip`);
            setExportStatus("success");
        } catch (err) {
            const message = err instanceof Error ? err.message : "Unknown error";
            setExportError(message);
            setExportStatus("error");
        } finally {
            setExporting(false);
        }
    }, [state, t]);

    if (state.stage === "loading" || state.stage === "unauthenticated") {
        return (
            <div className="flex flex-1 items-center justify-center min-h-screen">
                <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
            </div>
        );
    }

    return (
        <div id="main-content" className="min-h-screen">
            <div className="psychedelic-bg text-white py-12">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                    <h1 className="text-3xl font-bold">{t("diary.title")}</h1>
                </div>
            </div>

            {/* Master Key Warning Banner */}
            {missingMasterKey && (
                <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8 -mb-4">
                    <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/30 rounded-2xl p-4 flex items-start gap-3">
                        <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                        <div className="flex-1">
                            <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{t("diary.banner.no_master_key")}</p>
                            <button
                                onClick={() => router.push("/auth/master-key")}
                                className="text-sm text-amber-700 dark:text-amber-400 underline hover:no-underline mt-1"
                            >
                                {t("diary.banner.set_master_key")}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
                {/* Toolbar */}
                <div className="flex flex-col gap-4 mb-8">
                    {/* Search row */}
                    <div className="relative flex-1">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-zinc-400" />
                        <input
                            type="text"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder={t("diary.search")}
                            className="w-full pl-10 pr-4 py-3 bg-white dark:bg-zinc-900 border border-purple-200 dark:border-purple-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-400 text-zinc-900 dark:text-zinc-100"
                            aria-label={t("diary.search")}
                        />
                    </div>
                    {/* Actions row: filter + sort + actions */}
                    <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                        {/* Filter group */}
                        <div className="flex items-center justify-between gap-1 sm:justify-start">
                            <Button
                                variant={filter === "all" ? "primary" : "ghost"}
                                size="sm"
                                onClick={() => setFilter("all")}
                                leftIcon={<BookOpen className="h-4 w-4" />}
                            >
                                {t("diary.filter.all")}
                            </Button>
                            <Button
                                variant={filter === "starred" ? "primary" : "ghost"}
                                size="sm"
                                onClick={() => setFilter(filter === "starred" ? "all" : "starred")}
                                leftIcon={<Star className={`h-4 w-4 ${filter === "starred" ? "fill-current" : ""}`} />}
                            >
                                {t("diary.filter.starred")}
                            </Button>
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => setSort(sort === "date_desc" ? "date_asc" : "date_desc")}
                                leftIcon={<ArrowUpDown className="h-4 w-4" />}
                            >
                                {sort === "date_desc" ? t("diary.filter.date_desc") : t("diary.filter.date_asc")}
                            </Button>
                        </div>
                        {/* Separator on larger screens */}
                        <div className="hidden sm:block w-px h-6 bg-zinc-200 dark:bg-zinc-700 mx-1" />
                        {/* Action buttons group */}
                        <div className="flex items-center gap-2 sm:flex-1 sm:justify-end">
                            <Button
                                variant="primary"
                                size="sm"
                                onClick={() => router.push("/diary/new")}
                                leftIcon={<Plus className="h-4 w-4" />}
                            >
                                {t("diary.new")}
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => setImportOpen(true)}
                                leftIcon={<Upload className="h-4 w-4" />}
                            >
                                {t("diary.import.title")}
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={handleExportAll}
                                disabled={exporting || entries.length === 0}
                                leftIcon={exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                            >
                                {t("diary.export_all")}
                            </Button>
                        </div>
                    </div>
                </div>

                {/* Export Progress Modal */}
                {exportStatus !== "idle" && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
                        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-8 max-w-md w-full mx-4 shadow-2xl psychedelic-border">
                            {exportStatus === "progress" && (
                                <div className="text-center">
                                    <Loader2 className="h-12 w-12 animate-spin text-purple-500 mx-auto mb-4" />
                                    <h3 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100 mb-2">
                                        {t("diary.export_progress", {
                                            current: exportProgress?.current ?? 0,
                                            total: exportProgress?.total ?? 0,
                                        })}
                                    </h3>
                                    {exportProgress && (
                                        <>
                                            <div className="w-full bg-zinc-200 dark:bg-zinc-700 rounded-full h-2 mb-3">
                                                <div
                                                    className="bg-purple-500 h-2 rounded-full transition-all duration-300"
                                                    style={{
                                                        width: `${Math.round((exportProgress.current / exportProgress.total) * 100)}%`,
                                                    }}
                                                />
                                            </div>
                                            <p className="text-sm text-zinc-500 dark:text-zinc-400">
                                                {exportProgress.message}
                                            </p>
                                        </>
                                    )}
                                </div>
                            )}
                            {exportStatus === "success" && (
                                <div className="text-center">
                                    <div className="h-12 w-12 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center mx-auto mb-4">
                                        <Download className="h-6 w-6 text-green-600 dark:text-green-400" />
                                    </div>
                                    <h3 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100 mb-2">
                                        {t("diary.export_success", { count: entries.length })}
                                    </h3>
                                    <button
                                        onClick={() => setExportStatus("idle")}
                                        className="mt-4 text-sm text-purple-600 dark:text-purple-400 underline hover:no-underline"
                                    >
                                        {t("common.close")}
                                    </button>
                                </div>
                            )}
                            {exportStatus === "error" && (
                                <div className="text-center">
                                    <AlertTriangle className="h-12 w-12 text-red-500 mx-auto mb-4" />
                                    <h3 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100 mb-2">
                                        {t("diary.export_error", { error: exportError || "" })}
                                    </h3>
                                    <button
                                        onClick={() => setExportStatus("idle")}
                                        className="mt-4 text-sm text-purple-600 dark:text-purple-400 underline hover:no-underline"
                                    >
                                        {t("common.close")}
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* Content */}
                {loading ? (
                    <div className="flex justify-center py-16" role="status">
                        <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" aria-hidden="true" />
                    </div>
                ) : error ? (
                    <div className="text-center py-16">
                        <p className="text-red-500 mb-4">{error}</p>
                        <Button variant="outline" onClick={() => window.location.reload()}>
                            {t("error.retry")}
                        </Button>
                    </div>
                ) : filtered.length === 0 && !loadingMore ? (
                    <div className="text-center py-16">
                        <BookOpen className="h-16 w-16 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
                        <p className="text-zinc-500 dark:text-zinc-400 text-lg mb-4">{t("diary.empty")}</p>
                        <Button variant="primary" onClick={() => router.push("/diary/new")} leftIcon={<Plus className="h-4 w-4" />}>
                            {t("diary.new")}
                        </Button>
                    </div>
                ) : (
                    <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                            {filtered.map((entry) => (
                                <button
                                    key={entry.entry_id}
                                    onClick={() => router.push(`/diary/${entry.entry_id}`)}
                                    className="group bg-white dark:bg-zinc-900 rounded-2xl p-6 psychedelic-border psychedelic-glow hover:scale-[1.02] active:scale-[0.98] transition-all duration-200 text-left w-full"
                                    aria-label={entry.title}
                                >
                                    <div className="flex items-start justify-between mb-3">
                                        <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-2 group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
                                            {entry.title || "Untitled"}
                                        </h3>
                                        {entry.starred && <Star className="h-4 w-4 text-yellow-500 fill-current flex-shrink-0" />}
                                    </div>
                                    <p className="text-sm text-zinc-500 dark:text-zinc-400">
                                        {formatDate(entry.occurred_on || entry.created_at)}
                                    </p>
                                    <p className="text-xs text-zinc-400 dark:text-zinc-500 mt-1">
                                        {entry.word_count ?? 0} words
                                    </p>
                                </button>
                            ))}
                        </div>

                        {/* Sentinel for infinite scroll */}
                        <div ref={sentinelRef} className="h-10" />

                        {/* Loading more indicator */}
                        {loadingMore && (
                            <div className="flex justify-center py-8">
                                <div className="h-8 w-8 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                            </div>
                        )}

                        {/* End of list */}
                        {!hasMore && entries.length > 0 && !loadingMore && (
                            <p className="text-center text-sm text-zinc-400 dark:text-zinc-500 py-8">
                                All entries loaded
                            </p>
                        )}
                    </>
                )}
            </div>

            <BulkImportModal
                open={importOpen}
                onClose={() => { setImportOpen(false); loadEntries(null); }}
                masterKey={state.stage === "authenticated" ? state.masterKey : null}
            />
        </div>
    );
}

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, Star, ArrowUpDown, BookOpen, AlertTriangle, Download, Upload, Loader2, Tag as TagIcon } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { api, ApiEntrySummary, TagCount } from "@/lib/api";
import { formatDate } from "@/lib/formatDate";
import { exportAllEntriesAsZip, downloadBlob } from "@/lib/exportArchive";
import type { ExportProgress } from "@/lib/exportArchive";
import { BulkImportModal } from "@/components/diary/BulkImportModal";
import { searchDiary, syncSearchIndex } from "@/lib/searchIndex";
import type { SearchHit } from "@/lib/searchText";

const PAGE_SIZE = 30;

type FilterMode = "all" | "starred";
type SortMode = "date_desc" | "date_asc";
type IndexStatus = "idle" | "building" | "ready" | "error" | "locked";

interface DisplayItem {
    entry_id: string;
    title: string;
    starred: boolean;
    occurred_on: string;
    word_count?: number;
    tags?: string[];
    snippet?: string;
}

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

    // Tags + local full-text search
    const [tagFilter, setTagFilter] = useState<string | null>(null);
    const [availableTags, setAvailableTags] = useState<TagCount[]>([]);
    const [indexStatus, setIndexStatus] = useState<IndexStatus>("idle");
    const [indexProgress, setIndexProgress] = useState({ current: 0, total: 0 });
    const [searchResults, setSearchResults] = useState<SearchHit[] | null>(null);
    const [searching, setSearching] = useState(false);
    const indexReadyRef = useRef(false);
    const masterKey = state.stage === "authenticated" ? state.masterKey : null;
    const userId = state.stage === "authenticated" ? state.userId : null;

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
            // Pass starred/tag filters to API so cursor pagination works correctly
            if (filter === "starred") {
                params.starred = true;
            }
            if (tagFilter) {
                params.tag = tagFilter;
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
            setError(err instanceof Error ? err.message : t("errors.failed_load_entries"));
        } finally {
            setLoading(false);
            setLoadingMore(false);
        }
    }, [apiSort, filter, tagFilter, t]);

    // Initial load + reset when filter/sort/tag changes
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
    }, [filter, sort, tagFilter, state.stage, loadEntries]);

    const loadTags = useCallback(async () => {
        try {
            const res = await api.getTags();
            setAvailableTags(res.tags ?? []);
        } catch {
            // Tag suggestions are non-critical.
        }
    }, []);

    useEffect(() => {
        if (state.stage !== "authenticated") return;
        void (async () => {
            await loadTags();
        })();
    }, [state.stage, loadTags]);

    // Deep link: /diary?tag=Travel (used by tag chips on the detail page).
    useEffect(() => {
        void (async () => {
            const fromUrl = new URLSearchParams(window.location.search).get("tag");
            if (fromUrl) setTagFilter(fromUrl);
        })();
    }, []);

    // Build/refresh the local full-text index once the master key is unlocked.
    useEffect(() => {
        if (state.stage !== "authenticated") return;

        let cancelled = false;
        void (async () => {
            if (!masterKey || !userId) {
                setIndexStatus("locked");
                return;
            }

            setIndexStatus("building");
            try {
                await syncSearchIndex({
                    masterKey,
                    userId,
                    onProgress: (progress) => {
                        if (!cancelled) setIndexProgress(progress);
                    },
                });
                if (cancelled) return;
                indexReadyRef.current = true;
                setIndexStatus("ready");
            } catch (err) {
                console.warn("Failed to build the local search index:", err);
                if (!cancelled) setIndexStatus("error");
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [state.stage, masterKey, userId]);

    // Debounced full-text search against the local index.
    useEffect(() => {
        const query = search.trim();
        if (!query || !indexReadyRef.current || indexStatus !== "ready") {
            return;
        }

        let cancelled = false;
        const timer = setTimeout(() => {
            setSearching(true);
            searchDiary(query)
                .then((hits) => {
                    if (cancelled) return;
                    setSearchResults(hits);
                    setSearching(false);
                })
                .catch(() => {
                    if (cancelled) return;
                    setSearchResults([]);
                    setSearching(false);
                });
        }, 200);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [search, indexStatus]);

    // IntersectionObserver for infinite scroll (disabled while searching)
    useEffect(() => {
        if (search.trim()) return;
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
    }, [loading, loadingMore, hasMore, cursor, loadEntries, search]);

    const isSearchActive = search.trim().length > 0;

    // Entries loaded so far, filtered by the server-backed tag/starred filters.
    const visibleEntries = useMemo(() => {
        return entries.filter((entry) => {
            if (filter === "starred" && !entry.starred) return false;
            if (
                tagFilter &&
                !(entry.tags ?? []).some(
                    (tag) => tag.toLowerCase() === tagFilter.toLowerCase(),
                )
            ) {
                return false;
            }
            return true;
        });
    }, [entries, filter, tagFilter]);

    // Before the index is ready, fall back to title matches on loaded entries.
    const titleFallback = useMemo(() => {
        const query = search.trim().toLowerCase();
        if (!query) return [];
        return entries.filter((entry) =>
            entry.title.toLowerCase().includes(query),
        );
    }, [entries, search]);

    const displayItems = useMemo<DisplayItem[]>(() => {
        const matchesFilters = (item: DisplayItem) => {
            if (filter === "starred" && !item.starred) return false;
            if (
                tagFilter &&
                !(item.tags ?? []).some(
                    (tag) => tag.toLowerCase() === tagFilter.toLowerCase(),
                )
            ) {
                return false;
            }
            return true;
        };

        if (!isSearchActive) {
            return visibleEntries.map((entry) => ({
                entry_id: entry.entry_id,
                title: entry.title,
                starred: entry.starred,
                occurred_on: entry.occurred_on,
                word_count: entry.word_count,
                tags: entry.tags,
            }));
        }

        const source: DisplayItem[] =
            indexStatus === "ready" && searchResults !== null
                ? searchResults.map((hit) => ({
                      entry_id: hit.entryId,
                      title: hit.title,
                      starred: hit.starred ?? false,
                      occurred_on: hit.occurredOn,
                      word_count: hit.wordCount,
                      tags: hit.tags,
                      snippet: hit.snippet,
                  }))
                : titleFallback.map((entry) => ({
                      entry_id: entry.entry_id,
                      title: entry.title,
                      starred: entry.starred,
                      occurred_on: entry.occurred_on,
                      word_count: entry.word_count,
                      tags: entry.tags,
                  }));

        return source.filter(matchesFilters);
    }, [
        isSearchActive,
        indexStatus,
        searchResults,
        titleFallback,
        visibleEntries,
        filter,
        tagFilter,
    ]);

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
                userId,
            );
            const now = new Date();
            const dateStr = now.toISOString().slice(0, 10);
            downloadBlob(blob, `tripper-diary-export-${dateStr}.zip`);
            setExportStatus("success");
        } catch (err) {
            const message = err instanceof Error ? err.message : t("errors.unknown");
            setExportError(message);
            setExportStatus("error");
        } finally {
            setExporting(false);
        }
    }, [state, t, userId]);

    if (state.stage === "loading" || state.stage === "unauthenticated") {
        return (
            <div data-testid="diary-loading" className="flex flex-1 items-center justify-center min-h-screen">
                <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
            </div>
        );
    }

    return (
        <div id="main-content" data-testid="diary-page" className="min-h-screen">
            <div className="psychedelic-bg text-white py-12">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                    <h1 className="text-3xl font-bold">{t("diary.title")}</h1>
                </div>
            </div>

            {/* Master Key Warning Banner */}
            {missingMasterKey && (
                <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 lg:px-8 -mb-4">
                    <div data-testid="diary-missing-master-key-banner" className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/30 rounded-2xl p-4 flex items-start gap-3">
                        <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                        <div className="flex-1">
                            <p className="text-sm font-medium text-amber-800 dark:text-amber-300">{t("diary.banner.no_master_key")}</p>
                            <button
                                onClick={() => router.push("/auth/master-key")}
                                data-testid="diary-set-master-key-button"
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
                            data-testid="diary-search-input"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            placeholder={t("diary.search")}
                            className="w-full pl-10 pr-4 py-3 bg-white dark:bg-zinc-900 border border-purple-200 dark:border-purple-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-400 text-zinc-900 dark:text-zinc-100"
                            aria-label={t("diary.search")}
                        />
                    </div>
                    {(isSearchActive || indexStatus === "building") && (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400" role="status">
                            {indexStatus === "locked"
                                ? t("diary.search.content_locked")
                                : indexStatus === "building"
                                    ? t("diary.search.indexing", {
                                          current: indexProgress.current,
                                          total: indexProgress.total,
                                      })
                                    : indexStatus === "error"
                                        ? t("diary.search.index_error")
                                        : searching
                                            ? t("diary.search.searching")
                                            : t("diary.search.results", { count: displayItems.length })}
                        </p>
                    )}
                    {/* Actions row: filter + sort + actions */}
                    <div className="flex flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                        {/* Filter group */}
                        <div className="flex items-center justify-between gap-1 sm:justify-start">
                            <Button
                                variant={filter === "all" ? "primary" : "ghost"}
                                size="sm"
                                data-testid="diary-filter-all-button"
                                onClick={() => setFilter("all")}
                                leftIcon={<BookOpen className="h-4 w-4" />}
                            >
                                {t("diary.filter.all")}
                            </Button>
                            <Button
                                variant={filter === "starred" ? "primary" : "ghost"}
                                size="sm"
                                data-testid="diary-filter-starred-button"
                                onClick={() => setFilter(filter === "starred" ? "all" : "starred")}
                                leftIcon={<Star className={`h-4 w-4 ${filter === "starred" ? "fill-current" : ""}`} />}
                            >
                                {t("diary.filter.starred")}
                            </Button>
                            <Button
                                variant="ghost"
                                size="sm"
                                data-testid="diary-sort-button"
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
                                data-testid="diary-new-button"
                                onClick={() => router.push("/diary/new")}
                                leftIcon={<Plus className="h-4 w-4" />}
                            >
                                {t("diary.new")}
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                data-testid="diary-import-button"
                                onClick={() => setImportOpen(true)}
                                leftIcon={<Upload className="h-4 w-4" />}
                            >
                                {t("diary.import.title")}
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                data-testid="diary-export-all-button"
                                onClick={handleExportAll}
                                disabled={exporting || entries.length === 0}
                                leftIcon={exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                            >
                                {t("diary.export_all")}
                            </Button>
                        </div>
                    </div>
                    {/* Tag filter chips */}
                    {availableTags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-zinc-400 dark:text-zinc-500">
                                <TagIcon className="h-3.5 w-3.5" aria-hidden="true" />
                                {t("diary.tags.label")}
                            </span>
                            <button
                                type="button"
                                data-testid="diary-tag-filter-all-button"
                                onClick={() => setTagFilter(null)}
                                className={`rounded-full px-3 py-1 text-sm transition-colors ${
                                    tagFilter === null
                                        ? "bg-purple-600 text-white"
                                        : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                                }`}
                            >
                                {t("diary.tags.filter_all")}
                            </button>
                            {availableTags.map((tag) => {
                                const active = tagFilter?.toLowerCase() === tag.name.toLowerCase();
                                return (
                                    <button
                                        key={tag.name}
                                        type="button"
                                        data-testid={`diary-tag-filter-${tag.name}`}
                                        onClick={() => setTagFilter(active ? null : tag.name)}
                                        className={`rounded-full px-3 py-1 text-sm transition-colors ${
                                            active
                                                ? "bg-purple-600 text-white"
                                                : "bg-purple-100 text-purple-700 hover:bg-purple-200 dark:bg-purple-900/40 dark:text-purple-300 dark:hover:bg-purple-800"
                                        }`}
                                    >
                                        #{tag.name}
                                        <span className="ml-1.5 text-xs opacity-70">{tag.count}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* Export Progress Modal */}
                {exportStatus !== "idle" && (
                    <div data-testid="diary-export-modal" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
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
                                        data-testid="diary-export-close-button"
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
                                        data-testid="diary-export-error-close-button"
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
                    <div data-testid="diary-list-loading" className="flex justify-center py-16" role="status">
                        <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" aria-hidden="true" />
                    </div>
                ) : error ? (
                    <div data-testid="diary-list-error" className="text-center py-16">
                        <p className="text-red-500 mb-4">{error}</p>
                        <Button variant="outline" data-testid="diary-list-retry-button" onClick={() => window.location.reload()}>
                            {t("error.retry")}
                        </Button>
                    </div>
                ) : displayItems.length === 0 &&
                  !loadingMore &&
                  !(isSearchActive && (searching || indexStatus === "building")) ? (
                    <div data-testid="diary-empty-state" className="text-center py-16">
                        <BookOpen className="h-16 w-16 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
                        <p className="text-zinc-500 dark:text-zinc-400 text-lg mb-4">
                            {isSearchActive ? t("diary.search.no_results") : t("diary.empty")}
                        </p>
                        {!isSearchActive && (
                            <Button variant="primary" onClick={() => router.push("/diary/new")} leftIcon={<Plus className="h-4 w-4" />}>
                                {t("diary.new")}
                            </Button>
                        )}
                    </div>
                ) : (
                    <>
                        <div data-testid="diary-entry-list" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                            {displayItems.map((entry) => (
                                <button
                                    key={entry.entry_id}
                                    data-testid={`diary-entry-card-${entry.entry_id}`}
                                    onClick={() => router.push(`/diary/${entry.entry_id}`)}
                                    className="group bg-white dark:bg-zinc-900 rounded-2xl p-6 psychedelic-border psychedelic-glow hover:scale-[1.02] active:scale-[0.98] transition-all duration-200 text-left w-full"
                                    aria-label={entry.title}
                                >
                                    <div className="flex items-start justify-between mb-3">
                                        <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-2 group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
                                            {entry.title || t("common.untitled")}
                                        </h3>
                                        {entry.starred && <Star className="h-4 w-4 text-yellow-500 fill-current flex-shrink-0" />}
                                    </div>
                                    {entry.tags && entry.tags.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5 mb-2">
                                            {entry.tags.map((tag) => (
                                                <span key={tag} className="rounded-full bg-purple-100 dark:bg-purple-900/40 px-2 py-0.5 text-xs text-purple-700 dark:text-purple-300">
                                                    #{tag}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    {entry.snippet && (
                                        <p className="text-sm text-zinc-600 dark:text-zinc-400 line-clamp-3 mb-2">
                                            {entry.snippet}
                                        </p>
                                    )}
                                    <p className="text-sm text-zinc-500 dark:text-zinc-400">
                                        {formatDate(entry.occurred_on)}
                                    </p>
                                    <p className="text-xs text-zinc-400 dark:text-zinc-500 mt-1">
                                        {t("diary.words_count", { count: entry.word_count ?? 0 })}
                                    </p>
                                </button>
                            ))}
                        </div>

                        {/* Sentinel for infinite scroll (not used while searching) */}
                        {!isSearchActive && <div ref={sentinelRef} className="h-10" />}

                        {/* Loading more indicator */}
                        {loadingMore && (
                            <div className="flex justify-center py-8">
                                <div className="h-8 w-8 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                            </div>
                        )}

                        {/* End of list */}
                        {!isSearchActive && !hasMore && entries.length > 0 && !loadingMore && (
                            <p className="text-center text-sm text-zinc-400 dark:text-zinc-500 py-8">
                                {t("diary.all_loaded")}
                            </p>
                        )}
                    </>
                )}
            </div>

            <BulkImportModal
                open={importOpen}
                onClose={() => { setImportOpen(false); loadEntries(null); void loadTags(); }}
                masterKey={masterKey}
                userId={userId}
            />
        </div>
    );
}

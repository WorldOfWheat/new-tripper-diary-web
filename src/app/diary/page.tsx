"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Search, Star, ArrowUpDown, BookOpen, Filter, AlertTriangle } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { api, ApiEntrySummary } from "@/lib/api";

type FilterMode = "all" | "starred";
type SortMode = "date_desc" | "date_asc";

export default function DiaryListPage() {
    const { t } = useTranslation();
    const router = useRouter();
    const { state } = useAuth();
    const missingMasterKey = state.stage === "authenticated" && state.masterKey === null;
    const [entries, setEntries] = useState<ApiEntrySummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<FilterMode>("all");
    const [sort, setSort] = useState<SortMode>("date_desc");
    const [search, setSearch] = useState("");

    useEffect(() => {
        if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
        } else if (state.stage === "authenticated" && state.masterKey === null) {
            router.replace("/auth/master-key");
        }
    }, [state.stage, state, router]);

    useEffect(() => {
        if (state.stage !== "authenticated") return;
        const load = async () => {
            setLoading(true);
            setError(null);
            try {
                const res = await api.getEntries();
                setEntries(res.entries || []);
            } catch (err) {
                setError(err instanceof Error ? err.message : "Failed to load entries");
            } finally {
                setLoading(false);
            }
        };
        load();
    }, [state.stage]);

    const filtered = useMemo(() => {
        let result = [...entries];
        if (filter === "starred") {
            result = result.filter((e) => e.starred);
        }
        if (search.trim()) {
            const q = search.toLowerCase();
            result = result.filter((e) => e.title.toLowerCase().includes(q));
        }
        result.sort((a, b) => {
            const da = new Date(a.occurred_on || a.created_at).getTime();
            const db = new Date(b.occurred_on || b.created_at).getTime();
            return sort === "date_desc" ? db - da : da - db;
        });
        return result;
    }, [entries, filter, search, sort]);

    if (state.stage === "loading" || state.stage === "unauthenticated") {
        return (
            <div className="flex flex-1 items-center justify-center min-h-screen">
                <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
            </div>
        );
    }

    return (
        <div className="min-h-screen">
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
                <div className="flex flex-col sm:flex-row gap-4 mb-8">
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
                    <div className="flex gap-2">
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
                        <Button
                            variant="primary"
                            size="sm"
                            onClick={() => router.push("/diary/new")}
                            leftIcon={<Plus className="h-4 w-4" />}
                        >
                            {t("diary.new")}
                        </Button>
                    </div>
                </div>

                {/* Content */}
                {loading ? (
                    <div className="flex justify-center py-16">
                        <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                    </div>
                ) : error ? (
                    <div className="text-center py-16">
                        <p className="text-red-500 mb-4">{error}</p>
                        <Button variant="outline" onClick={() => window.location.reload()}>
                            {t("error.retry")}
                        </Button>
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="text-center py-16">
                        <BookOpen className="h-16 w-16 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
                        <p className="text-zinc-500 dark:text-zinc-400 text-lg mb-4">{t("diary.empty")}</p>
                        <Button variant="primary" onClick={() => router.push("/diary/new")} leftIcon={<Plus className="h-4 w-4" />}>
                            {t("diary.new")}
                        </Button>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                        {filtered.map((entry) => (
                            <button
                                key={entry.entry_id}
                                onClick={() => router.push(`/diary/${entry.entry_id}`)}
                                className="group bg-white dark:bg-zinc-900 rounded-2xl p-6 psychedelic-border hover:scale-[1.02] transition-all duration-200 text-left w-full"
                                aria-label={entry.title}
                            >
                                <div className="flex items-start justify-between mb-3">
                                    <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-2 group-hover:text-purple-600 dark:group-hover:text-purple-400 transition-colors">
                                        {entry.title || "Untitled"}
                                    </h3>
                                    {entry.starred && <Star className="h-4 w-4 text-yellow-500 fill-current flex-shrink-0" />}
                                </div>
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                                    {new Date(entry.occurred_on || entry.created_at).toLocaleDateString()}
                                </p>
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
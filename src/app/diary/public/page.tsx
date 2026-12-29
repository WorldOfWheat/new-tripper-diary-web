"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Globe, ArrowLeft } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { api, ApiEntrySummary } from "@/lib/api";
import { formatDate } from "@/lib/formatDate";

export default function PublicWallPage() {
    const { t } = useTranslation();
    const router = useRouter();
    useAuth();
    const [entries, setEntries] = useState<ApiEntrySummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    // Public wall is accessible without authentication

    useEffect(() => {
        const load = async () => {
            setLoading(true);
            setError(null);
            try {
                const res = await api.getPublicEntries();
                setEntries(res.entries || []);
            } catch (err) {
                setError(err instanceof Error ? err.message : t("errors.failed_load"));
            } finally {
                setLoading(false);
            }
        };
        load();
    }, [t]);

    return (
        <div id="main-content" data-testid="public-wall-page" className="min-h-screen">
            <div className="psychedelic-bg text-white py-12">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                    <div className="flex items-center gap-4 mb-4">
                        <button data-testid="public-wall-back-button" onClick={() => router.push("/diary")} className="text-white/70 hover:text-white" aria-label={t("common.back")}>
                            <ArrowLeft className="h-5 w-5" />
                        </button>
                        <h1 className="text-3xl font-bold">{t("diary.public_wall.title")}</h1>
                    </div>
                    <p className="text-white/70">{t("diary.public_wall.desc")}</p>
                </div>
            </div>

            <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
                {loading ? (
                    <div data-testid="public-wall-loading" className="flex justify-center py-16">
                        <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                    </div>
                ) : error ? (
                    <div data-testid="public-wall-error" className="text-center py-16">
                        <p className="text-red-500 mb-4">{error}</p>
                        <Button variant="outline" data-testid="public-wall-retry-button" onClick={() => window.location.reload()}>{t("error.retry")}</Button>
                    </div>
                ) : entries.length === 0 ? (
                    <div data-testid="public-wall-empty-state" className="text-center py-16">
                        <Globe className="h-16 w-16 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
                        <p className="text-zinc-500 dark:text-zinc-400 text-lg">{t("diary.public_wall.empty")}</p>
                    </div>
                ) : (
                    <div data-testid="public-wall-entry-list" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                        {entries.map((entry) => (
                            <button
                                key={entry.entry_id}
                                data-testid={`public-wall-entry-${entry.entry_id}`}
                                onClick={() => router.push(`/diary/${entry.entry_id}`)}
                                className="group bg-white dark:bg-zinc-900 rounded-2xl p-6 psychedelic-border psychedelic-glow hover:scale-[1.02] transition-all duration-200 text-left w-full"
                            >
                                <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 line-clamp-2 mb-2">
                                    {entry.title || t("common.untitled")}
                                </h3>
                                {entry.tags && entry.tags.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5 mb-2">
                                        {entry.tags.map((tag) => (
                                            <span key={tag} className="rounded-full bg-purple-100 dark:bg-purple-900/40 px-2 py-0.5 text-xs text-purple-700 dark:text-purple-300">
                                                #{tag}
                                            </span>
                                        ))}
                                    </div>
                                )}
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">
                                    {formatDate(entry.occurred_on || entry.created_at)}
                                </p>
                                <p className="text-xs text-zinc-400 dark:text-zinc-500 mt-1">
                                    {t("diary.words_count", { count: entry.word_count ?? 0 })}
                                </p>
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
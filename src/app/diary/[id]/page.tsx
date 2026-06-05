"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Edit3, Star, Trash2, Image as ImageIcon, Calendar, Loader2 } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";
import { api, ApiEntryDetail } from "@/lib/api";

export default function DiaryViewPage() {
    const { t } = useTranslation();
    const router = useRouter();
    const params = useParams();
    const { state } = useAuth();
    const id = params.id as string;

    const [entry, setEntry] = useState<ApiEntryDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [imageUrls, setImageUrls] = useState<string[]>([]);

    useEffect(() => {
        if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
        }
    }, [state.stage, router]);

    useEffect(() => {
        if (state.stage !== "authenticated" || !id) return;
        const load = async () => {
            setLoading(true);
            setError(null);
            try {
                const data = await api.getEntry(id);
                setEntry(data);

                // Load images if any
                if (data.payload_objects?.image_object_ids?.length) {
                    try {
                        const downloadRes = await api.presignDownload(data.payload_objects.image_object_ids);
                        setImageUrls(downloadRes.downloads.map((d) => d.download_url));
                    } catch {
                        // Images may not be available
                    }
                }
            } catch (err) {
                setError(err instanceof Error ? err.message : "Failed to load entry");
            } finally {
                setLoading(false);
            }
        };
        load();
    }, [state.stage, id]);

    const handleDelete = useCallback(async () => {
        if (!id) return;
        setDeleting(true);
        try {
            await api.deleteEntry(id);
            router.push("/diary");
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to delete");
        } finally {
            setDeleting(false);
            setDeleteOpen(false);
        }
    }, [id, router]);

    if (state.stage === "loading" || state.stage === "unauthenticated") {
        return (
            <div className="flex flex-1 items-center justify-center min-h-screen">
                <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
            </div>
        );
    }

    return (
        <div className="min-h-screen">
            <div className="psychedelic-bg text-white py-8">
                <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
                    <button
                        onClick={() => router.back()}
                        className="flex items-center gap-2 text-white/70 hover:text-white transition-colors mb-4"
                    >
                        <ArrowLeft className="h-4 w-4" />
                        {t("diary.view.back")}
                    </button>
                </div>
            </div>

            <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
                {loading ? (
                    <div className="flex justify-center py-16">
                        <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                    </div>
                ) : error ? (
                    <div className="text-center py-16">
                        <p className="text-red-500 mb-4">{error}</p>
                        <Button variant="outline" onClick={() => router.push("/diary")}>
                            {t("diary.view.back")}
                        </Button>
                    </div>
                ) : entry ? (
                    <>
                        {/* Actions bar */}
                        <div className="flex items-center justify-between mb-8">
                            <div className="flex items-center gap-3">
                                {entry.starred && <Star className="h-5 w-5 text-yellow-500 fill-current" />}
                                <div className="flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400">
                                    <Calendar className="h-4 w-4" />
                                    {new Date(entry.occurred_on || entry.created_at).toLocaleDateString()}
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => router.push(`/diary/new?edit=${id}`)}
                                    leftIcon={<Edit3 className="h-4 w-4" />}
                                >
                                    {t("diary.view.edit")}
                                </Button>
                                <Button
                                    variant="danger"
                                    size="sm"
                                    onClick={() => setDeleteOpen(true)}
                                    leftIcon={<Trash2 className="h-4 w-4" />}
                                >
                                    {t("diary.view.delete")}
                                </Button>
                            </div>
                        </div>

                        {/* Title */}
                        <h1 className="text-3xl font-bold text-zinc-900 dark:text-zinc-100 mb-6">
                            {entry.title || "Untitled"}
                        </h1>

                        {/* Content placeholder - real decryption would happen here */}
                        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border mb-8">
                            <p className="text-zinc-600 dark:text-zinc-400 italic">
                                (Content would be decrypted here with the entry key)
                            </p>
                        </div>

                        {/* Images */}
                        {imageUrls.length > 0 && (
                            <div>
                                <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100 mb-4 flex items-center gap-2">
                                    <ImageIcon className="h-5 w-5 text-purple-500" />
                                    {t("diary.view.images")}
                                </h2>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    {imageUrls.map((url, i) => (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img
                                            key={i}
                                            src={url}
                                            alt={`Entry image ${i + 1}`}
                                            className="rounded-xl w-full h-64 object-cover"
                                        />
                                    ))}
                                </div>
                            </div>
                        )}
                    </>
                ) : (
                    <div className="text-center py-16">
                        <p className="text-zinc-500 dark:text-zinc-400">{t("not_found.desc")}</p>
                    </div>
                )}
            </div>

            <ConfirmModal
                open={deleteOpen}
                onClose={() => setDeleteOpen(false)}
                onConfirm={handleDelete}
                title={t("diary.view.delete")}
                message={t("diary.view.delete_confirm")}
                confirmLabel={t("diary.delete")}
                loading={deleting}
            />
        </div>
    );
}
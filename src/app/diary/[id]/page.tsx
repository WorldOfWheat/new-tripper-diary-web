"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Edit3, Star, Trash2, Image as ImageIcon, Calendar, Loader2, AlertTriangle, X } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";
import { api, ApiEntryDetail } from "@/lib/api";
import type { CipherEnvelope } from "@/lib/crypto/types";
import { unwrapEntryKey, decryptEntryPayload } from "@/lib/crypto/entries";

export default function DiaryViewPage() {
    const { t } = useTranslation();
    const router = useRouter();
    const params = useParams();
    const { state } = useAuth();
    const missingMasterKey = state.stage === "authenticated" && state.masterKey === null;
    const id = params.id as string;

    const [entry, setEntry] = useState<ApiEntryDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [imageUrls, setImageUrls] = useState<string[]>([]);
    const [decryptedContent, setDecryptedContent] = useState<string | null>(null);
    const [decrypting, setDecrypting] = useState(false);
    const [previewImage, setPreviewImage] = useState<string | null>(null);

    useEffect(() => {
        if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
        } else if (state.stage === "authenticated" && state.masterKey === null) {
            router.replace("/auth/master-key");
        }
    }, [state.stage, state, router]);

    useEffect(() => {
        if (state.stage !== "authenticated" || !id) return;
        const load = async () => {
            setLoading(true);
            setError(null);
            try {
                const data = await api.getEntry(id);
                setEntry(data);

                const FALLBACK_KEY_STORAGE = "tripper_fallback_master_key";

                /** Loads the fallback master key from localStorage if it exists */
                function loadFallbackKey(): Uint8Array | null {
                    if (typeof window === "undefined") return null;
                    const stored = localStorage.getItem(FALLBACK_KEY_STORAGE);
                    if (!stored) return null;
                    try {
                        const bytes = new Uint8Array(32);
                        for (let i = 0; i < 32; i++) {
                            bytes[i] = parseInt(stored.slice(i * 2, i * 2 + 2), 16);
                        }
                        return bytes;
                    } catch {
                        return null;
                    }
                }

                // Try to decrypt content if master key is available
                if (state.masterKey) {
                    setDecrypting(true);
                    try {
                        // Try real master key first, then fallback
                        let entryKey: Uint8Array | null = null;
                        try {
                            entryKey = await unwrapEntryKey(state.masterKey, data.entry_key_wrapped_by_master);
                        } catch {
                            // Real master key failed, try fallback
                            const fallbackKey = loadFallbackKey();
                            if (fallbackKey) {
                                try {
                                    entryKey = await unwrapEntryKey(fallbackKey, data.entry_key_wrapped_by_master);
                                } catch {
                                    // Both failed
                                }
                            }
                        }

                        if (!entryKey) {
                            throw new Error("Failed to unwrap entry key with any available key");
                        }

                        // 2. Decrypt the payload manifest to get object IDs
                        const manifestDecrypted = await decryptEntryPayload(entryKey, data.payload_manifest_cipher);
                        const manifest = JSON.parse(new TextDecoder().decode(manifestDecrypted));
                        const textObjectId: string = manifest.text_object_id;

                        // 3. Download and decrypt the text content
                        const downloadRes = await api.presignDownload([textObjectId]);
                        if (downloadRes.downloads.length > 0) {
                            const textResp = await fetch(downloadRes.downloads[0].download_url);
                            if (textResp.ok) {
                                const textCipherEnvelope: CipherEnvelope = await textResp.json();
                                const textDecrypted = await decryptEntryPayload(entryKey, textCipherEnvelope);
                                setDecryptedContent(new TextDecoder().decode(textDecrypted));
                            }
                        }

                        // 4. Load image URLs
                        if (data.payload_objects?.image_object_ids?.length) {
                            try {
                                const imageDownloadRes = await api.presignDownload(data.payload_objects.image_object_ids);
                                // Decrypt each image and create object URLs
                                const urls: string[] = [];
                                for (const download of imageDownloadRes.downloads) {
                                    const imgResp = await fetch(download.download_url);
                                    if (imgResp.ok) {
                                        const imgCipherEnvelope: CipherEnvelope = await imgResp.json();
                                        const imgDecrypted = await decryptEntryPayload(entryKey, imgCipherEnvelope);
                                        const blob = new Blob([imgDecrypted as unknown as ArrayBuffer], { type: "image/png" });
                                        urls.push(URL.createObjectURL(blob));
                                    }
                                }
                                setImageUrls(urls);
                            } catch {
                                // Images may not be available
                            }
                        }
                    } catch (decryptErr) {
                        console.error("Decryption error:", decryptErr);
                        setDecryptedContent("⚠ " + t("diary.view.decrypt_failed_desc"));
                    } finally {
                        setDecrypting(false);
                    }
                } else {
                    // Load images without decryption (will show as encrypted placeholders)
                    if (data.payload_objects?.image_object_ids?.length) {
                        try {
                            const downloadRes = await api.presignDownload(data.payload_objects.image_object_ids);
                            setImageUrls(downloadRes.downloads.map((d) => d.download_url));
                        } catch {
                            // Images may not be available
                        }
                    }
                }
            } catch (err) {
                setError(err instanceof Error ? err.message : "Failed to load entry");
            } finally {
                setLoading(false);
            }
        };
        load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state.stage, id, state]);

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
                {/* Master Key Warning Banner */}
                {missingMasterKey && (
                    <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 pb-4">
                        <div className="bg-amber-500/20 border border-amber-400/30 rounded-xl p-3 flex items-start gap-3">
                            <AlertTriangle className="h-5 w-5 text-amber-300 flex-shrink-0 mt-0.5" />
                            <div>
                                <p className="text-sm font-medium text-amber-200">{t("diary.view.no_master_key")}</p>
                                <button
                                    onClick={() => router.push("/auth/master-key")}
                                    className="text-sm text-amber-200 underline hover:no-underline mt-1"
                                >
                                    {t("diary.banner.set_master_key")}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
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

                        {/* Decryption error banner */}
                        {decryptedContent !== null && decryptedContent.startsWith("⚠") && (
                            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700/30 rounded-2xl p-6 mb-6 flex items-start gap-4">
                                <AlertTriangle className="h-6 w-6 text-red-500 flex-shrink-0 mt-0.5" />
                                <div>
                                    <h3 className="font-semibold text-red-700 dark:text-red-300 mb-1">{t("diary.view.decrypt_failed")}</h3>
                                    <p className="text-sm text-red-600 dark:text-red-400">
                                        {decryptedContent!.replace("⚠ ", "")}
                                    </p>
                                </div>
                            </div>
                        )}

                        {/* Decrypted content */}
                        <div className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border mb-8">
                            {decrypting ? (
                                <div className="flex items-center justify-center py-8">
                                    <div className="h-8 w-8 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                                </div>
                            ) : decryptedContent !== null && !decryptedContent.startsWith("⚠") ? (
                                <div className="max-w-none">
                                    {decryptedContent.split('\n').map((line, i) => (
                                        <p key={i} className="text-zinc-700 dark:text-zinc-300 text-xl leading-relaxed mb-3 break-words whitespace-pre-wrap">
                                            {line || '\u00A0'}
                                        </p>
                                    ))}
                                </div>
                            ) : missingMasterKey ? (
                                <p className="text-zinc-500 dark:text-zinc-400 italic text-center">
                                    {t("diary.banner.setup_prompt")}
                                </p>
                            ) : (
                                <p className="text-zinc-500 dark:text-zinc-400 italic text-center">
                                    {t("diary.view.loading_content")}
                                </p>
                            )}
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
                                            className="rounded-xl w-full h-64 object-cover cursor-pointer hover:opacity-90 transition-opacity"
                                            onClick={() => setPreviewImage(url)}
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

            {/* Image Preview Overlay */}
            {previewImage && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm"
                    onClick={() => setPreviewImage(null)}
                    onKeyDown={(e) => { if (e.key === "Escape") setPreviewImage(null); }}
                    tabIndex={0}
                    role="dialog"
                    aria-modal="true"
                >
                    <button
                        onClick={() => setPreviewImage(null)}
                        className="absolute top-4 right-4 p-2 text-white/70 hover:text-white bg-black/30 rounded-full transition-colors z-10"
                        aria-label="Close preview"
                    >
                        <X className="h-6 w-6" />
                    </button>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        src={previewImage}
                        alt="Preview"
                        className="max-w-[95vw] max-h-[95vh] object-contain rounded-2xl"
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>
            )}
        </div>
    );
}

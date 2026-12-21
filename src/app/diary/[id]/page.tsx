"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Edit3, Star, Trash2, Image as ImageIcon, Calendar, AlertTriangle, X } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";
import { api, ApiEntryDetail } from "@/lib/api";
import type { CipherEnvelope } from "@/lib/crypto/types";
import { formatDate } from "@/lib/formatDate";
import { unwrapEntryKey, decryptEntryPayload } from "@/lib/crypto/entries";
import { entryKeyAad, entryManifestAad, entryPayloadAad } from "@/lib/crypto/aad";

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
    const [isOwnEntry, setIsOwnEntry] = useState(true);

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

                /** Loads the fallback master key from IndexedDB if it exists */
                async function loadFallbackKey(): Promise<Uint8Array | null> {
                    if (typeof window === "undefined") return null;
                    const { secureStorage } = await import("@/lib/storage");
                    const stored = await secureStorage.getItem(FALLBACK_KEY_STORAGE);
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

                // Check if this entry is encrypted (has encryption data)
                const isEncrypted = data.entry_key_wrapped_by_master != null;
                const hasManifest = data.payload_manifest_cipher != null;

                // Determine if this is our own entry or a friend's entry
                const ownerId = data.owner?.user_id || data.user_id;
                if (!ownerId) {
                    throw new Error("Entry has no owner information");
                }
                const isOwnEntry = ownerId === state.userId;
                setIsOwnEntry(isOwnEntry);
                const payloadObjects = data.payload_objects;
                const entryAad = entryKeyAad(
                    ownerId,
                    payloadObjects.text_object_id,
                    payloadObjects.image_object_ids,
                );
                const manifestAad = entryManifestAad(
                    ownerId,
                    payloadObjects.text_object_id,
                    payloadObjects.image_object_ids,
                );

                if (isEncrypted && hasManifest && state.masterKey) {
                    setDecrypting(true);
                    try {
                        let entryKey: Uint8Array | null = null;

                        // 1. For own entries: unwrap with our master key
                        if (isOwnEntry) {
                            try {
                                entryKey = await unwrapEntryKey(state.masterKey, data.entry_key_wrapped_by_master as CipherEnvelope, entryAad);
                            } catch {
                                const fallbackKey = await loadFallbackKey();
                                if (fallbackKey) {
                                    entryKey = await unwrapEntryKey(fallbackKey, data.entry_key_wrapped_by_master as CipherEnvelope, entryAad).catch(() => null);
                                }
                            }
                        }

                        // 2. For friends' entries: use share-key + shared secret
                        if (!entryKey && !isOwnEntry && ownerId) {
                            const shareKeyRes = await api.getEntryShareKey(id);
                            if (shareKeyRes?.entry_key_wrapped_for_recipient) {
                                const { decryptEntryKeyFromFriend } = await import("@/lib/crypto/friends");
                                entryKey = await decryptEntryKeyFromFriend(
                                    ownerId,
                                    state.userId,
                                    id,
                                    shareKeyRes.entry_key_wrapped_for_recipient as CipherEnvelope,
                                    state.masterKey,
                                );
                            }
                        }

                        if (!entryKey) {
                            setDecryptedContent("🔒 This entry is encrypted. Only the owner can decrypt it with their master key.");
                            setDecrypting(false);
                            return;
                        }

                        const manifestDecrypted = await decryptEntryPayload(
                            entryKey,
                            data.payload_manifest_cipher as CipherEnvelope,
                            manifestAad,
                        );
                        const manifest = JSON.parse(new TextDecoder().decode(manifestDecrypted));
                        const textObjectId: string = manifest.text_object_id;

                        const downloadRes = await api.presignDownload([textObjectId]);
                        if (downloadRes.downloads.length > 0) {
                            const textResp = await fetch(downloadRes.downloads[0].download_url);
                            if (textResp.ok) {
                                const textCipherEnvelope: CipherEnvelope = await textResp.json();
                                const textDecrypted = await decryptEntryPayload(
                                    entryKey,
                                    textCipherEnvelope,
                                    entryPayloadAad(ownerId, textObjectId, "text_json"),
                                );
                                setDecryptedContent(new TextDecoder().decode(textDecrypted));
                            }
                        }

                        if (data.payload_objects?.image_object_ids?.length) {
                            try {
                                const imageDownloadRes = await api.presignDownload(data.payload_objects.image_object_ids);
                                const urls: string[] = [];
                                for (const download of imageDownloadRes.downloads) {
                                    const imgResp = await fetch(download.download_url);
                                    if (imgResp.ok) {
                                        const imgCipherEnvelope: CipherEnvelope = await imgResp.json();
                                        const imgDecrypted = await decryptEntryPayload(
                                            entryKey,
                                            imgCipherEnvelope,
                                            entryPayloadAad(ownerId, download.object_id, "image"),
                                        );
                                        const blob = new Blob([imgDecrypted as unknown as ArrayBuffer], { type: "image/png" });
                                        urls.push(URL.createObjectURL(blob));
                                    }
                                }
                                setImageUrls(urls);
                            } catch {
                            }
                        }
                    } catch (decryptErr) {
                        console.error("Decryption error:", decryptErr);
                        setDecryptedContent("⚠ This entry is encrypted. Only the owner can decrypt it with their master key.");
                    } finally {
                        setDecrypting(false);
                    }
                } else if (isEncrypted) {
                    setDecryptedContent("🔒 This entry is encrypted. You need the owner's master key to view it.");
                } else {
                    setDecrypting(true);
                    try {
                        const textObjectId: string = data.payload_objects?.text_object_id;
                        if (textObjectId) {
                            const downloadRes = await api.presignDownload([textObjectId]);
                            if (downloadRes.downloads.length > 0) {
                                const textResp = await fetch(downloadRes.downloads[0].download_url);
                                if (textResp.ok) {
                                    const textJson = await textResp.json();
                                    setDecryptedContent(textJson.content || textJson.ciphertext_b64 || JSON.stringify(textJson));
                                }
                            }
                        }

                        if (data.payload_objects?.image_object_ids?.length) {
                            try {
                                const downloadRes = await api.presignDownload(data.payload_objects.image_object_ids);
                                setImageUrls(downloadRes.downloads.map((d) => d.download_url));
                            } catch {
                            }
                        }
                    } catch (err) {
                        console.error("Failed to load public entry:", err);
                    } finally {
                        setDecrypting(false);
                    }
                }
            } catch (err) {
                setError(err instanceof Error ? err.message : "Failed to load entry");
            } finally {
                setLoading(false);
            }
        };
        load();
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
            <div data-testid="diary-detail-loading" className="flex flex-1 items-center justify-center min-h-screen" role="status">
                <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" aria-hidden="true" />
            </div>
        );
    }

    return (
        <div id="main-content" data-testid="diary-detail-page" className="min-h-screen">
            <div className="psychedelic-bg text-white py-8">
                {missingMasterKey && (
                    <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 pb-4" role="alert">
                        <div data-testid="diary-detail-missing-master-key-banner" className="bg-amber-500/20 border border-amber-400/30 rounded-xl p-3 flex items-start gap-3">
                            <AlertTriangle className="h-5 w-5 text-amber-300 flex-shrink-0 mt-0.5" aria-hidden="true" />
                            <div>
                                <p className="text-sm font-medium text-amber-200">{t("diary.view.no_master_key")}</p>
                                <button
                                    onClick={() => router.push("/auth/master-key")}
                                    data-testid="diary-detail-set-master-key-button"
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
                        data-testid="diary-detail-back-button"
                        className="flex items-center gap-2 text-white/70 hover:text-white transition-colors mb-4"
                        aria-label={t("diary.view.back")}
                    >
                        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                        <span>{t("diary.view.back")}</span>
                    </button>
                </div>
            </div>

            <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
                {loading ? (
                    <div data-testid="diary-detail-spinner" className="flex justify-center py-16" role="status">
                        <div className="h-10 w-10 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" aria-hidden="true" />
                    </div>
                ) : error ? (
                    <div data-testid="diary-detail-error" className="text-center py-16" role="alert">
                        <p className="text-red-500 mb-4">{error}</p>
                        <Button variant="outline" data-testid="diary-detail-back-button-error" onClick={() => router.push("/diary")}>
                            {t("diary.view.back")}
                        </Button>
                    </div>
                ) : entry ? (
                    <article data-testid="diary-detail-article">
                        <div className="flex items-center justify-between mb-8">
                            <div className="flex items-center gap-3">
                                {entry.starred && <Star className="h-5 w-5 text-yellow-500 fill-current" aria-label={t("diary.view.starred")} />}
                                <div className="flex items-center gap-2 text-sm text-zinc-500 dark:text-zinc-400">
                                    <Calendar className="h-4 w-4" aria-hidden="true" />
                                    <time dateTime={entry.occurred_on || entry.created_at}>
                                        {formatDate(entry.occurred_on || entry.created_at)}
                                    </time>
                                </div>
                            </div>
                            {isOwnEntry && (
                                <nav className="flex items-center gap-2" aria-label="Entry actions">
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        data-testid="diary-detail-edit-button"
                                        onClick={() => router.push(`/diary/new?edit=${id}`)}
                                        leftIcon={<Edit3 className="h-4 w-4" />}
                                    >
                                        {t("diary.view.edit")}
                                    </Button>
                                    <Button
                                        variant="danger"
                                        size="sm"
                                        data-testid="diary-detail-delete-button"
                                        onClick={() => setDeleteOpen(true)}
                                        leftIcon={<Trash2 className="h-4 w-4" />}
                                    >
                                        {t("diary.view.delete")}
                                    </Button>
                                </nav>
                            )}
                        </div>

                        <h1 data-testid="diary-detail-title" className="text-3xl font-bold text-zinc-900 dark:text-zinc-100 mb-4">
                            {entry.title || "Untitled"}
                        </h1>

                        {entry.tags && entry.tags.length > 0 && (
                            <div className="flex flex-wrap gap-2 mb-6">
                                {entry.tags.map((tag) => (
                                    <button
                                        key={tag}
                                        type="button"
                                        data-testid={`diary-detail-tag-${tag}`}
                                        onClick={() => router.push(`/diary?tag=${encodeURIComponent(tag)}`)}
                                        className="inline-flex items-center rounded-full bg-purple-100 dark:bg-purple-900/40 px-3 py-1 text-sm text-purple-700 dark:text-purple-300 hover:bg-purple-200 dark:hover:bg-purple-800 transition-colors"
                                    >
                                        #{tag}
                                    </button>
                                ))}
                            </div>
                        )}

                        {decryptedContent !== null && decryptedContent.startsWith("⚠") && (
                            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700/30 rounded-2xl p-6 mb-6 flex items-start gap-4" role="alert">
                                <AlertTriangle className="h-6 w-6 text-red-500 flex-shrink-0 mt-0.5" aria-hidden="true" />
                                <div>
                                    <h3 className="font-semibold text-red-700 dark:text-red-300 mb-1">{t("diary.view.decrypt_failed")}</h3>
                                    <p className="text-sm text-red-600 dark:text-red-400">
                                        {decryptedContent!.replace("⚠ ", "")}
                                    </p>
                                </div>
                            </div>
                        )}

                        <div data-testid="diary-detail-content-card" className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border mb-8">
                            {decrypting ? (
                                <div data-testid="diary-detail-decrypting" className="flex items-center justify-center py-8" role="status">
                                    <div className="h-8 w-8 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" aria-hidden="true" />
                                </div>
                            ) : decryptedContent !== null && !decryptedContent.startsWith("⚠") ? (
                                <div data-testid="diary-detail-content" className="max-w-none">
                                    {decryptedContent.split('\n').map((line, i) => (
                                        <p key={i} className="text-zinc-700 dark:text-zinc-300 text-xl leading-relaxed break-words whitespace-pre-wrap">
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

                        {imageUrls.length > 0 && (
                            <section data-testid="diary-detail-images" aria-label={t("diary.view.images")}>
                                <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100 mb-4 flex items-center gap-2">
                                    <ImageIcon className="h-5 w-5 text-purple-500" aria-hidden="true" />
                                    {t("diary.view.images")}
                                </h2>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                    {imageUrls.map((url, i) => (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img
                                            key={i}
                                            src={url}
                                            alt={`${t("diary.view.images")} ${i + 1}`}
                                            data-testid={`diary-detail-image-${i}`}
                                            className="rounded-xl w-full h-64 object-cover cursor-pointer hover:opacity-90 transition-opacity"
                                            onClick={() => setPreviewImage(url)}
                                        />
                                    ))}
                                </div>
                            </section>
                        )}
                    </article>
                ) : (
                    <div data-testid="diary-detail-not-found" className="text-center py-16">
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
                testId="diary-detail-delete-confirm-modal"
            />

            {previewImage && (
                <div
                    data-testid="diary-detail-image-preview-overlay"
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm"
                    onClick={() => setPreviewImage(null)}
                    onKeyDown={(e) => { if (e.key === "Escape") setPreviewImage(null); }}
                    tabIndex={0}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Image preview"
                >
                    <button
                        onClick={() => setPreviewImage(null)}
                        data-testid="diary-detail-image-preview-close-button"
                        className="absolute top-4 right-4 p-2 text-white/70 hover:text-white bg-black/30 rounded-full transition-colors z-10"
                        aria-label="Close preview"
                    >
                        <X className="h-6 w-6" aria-hidden="true" />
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
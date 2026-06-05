"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Upload, Star, Trash2, X, AlertTriangle } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";
import { api, computeSha256Base64 } from "@/lib/api";
import type { CipherEnvelope } from "@/lib/crypto/types";
import { generateEntryKey, wrapEntryKey, encryptEntryPayload } from "@/lib/crypto/entries";

const DRAFT_KEY = "tripper_diary_draft";

interface Draft {
    title: string;
    content: string;
    date: string;
    starred: boolean;
    savedAt: string;
}

interface ImageFile {
    name: string;
    url: string;
    file: File;
}

/** Encodes a string as UTF-8 bytes */
function encodeUtf8(str: string): Uint8Array {
    return new TextEncoder().encode(str);
}

const FALLBACK_KEY_STORAGE = "tripper_fallback_master_key";

/** Gets a fallback "master key" (32 random bytes) when no real master key exists.
 *  The key is stored in localStorage so it persists for reading later. */
function getFallbackMasterKey(): Uint8Array {
    if (typeof window !== "undefined") {
        const stored = localStorage.getItem(FALLBACK_KEY_STORAGE);
        if (stored) {
            try {
                const hex = stored;
                const bytes = new Uint8Array(32);
                for (let i = 0; i < 32; i++) {
                    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
                }
                return bytes;
            } catch {
                // corrupted, regenerate
            }
        }
    }
    const key = new Uint8Array(32);
    crypto.getRandomValues(key);
    // Store as hex in localStorage
    if (typeof window !== "undefined") {
        const hex = Array.from(key)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
        localStorage.setItem(FALLBACK_KEY_STORAGE, hex);
    }
    return key;
}

/** Encrypts a Uint8Array payload with an entry key, returns the cipher envelope */
async function encryptPayloadWithKey(
    entryKey: Uint8Array,
    payload: Uint8Array,
): Promise<CipherEnvelope> {
    return await encryptEntryPayload(entryKey, payload);
}

/** Generates a single entry key and wraps it with the given master/fallback key, returns both */
async function createEntryKey(
    masterKey: Uint8Array | null,
): Promise<{ entryKey: Uint8Array; entryKeyWrapped: CipherEnvelope }> {
    const entryKey = await generateEntryKey();
    const effectiveKey = masterKey ?? getFallbackMasterKey();
    const entryKeyWrapped = await wrapEntryKey(effectiveKey, entryKey);
    return { entryKey, entryKeyWrapped };
}

/** Uploads a file to S3 via a presigned URL */
async function uploadFileToS3(
    presigned: { upload_url: string; headers: Record<string, string> },
    bytes: Uint8Array,
): Promise<void> {
    const resp = await fetch(presigned.upload_url, {
        method: "PUT",
        headers: presigned.headers,
        body: bytes as unknown as BodyInit,
    });
    if (!resp.ok) {
        throw new Error(`S3 upload failed: ${resp.status}`);
    }
}

/** Uploads a generated presigned manifest (treated as text_json) */
async function uploadPresignedObject(
    presigned: { upload_url: string; headers: Record<string, string> },
    bytes: Uint8Array,
): Promise<void> {
    await uploadFileToS3(presigned, bytes);
}

function EditorContent() {
    const { t } = useTranslation();
    const router = useRouter();
    const { state } = useAuth();
    const missingMasterKey = state.stage === "authenticated" && state.masterKey === null;
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [title, setTitle] = useState("");
    const [content, setContent] = useState("");
    const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
    const [starred, setStarred] = useState(false);
    const [images, setImages] = useState<ImageFile[]>([]);
    const [saving, setSaving] = useState(false);
    const [draftSaved, setDraftSaved] = useState(false);
    const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [pendingNavigation, setPendingNavigation] = useState<string | null>(null);
    const [previewImage, setPreviewImage] = useState<string | null>(null);

    const hasContent = title.trim() || content.trim() || images.length > 0;

    // Load draft from localStorage
    useEffect(() => {
        try {
            const stored = localStorage.getItem(DRAFT_KEY);
            if (stored) {
                const draft: Draft = JSON.parse(stored);
                setTitle(draft.title);
                setContent(draft.content);
                setDate(draft.date);
                setStarred(draft.starred);
            }
        } catch {
            // corrupted draft, ignore
        }
    }, []);

    // Auto-save draft to localStorage on changes
    useEffect(() => {
        if (!hasContent) return;
        const timer = setTimeout(() => {
            const draft: Draft = { title, content, date, starred, savedAt: new Date().toISOString() };
            localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
            setDraftSaved(true);
            setTimeout(() => setDraftSaved(false), 2000);
        }, 1000);
        return () => clearTimeout(timer);
    }, [title, content, date, starred, hasContent]);

    // Redirect to login if needed
    useEffect(() => {
        if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
        } else if (state.stage === "authenticated" && state.masterKey === null) {
            router.replace("/auth/master-key");
        }
    }, [state.stage, state, router]);

    const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;
    const charCount = content.length;

    const handleSave = useCallback(async () => {
        if (!title.trim() && !content.trim()) return;

        const masterKey = state.stage === "authenticated" ? state.masterKey : null;

        setSaving(true);
        try {
            // 1. Create ONE entry key shared by all payloads in this entry
            const { entryKey, entryKeyWrapped } = await createEntryKey(masterKey);

            // 2. Prepare presigned upload items
            const textBytes = encodeUtf8(content);
            const textChecksum = await computeSha256Base64(textBytes);

            const presignItems: Array<{
                kind: "text_json" | "image";
                content_type: string;
                byte_size: number;
                checksum_sha256_b64: string;
            }> = [
                    {
                        kind: "text_json",
                        content_type: "application/octet-stream",
                        byte_size: textBytes.byteLength,
                        checksum_sha256_b64: textChecksum,
                    },
                ];

            const imageBytesList: Uint8Array[] = [];
            for (const img of images) {
                const imgBytes = new Uint8Array(await img.file.arrayBuffer());
                imageBytesList.push(imgBytes);
                const imgChecksum = await computeSha256Base64(imgBytes);
                presignItems.push({
                    kind: "image",
                    content_type: img.file.type || "image/png",
                    byte_size: imgBytes.byteLength,
                    checksum_sha256_b64: imgChecksum,
                });
            }

            // 3. Get presigned upload URLs
            const presignRes = await api.presignUpload({
                purpose: "entry_payload",
                items: presignItems,
            });

            const textPresigned = presignRes.objects[0];
            const imagePresigned = presignRes.objects.slice(1);

            // 4. Encrypt and upload text content using the shared entry key
            const textCipher = await encryptPayloadWithKey(entryKey, textBytes);
            await uploadPresignedObject(textPresigned, encodeUtf8(JSON.stringify(textCipher satisfies CipherEnvelope)));

            // 5. Encrypt and upload images using the SAME entry key
            const imageObjectIds: string[] = [];
            for (let i = 0; i < images.length; i++) {
                const imgCipher = await encryptPayloadWithKey(entryKey, imageBytesList[i]);
                await uploadFileToS3(imagePresigned[i], encodeUtf8(JSON.stringify(imgCipher satisfies CipherEnvelope)));
                imageObjectIds.push(imagePresigned[i].object_id);
            }

            // 6. Commit uploaded objects
            const allObjectIds = [textPresigned.object_id, ...imageObjectIds];
            await api.commitObjects(presignRes.upload_batch_id, allObjectIds);

            // 7. Create manifest (encrypted with the SAME entry key)
            const manifestPayload = encodeUtf8(JSON.stringify({
                text_object_id: textPresigned.object_id,
                image_object_ids: imageObjectIds,
                content_type: "text/plain",
                version: 1,
            }));
            const manifestCipher = await encryptPayloadWithKey(entryKey, manifestPayload);

            // 8. Create entry on server
            await api.createEntry({
                title: title.trim() || "Untitled",
                starred,
                occurred_on: date,
                entry_key_wrapped_by_master: entryKeyWrapped,
                payload_manifest_cipher: manifestCipher,
                payload_objects: {
                    text_object_id: textPresigned.object_id,
                    image_object_ids: imageObjectIds,
                },
            });

            localStorage.removeItem(DRAFT_KEY);
            router.push("/diary");
        } catch (err) {
            console.error("Save error:", err);
        } finally {
            setSaving(false);
        }
    }, [title, content, date, starred, images, state, router]);

    const handleClear = () => {
        setTitle("");
        setContent("");
        setImages([]);
        localStorage.removeItem(DRAFT_KEY);
        setClearConfirmOpen(false);
    };

    const handleExit = () => {
        setExitConfirmOpen(false);
        if (pendingNavigation) {
            router.push(pendingNavigation);
        } else {
            router.back();
        }
    };

    const handleBack = () => {
        if (hasContent) {
            setPendingNavigation(null);
            setExitConfirmOpen(true);
        } else {
            router.back();
        }
    };

    // Drag and drop handlers
    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        setDragOver(true);
    };

    const handleDragLeave = () => {
        setDragOver(false);
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setDragOver(false);
        const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
        processImageFiles(files);
    };

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files || []);
        processImageFiles(files);
        if (fileInputRef.current) fileInputRef.current.value = "";
    };

    const processImageFiles = (files: File[]) => {
        for (const file of files) {
            const url = URL.createObjectURL(file);
            setImages((prev) => [...prev, { name: file.name, url, file }]);
        }
    };

    const removeImage = (index: number) => {
        const img = images[index];
        if (img.url.startsWith("blob:")) URL.revokeObjectURL(img.url);
        setImages((prev) => prev.filter((_, i) => i !== index));
    };

    if (state.stage === "loading" || state.stage === "unauthenticated") {
        return (
            <div className="flex flex-1 items-center justify-center min-h-screen">
                <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
            </div>
        );
    }

    return (
        <div className="min-h-screen">
            {/* Header */}
            <div className="psychedelic-bg text-white py-6">

                {/* Master Key Warning Banner */}
                {missingMasterKey && (
                    <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 py-3">
                        <div className="bg-amber-500/20 border border-amber-400/30 rounded-xl p-3 flex items-start gap-3">
                            <AlertTriangle className="h-5 w-5 text-amber-300 flex-shrink-0 mt-0.5" />
                            <div>
                                <p className="text-sm font-medium text-amber-200">{t("diary.new.banner.no_master_key")}</p>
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
                    <div className="flex items-center justify-between">
                        <button onClick={handleBack} className="flex items-center gap-2 text-white/70 hover:text-white transition-colors">
                            <ArrowLeft className="h-5 w-5" />
                            {t("common.back")}
                        </button>
                        <div className="flex items-center gap-2">
                            {draftSaved && (
                                <span className="text-xs text-white/60 bg-white/10 px-2 py-1 rounded-full">
                                    {t("diary.editor.draft_saved")}
                                </span>
                            )}
                            <button
                                onClick={() => setStarred(!starred)}
                                className={`p-2 rounded-lg transition-colors ${starred ? "text-yellow-400 bg-white/10" : "text-white/50 hover:text-white/80"}`}
                                aria-label={starred ? t("diary.view.starred") : t("diary.view.not_starred")}
                            >
                                <Star className={`h-5 w-5 ${starred ? "fill-current" : ""}`} />
                            </button>
                            <Button variant="ghost" size="sm" onClick={handleSave} loading={saving} className="text-white hover:bg-white/10">
                                {saving ? t("diary.editor.saving") : t("diary.editor.save")}
                            </Button>
                        </div>
                    </div>
                </div>
            </div>

            {/* Editor body */}
            <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
                <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t("diary.editor.title")}
                    className="w-full text-3xl font-bold bg-transparent border-none outline-none placeholder-zinc-300 dark:placeholder-zinc-600 text-zinc-900 dark:text-zinc-100 mb-2"
                    aria-label={t("diary.editor.title")}
                />
                <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="text-sm text-zinc-500 dark:text-zinc-400 bg-transparent border border-purple-200 dark:border-purple-800 rounded-lg px-3 py-1.5 mb-6 focus:outline-none focus:ring-2 focus:ring-purple-400"
                    aria-label={t("diary.editor.date")}
                />
                <textarea
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder={t("diary.editor.content")}
                    rows={15}
                    className="w-full text-lg bg-transparent border-none outline-none placeholder-zinc-300 dark:placeholder-zinc-600 text-zinc-900 dark:text-zinc-100 resize-none leading-relaxed"
                    aria-label={t("diary.editor.content")}
                />

                <div className="flex items-center gap-4 text-sm text-zinc-400 dark:text-zinc-500 mb-8">
                    <span>{t("diary.editor.word_count", { count: wordCount })}</span>
                    <span className="text-zinc-300 dark:text-zinc-600">|</span>
                    <span>{charCount} chars</span>
                </div>

                <div className="mb-8">
                    <h3 className="text-sm font-medium text-zinc-500 dark:text-zinc-400 mb-3">{t("diary.editor.upload_image")}</h3>
                    <div
                        onDragOver={handleDragOver}
                        onDragLeave={handleDragLeave}
                        onDrop={handleDrop}
                        className={`border-2 border-dashed rounded-2xl p-8 text-center transition-all cursor-pointer ${dragOver
                            ? "border-purple-400 bg-purple-50 dark:bg-purple-900/20"
                            : "border-purple-200 dark:border-purple-800 hover:border-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/10"
                            }`}
                        onClick={() => fileInputRef.current?.click()}
                        role="button"
                        aria-label={t("diary.editor.drag_hint")}
                        tabIndex={0}
                        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileInputRef.current?.click(); }}
                    >
                        <Upload className="h-10 w-10 text-purple-400 mx-auto mb-3" />
                        <p className="text-zinc-500 dark:text-zinc-400">{t("diary.editor.drag_hint")}</p>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            multiple
                            onChange={handleFileSelect}
                            className="hidden"
                            aria-hidden="true"
                        />
                    </div>

                    {images.length > 0 && (
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mt-4">
                            {images.map((img, i) => (
                                <div key={i} className="relative group rounded-xl overflow-hidden">
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                        src={img.url}
                                        alt={img.name}
                                        className="w-full h-32 object-cover cursor-pointer hover:opacity-80 transition-opacity"
                                        onClick={() => setPreviewImage(img.url)}
                                    />
                                    <button
                                        onClick={(e) => { e.stopPropagation(); removeImage(i); }}
                                        className="absolute top-2 right-2 p-1 bg-black/50 rounded-full text-white opacity-0 group-hover:opacity-100 transition-opacity"
                                        aria-label={`Remove ${img.name}`}
                                    >
                                        <X className="h-4 w-4" />
                                    </button>
                                </div>
                            ))}
                        </div>
                    )}

                    {images.length === 0 && (
                        <p className="text-center text-sm text-zinc-400 dark:text-zinc-500 mt-2">{t("diary.editor.no_images")}</p>
                    )}
                </div>

                <div className="flex items-center justify-between border-t border-purple-100 dark:border-purple-800/30 pt-6">
                    <Button
                        variant="danger"
                        size="sm"
                        onClick={() => setClearConfirmOpen(true)}
                        disabled={!hasContent}
                        leftIcon={<Trash2 className="h-4 w-4" />}
                    >
                        {t("diary.editor.clear")}
                    </Button>
                    <div className="flex items-center gap-3">
                        <Button variant="ghost" size="sm" onClick={handleBack}>
                            {t("common.cancel")}
                        </Button>
                        <Button variant="primary" size="sm" onClick={handleSave} loading={saving}>
                            {t("common.save")}
                        </Button>
                    </div>
                </div>
            </div>

            <ConfirmModal
                open={clearConfirmOpen}
                onClose={() => setClearConfirmOpen(false)}
                onConfirm={handleClear}
                title={t("diary.editor.clear")}
                message={t("diary.editor.clear_confirm")}
                confirmLabel={t("common.yes")}
            />
            <ConfirmModal
                open={exitConfirmOpen}
                onClose={() => setExitConfirmOpen(false)}
                onConfirm={handleExit}
                title={t("common.confirm")}
                message={t("diary.editor.exit_confirm")}
                confirmLabel={t("common.yes")}
            />

            {/* Image Preview Overlay */}
            {previewImage && (
                <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm"
                    onClick={() => setPreviewImage(null)}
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

export default function DiaryEditorPage() {
    return (
        <Suspense
            fallback={
                <div className="flex flex-1 items-center justify-center min-h-screen">
                    <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                </div>
            }
        >
            <EditorContent />
        </Suspense>
    );
}
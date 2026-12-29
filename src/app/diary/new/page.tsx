"use client";

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Upload, Star, Trash2, X, AlertTriangle, EyeOff, Users, Globe } from "@/components/ui/icons";
import { DatePicker } from "@/components/ui/DatePicker";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";
import { PsychedelicSpinner } from "@/components/ui/PsychedelicSpinner";
import { TagInput } from "@/components/diary/TagInput";
import { api, computeSha256Base64 } from "@/lib/api";
import { secureStorage } from "@/lib/storage";
import type { CipherEnvelope } from "@/lib/crypto/types";
import { generateEntryKey, wrapEntryKey, encryptEntryPayload } from "@/lib/crypto/entries";
import { entryKeyAad, entryManifestAad, entryPayloadAad } from "@/lib/crypto/aad";

const DRAFT_KEY = "tripper_diary_draft";
const FALLBACK_KEY_STORAGE = "tripper_fallback_master_key";

interface Draft {
    title: string;
    content: string;
    date: string;
    starred: boolean;
    tags?: string[];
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

/** Gets a fallback "master key" (32 random bytes) when no real master key exists.
 *  The key is stored in IndexedDB so it persists for reading later. */
async function getFallbackMasterKey(): Promise<Uint8Array> {
    if (typeof window !== "undefined") {
        try {
            const stored = await secureStorage.getItem(FALLBACK_KEY_STORAGE);
            if (stored) {
                const bytes = new Uint8Array(32);
                for (let i = 0; i < 32; i++) {
                    bytes[i] = parseInt(stored.slice(i * 2, i * 2 + 2), 16);
                }
                return bytes;
            }
        } catch {
            // corrupted, regenerate
        }
    }
    const key = new Uint8Array(32);
    crypto.getRandomValues(key);
    // Store as hex in IndexedDB
    if (typeof window !== "undefined") {
        const hex = Array.from(key)
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("");
        await secureStorage.setItem(FALLBACK_KEY_STORAGE, hex);
    }
    return key;
}

/** Encrypts a Uint8Array payload with an entry key, returns the cipher envelope */
async function encryptPayloadWithKey(
    entryKey: Uint8Array,
    payload: Uint8Array,
    aad: Uint8Array,
): Promise<CipherEnvelope> {
    return await encryptEntryPayload(entryKey, payload, aad);
}

/** Generates a single entry key and wraps it with the given master/fallback key, returns both */
async function createEntryKey(
    masterKey: Uint8Array | null,
    aad: Uint8Array,
): Promise<{ entryKey: Uint8Array; entryKeyWrapped: CipherEnvelope }> {
    const entryKey = await generateEntryKey();
    const effectiveKey = masterKey ?? await getFallbackMasterKey();
    const entryKeyWrapped = await wrapEntryKey(effectiveKey, entryKey, aad);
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
    const searchParams = useSearchParams();
    const { state } = useAuth();
    const missingMasterKey = state.stage === "authenticated" && state.masterKey === null;
    const editId = searchParams.get("edit");
    const isEditing = !!editId;
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Restore a saved draft synchronously on first render (new entries only).
    // Reading it in a lazy initialiser avoids a setState inside an effect.
    const initialDraft = useMemo<Draft | null>(() => {
        if (isEditing || typeof window === "undefined") return null;
        try {
            const stored = localStorage.getItem(DRAFT_KEY);
            return stored ? (JSON.parse(stored) as Draft) : null;
        } catch {
            // corrupted draft, ignore
            return null;
        }
    }, [isEditing]);

    const [title, setTitle] = useState(() => initialDraft?.title ?? "");
    const [content, setContent] = useState(() => initialDraft?.content ?? "");
    const [date, setDate] = useState(
        () => initialDraft?.date ?? new Date().toISOString().slice(0, 10),
    );
    const [starred, setStarred] = useState(() => initialDraft?.starred ?? false);
    const [tags, setTags] = useState<string[]>(() => initialDraft?.tags ?? []);
    const [tagSuggestions, setTagSuggestions] = useState<string[]>([]);
    const [visibility, setVisibility] = useState<'private' | 'friends' | 'public'>('private');
    const [images, setImages] = useState<ImageFile[]>([]);
    const [saving, setSaving] = useState(false);
    const [draftSaved, setDraftSaved] = useState(false);
    const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [pendingNavigation, setPendingNavigation] = useState<string | null>(null);
    const [previewImage, setPreviewImage] = useState<string | null>(null);
    const [, setLoadingEntry] = useState(false);
    const [entryDates, setEntryDates] = useState<Set<string>>(new Set());
    const [entryDatesLoaded, setEntryDatesLoaded] = useState(false);
    const [calendarOpened, setCalendarOpened] = useState(false);
    const entryDatesCacheRef = useRef<Set<string> | null>(null);

    const hasContent = useMemo(
        () => title.trim() || content.trim() || images.length > 0,
        [title, content, images]
    );

    // Load existing entry for editing
    const masterKey = state.stage === "authenticated" ? state.masterKey : null;
    const currentUserId = state.stage === "authenticated" ? state.userId : null;
    useEffect(() => {
        if (!editId || state.stage !== "authenticated") return;
        const loadEntry = async () => {
            setLoadingEntry(true);
            try {
                const entry = await api.getEntry(editId);
                setTitle(entry.title);
                setDate(entry.occurred_on?.slice(0, 10) || new Date().toISOString().slice(0, 10));
                setStarred(entry.starred);
                setTags(entry.tags ?? []);
                setVisibility(entry.visibility === "public" || entry.visibility === "friends" ? entry.visibility : "private");

                // Try to decrypt and load content
                if (masterKey && entry.entry_key_wrapped_by_master) {
                    const sodium = await import("libsodium-wrappers-sumo");
                    await sodium.ready;

                    const { unwrapEntryKey, decryptEntryPayload } = await import("@/lib/crypto/entries");
                    try {
                        const ownerId = entry.owner?.user_id || entry.user_id || currentUserId;
                        if (!ownerId) {
                            throw new Error("Entry has no owner information");
                        }
                        const textObjectId = entry.payload_objects.text_object_id;
                        const imageObjectIds = entry.payload_objects.image_object_ids;
                        const entryAad = entryKeyAad(ownerId, textObjectId, imageObjectIds);
                        const manifestAad = entryManifestAad(ownerId, textObjectId, imageObjectIds);
                        const entryKey = await unwrapEntryKey(masterKey!, entry.entry_key_wrapped_by_master as CipherEnvelope, entryAad);
                        const manifestDecrypted = await decryptEntryPayload(entryKey, entry.payload_manifest_cipher as CipherEnvelope, manifestAad);
                        const manifest = JSON.parse(new TextDecoder().decode(manifestDecrypted));
                        const manifestTextObjectId: string = manifest.text_object_id;

                        const downloadRes = await api.presignDownload([manifestTextObjectId]);
                        if (downloadRes.downloads.length > 0) {
                            const textResp = await fetch(downloadRes.downloads[0].download_url);
                            if (textResp.ok) {
                                const textCipherEnvelope: CipherEnvelope = await textResp.json();
                                const textDecrypted = await decryptEntryPayload(
                                    entryKey,
                                    textCipherEnvelope,
                                    entryPayloadAad(ownerId, manifestTextObjectId, "text_json"),
                                );
                                setContent(new TextDecoder().decode(textDecrypted));
                            }
                        }

                        // Load image thumbnails — skip adding to File[] since we can't re-upload them
                        if (imageObjectIds.length > 0) {
                            try {
                                const imgDownloadRes = await api.presignDownload(imageObjectIds);
                                const urls: string[] = [];
                                for (const download of imgDownloadRes.downloads) {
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
                                // Preview images loaded during editing are shown via imageUrls
                                // but not added to images[] for re-upload
                            } catch {
                                // Images may not be available
                            }
                        }
                    } catch {
                        console.error("Failed to decrypt entry for editing");
                    }
                }
            } catch (err) {
                console.error("Failed to load entry for editing:", err);
            } finally {
                setLoadingEntry(false);
            }
        };
        loadEntry();
    }, [editId, state.stage, currentUserId, masterKey]);

    // Auto-save draft to localStorage on changes (disabled while saving)
    useEffect(() => {
        if (!hasContent || saving) return;
        const timer = setTimeout(() => {
            const draft: Draft = { title, content, date, starred, tags, savedAt: new Date().toISOString() };
            localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
            setDraftSaved(true);
            setTimeout(() => setDraftSaved(false), 2000);
        }, 1000);
        return () => clearTimeout(timer);
    }, [title, content, date, starred, tags, hasContent, saving]);

    // Tag autocomplete suggestions
    useEffect(() => {
        if (state.stage !== "authenticated") return;
        let cancelled = false;
        api.getTags()
            .then((res) => {
                if (!cancelled) setTagSuggestions((res.tags ?? []).map((tag) => tag.name));
            })
            .catch(() => {
                // Suggestions are optional; ignore failures.
            });
        return () => { cancelled = true; };
    }, [state.stage]);

    // Lazy-load entry dates when calendar is first opened, with caching
    useEffect(() => {
        if (!calendarOpened || entryDatesLoaded) return;
        const loadEntryDates = async () => {
            try {
                // Check cache first
                if (entryDatesCacheRef.current) {
                    setEntryDates(entryDatesCacheRef.current);
                    setEntryDatesLoaded(true);
                    return;
                }
                // Use lightweight endpoint — only returns dates, not full entries
                const res = await api.getEntryDates();
                const dates = new Set<string>();
                for (const d of (res.dates || [])) {
                    dates.add(d);
                }
                setEntryDates(dates);
                // Cache for this session
                entryDatesCacheRef.current = dates;
            } catch {
                // Silently fail — highlighting is non-critical
            } finally {
                setEntryDatesLoaded(true);
            }
        };
        loadEntryDates();
    }, [calendarOpened, entryDatesLoaded]);

    // Redirect to login if needed
    useEffect(() => {
        if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
        } else if (state.stage === "authenticated" && state.masterKey === null) {
            router.replace("/auth/master-key");
        }
    }, [state.stage, state, router]);

    // Memoized word count — only recalculates when content changes
    const wordCount = useMemo(() => {
        if (!content.trim()) return 0;
        const text = content.trim();
        const cjkCount = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/g) || []).length;
        const nonCjkText = text.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/g, ' ');
        const englishWords = nonCjkText.trim() ? nonCjkText.trim().split(/\s+/).length : 0;
        return cjkCount + englishWords;
    }, [content]);
    const charCount = useMemo(() => content.length, [content]);

    const handleSave = useCallback(async () => {
        if (!title.trim() && !content.trim()) return;

        if (state.stage !== "authenticated") return;
        const masterKey = state.masterKey;
        const ownerId = state.userId;
        const isPublic = visibility === "public";

        setSaving(true);
        try {
            // Trim title and content before saving
            const trimmedContent = content.trim();

            // 1. Prepare text content for upload
            const textBytes = encodeUtf8(trimmedContent);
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

            // 2. Get presigned upload URLs
            const presignRes = await api.presignUpload({
                purpose: "entry_payload",
                items: presignItems,
            });

            const textPresigned = presignRes.objects[0];
            const imagePresigned = presignRes.objects.slice(1);

            let entryKey: Uint8Array | null = null;
            let entryKeyWrapped: CipherEnvelope | undefined;
            let manifestCipher: CipherEnvelope | undefined;
            const imageObjectIds: string[] = imagePresigned.map((obj) => obj.object_id);

            if (isPublic) {
                // Public entry: upload content as plain JSON (no encryption)
                const publicPayload = JSON.stringify({ content });
                await uploadPresignedObject(textPresigned, encodeUtf8(publicPayload));

                for (let i = 0; i < images.length; i++) {
                    await uploadFileToS3(imagePresigned[i], imageBytesList[i]);
                }
            } else {
                // Private/Friends entry: encrypt everything
                const entryAad = entryKeyAad(ownerId, textPresigned.object_id, imageObjectIds);
                const keyResult = await createEntryKey(masterKey, entryAad);
                entryKey = keyResult.entryKey;
                entryKeyWrapped = keyResult.entryKeyWrapped;

                const textCipher = await encryptPayloadWithKey(
                    entryKey,
                    textBytes,
                    entryPayloadAad(ownerId, textPresigned.object_id, "text_json"),
                );
                await uploadPresignedObject(textPresigned, encodeUtf8(JSON.stringify(textCipher satisfies CipherEnvelope)));

                for (let i = 0; i < images.length; i++) {
                    const imgCipher = await encryptPayloadWithKey(
                        entryKey,
                        imageBytesList[i],
                        entryPayloadAad(ownerId, imagePresigned[i].object_id, "image"),
                    );
                    await uploadFileToS3(imagePresigned[i], encodeUtf8(JSON.stringify(imgCipher satisfies CipherEnvelope)));
                }

                const manifestPayload = encodeUtf8(JSON.stringify({
                    text_object_id: textPresigned.object_id,
                    image_object_ids: imageObjectIds,
                    content_type: "text/plain",
                    version: 1,
                }));
                manifestCipher = await encryptPayloadWithKey(
                    entryKey,
                    manifestPayload,
                    entryManifestAad(ownerId, textPresigned.object_id, imageObjectIds),
                );
            }

            // 3. Commit uploaded objects
            const allObjectIds = [textPresigned.object_id, ...imageObjectIds];
            await api.commitObjects(presignRes.upload_batch_id, allObjectIds);

            // 4. Create or update entry on server
            // Count words: English words split by whitespace, CJK characters counted individually
            const wordCount = content.trim() ? (() => {
                const text = content.trim();
                const cjkCount = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/g) || []).length;
                const nonCjkText = text.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/g, ' ');
                const englishWords = nonCjkText.trim() ? nonCjkText.trim().split(/\s+/).length : 0;
                return cjkCount + englishWords;
            })() : 0;
            const entryPayload = {
                title: title.trim() || t("common.untitled"),
                starred,
                occurred_on: date,
                visibility,
                word_count: wordCount,
                tags,
                entry_key_wrapped_by_master: entryKeyWrapped ?? null,
                payload_manifest_cipher: manifestCipher ?? null,
                payload_objects: {
                    text_object_id: textPresigned.object_id,
                    image_object_ids: imageObjectIds,
                },
            };

            let createdEntryId: string | undefined;

            if (editId) {
                // Update metadata (visibility, title, etc.)
                await api.patchEntry(editId, {
                    title: entryPayload.title,
                    starred: entryPayload.starred,
                    occurred_on: entryPayload.occurred_on,
                    visibility: entryPayload.visibility,
                    tags: entryPayload.tags,
                });

                // If the entry is encrypted (non-public), update the payload references
                // so the server points to the newly uploaded encrypted objects and new entry key
                if (entryPayload.entry_key_wrapped_by_master) {
                    await api.updateEntry(editId, {
                        entry_key_wrapped_by_master: entryPayload.entry_key_wrapped_by_master,
                        payload_manifest_cipher: entryPayload.payload_manifest_cipher!,
                        payload_objects: entryPayload.payload_objects,
                    });
                }

                createdEntryId = editId;
            } else {
                const createRes = await api.createEntry(entryPayload);
                createdEntryId = createRes.entry_id;
            }

            // Auto-share with friends when visibility is "friends"
            const shouldShare = visibility === "friends" && createdEntryId && entryKey !== null;
            if (shouldShare) {
                const ek: Uint8Array = entryKey!;
                try {
                    const friendsRes = await api.getFriends();
                    const friends = friendsRes.friends || [];
                    for (const friend of friends) {
                        try {
                            const { encryptEntryKeyForFriend } = await import("@/lib/crypto/friends");
                            const wrappedForFriend = await encryptEntryKeyForFriend(
                                ownerId,
                                friend.user.user_id,
                                createdEntryId,
                                ek,
                                masterKey ?? undefined,
                            );
                            if (wrappedForFriend) {
                                await api.createShare({
                                    entry_id: createdEntryId,
                                    to_user_id: friend.user.user_id,
                                    entry_key_wrapped_for_recipient: wrappedForFriend,
                                });
                            }
                        } catch (err) {
                            console.warn(`Failed to share with friend ${friend.user.display_name}:`, err);
                        }
                    }
                } catch {
                    console.warn("Failed to auto-share entry with friends");
                }
            }

            localStorage.removeItem(DRAFT_KEY);
            router.push("/diary");
        } catch (err) {
            console.error("Save error:", err);
        } finally {
            setSaving(false);
        }
    }, [title, content, date, starred, tags, visibility, images, state, router, editId, t]);

    const handleClear = () => {
        setTitle("");
        setContent("");
        setTags([]);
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
            <div data-testid="diary-editor-loading" className="flex flex-1 items-center justify-center min-h-screen">
                <PsychedelicSpinner size={48} />
            </div>
        );
    }

    return (
        <div id="main-content" data-testid="diary-editor-page" className="min-h-screen">
            {/* Header */}
            <div className="psychedelic-bg text-white py-6">

                {/* Master Key Warning Banner */}
                {missingMasterKey && (
                    <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8 py-3">
                        <div data-testid="diary-editor-missing-master-key-banner" className="bg-amber-500/20 border border-amber-400/30 rounded-xl p-3 flex items-start gap-3">
                            <AlertTriangle className="h-5 w-5 text-amber-300 flex-shrink-0 mt-0.5" />
                            <div>
                                <p className="text-sm font-medium text-amber-200">{t("diary.new.banner.no_master_key")}</p>
                                <button
                                    onClick={() => router.push("/auth/master-key")}
                                    data-testid="diary-editor-set-master-key-button"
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
                        <button onClick={handleBack} data-testid="diary-editor-back-button" className="flex items-center gap-2 text-white/70 hover:text-white transition-colors">
                            <ArrowLeft className="h-5 w-5" />
                            {t("common.back")}
                        </button>
                        <div className="flex items-center gap-2">
                            {draftSaved && (
                                <span data-testid="diary-editor-draft-saved" className="text-xs text-white/60 bg-white/10 px-2 py-1 rounded-full">
                                    {t("diary.editor.draft_saved")}
                                </span>
                            )}
                            <button
                                onClick={() => setStarred(!starred)}
                                data-testid="diary-editor-star-button"
                                className={`p-2 rounded-lg transition-colors ${starred ? "text-yellow-400 bg-white/10" : "text-white/50 hover:text-white/80"}`}
                                aria-label={starred ? t("diary.view.starred") : t("diary.view.not_starred")}
                            >
                                <Star className={`h-5 w-5 ${starred ? "fill-current" : ""}`} />
                            </button>
                            <Button variant="ghost" size="sm" data-testid="diary-editor-save-button" onClick={handleSave} loading={saving} className="text-white hover:bg-white/10">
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
                    data-testid="diary-editor-title-input"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t("diary.editor.title")}
                    className="w-full text-3xl font-bold bg-transparent border-none outline-none placeholder-zinc-300 dark:placeholder-zinc-600 text-zinc-900 dark:text-zinc-100 mb-2"
                    aria-label={t("diary.editor.title")}
                />
                <DatePicker
                    value={date}
                    onChange={setDate}
                    label={t("diary.editor.date")}
                    highlightedDates={entryDates}
                    className="mb-6"
                    onOpen={() => setCalendarOpened(true)}
                />
                <div className="mb-6">
                    <TagInput
                        value={tags}
                        onChange={setTags}
                        suggestions={tagSuggestions}
                        disabled={saving}
                    />
                </div>
                <textarea
                    data-testid="diary-editor-content-textarea"
                    value={content}
                    onChange={(e) => setContent(e.target.value)}
                    placeholder={t("diary.editor.content")}
                    rows={15}
                    className="w-full text-lg bg-transparent border-none outline-none placeholder-zinc-300 dark:placeholder-zinc-600 text-zinc-900 dark:text-zinc-100 resize-none leading-relaxed"
                    aria-label={t("diary.editor.content")}
                />

                <div className="flex items-center gap-4 text-sm text-zinc-400 dark:text-zinc-500 mb-6">
                    <span data-testid="diary-editor-word-count">{t("diary.editor.word_count", { count: wordCount })}</span>
                    <span className="text-zinc-300 dark:text-zinc-600">|</span>
                    <span data-testid="diary-editor-char-count">{charCount} chars</span>
                </div>

                {/* Visibility Selector */}
                <div className="mb-6">
                    <h3 className="text-sm font-medium text-zinc-500 dark:text-zinc-400 mb-3">{t("diary.editor.visibility")}</h3>
                    <div className="flex gap-2">
                        <button
                            type="button"
                            data-testid="diary-editor-visibility-private-button"
                            onClick={() => setVisibility("private")}
                            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 ${visibility === "private"
                                ? "bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 ring-2 ring-purple-400"
                                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                                }`}
                        >
                            <EyeOff className="h-4 w-4" />
                            {t("diary.visibility.private")}
                        </button>
                        <button
                            type="button"
                            data-testid="diary-editor-visibility-friends-button"
                            onClick={() => setVisibility("friends")}
                            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 ${visibility === "friends"
                                ? "bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 ring-2 ring-green-400"
                                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                                }`}
                        >
                            <Users className="h-4 w-4" />
                            {t("diary.visibility.friends")}
                        </button>
                        <button
                            type="button"
                            data-testid="diary-editor-visibility-public-button"
                            onClick={() => setVisibility("public")}
                            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 ${visibility === "public"
                                ? "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 ring-2 ring-amber-400"
                                : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                                }`}
                        >
                            <Globe className="h-4 w-4" />
                            {t("diary.visibility.public")}
                        </button>
                    </div>
                    {visibility === "public" && (
                        <div className="mt-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/30 rounded-xl p-3 flex items-start gap-2">
                            <AlertTriangle className="h-4 w-4 text-amber-500 flex-shrink-0 mt-0.5" />
                            <p className="text-xs text-amber-700 dark:text-amber-400">
                                {t("diary.visibility.hint_public")}
                            </p>
                        </div>
                    )}
                    {visibility === "friends" && (
                        <div className="mt-3 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-700/30 rounded-xl p-3 flex items-start gap-2">
                            <Users className="h-4 w-4 text-green-500 flex-shrink-0 mt-0.5" />
                            <p className="text-xs text-green-700 dark:text-green-400">
                                {t("diary.visibility.hint_friends")}
                            </p>
                        </div>
                    )}
                </div>

                <div className="mb-8">
                    <h3 className="text-sm font-medium text-zinc-500 dark:text-zinc-400 mb-3">{t("diary.editor.upload_image")}</h3>
                    <div
                        data-testid="diary-editor-image-dropzone"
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
                            data-testid="diary-editor-image-input"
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
                                        data-testid={`diary-editor-image-${i}`}
                                        className="w-full h-32 object-cover cursor-pointer hover:opacity-80 transition-opacity"
                                        onClick={() => setPreviewImage(img.url)}
                                    />
                                    <button
                                        onClick={(e) => { e.stopPropagation(); removeImage(i); }}
                                        data-testid={`diary-editor-remove-image-${i}`}
                                        className="absolute top-2 right-2 p-2.5 bg-black/50 rounded-full text-white opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100 transition-opacity"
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
                        data-testid="diary-editor-clear-button"
                        onClick={() => setClearConfirmOpen(true)}
                        disabled={!hasContent}
                        leftIcon={<Trash2 className="h-4 w-4" />}
                    >
                        {t("diary.editor.clear")}
                    </Button>
                    <div className="flex items-center gap-3">
                        <Button variant="ghost" size="sm" data-testid="diary-editor-cancel-button" onClick={handleBack}>
                            {t("common.cancel")}
                        </Button>
                        <Button variant="primary" size="sm" data-testid="diary-editor-save-bottom-button" onClick={handleSave} loading={saving}>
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
                testId="diary-editor-clear-confirm-modal"
            />
            <ConfirmModal
                open={exitConfirmOpen}
                onClose={() => setExitConfirmOpen(false)}
                onConfirm={handleExit}
                title={t("common.confirm")}
                message={t("diary.editor.exit_confirm")}
                confirmLabel={t("common.yes")}
                testId="diary-editor-exit-confirm-modal"
            />

            {/* Image Preview Overlay */}
            {previewImage && (
                <div
                    data-testid="diary-editor-image-preview-overlay"
                    className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 backdrop-blur-sm"
                    onClick={() => setPreviewImage(null)}
                >
                    <button
                        onClick={() => setPreviewImage(null)}
                        data-testid="diary-editor-image-preview-close-button"
                        className="absolute top-4 right-4 p-2 text-white/70 hover:text-white bg-black/30 rounded-full transition-colors z-10"
                        aria-label={t("diary.view.close_preview")}
                    >
                        <X className="h-6 w-6" />
                    </button>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        src={previewImage}
                        alt={t("diary.view.preview_alt")}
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
                <div data-testid="diary-editor-suspense-loading" className="flex flex-1 items-center justify-center min-h-screen">
                    <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                </div>
            }
        >
            <EditorContent />
        </Suspense>
    );
}
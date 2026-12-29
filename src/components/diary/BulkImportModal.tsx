"use client";

import { useState, useRef, useCallback, useMemo } from "react";
import { Upload, FileText, CheckCircle, AlertCircle, X, Loader2 } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
import { api, computeSha256Base64 } from "@/lib/api";
import { useTranslation } from "@/lib/i18n";
import { parseTags } from "@/lib/tags";

interface ImportResult {
    fileName: string;
    status: "success" | "error";
    title: string;
    message?: string;
}

interface BulkImportModalProps {
    open: boolean;
    onClose: () => void;
    masterKey: Uint8Array | null;
    userId: string | null;
}

/**
 * Parse a date and optional title from a filename like:
 *   2024-01-15.txt          → date=2024-01-15, title="2024-01-15"
 *   2024-01-15-我的旅行.txt   → date=2024-01-15, title="我的旅行"
 *   20240115.txt            → date=2024-01-15, title="2024-01-15"
 *   20240115-我的旅行.txt     → date=2024-01-15, title="我的旅行"
 * Returns null if no valid date is found.
 */
function parseDateFromFilename(filename: string): { date: string; title: string } | null {
    // Strip extension
    const basename = filename.replace(/\.[^.]+$/, "");

    // Try YYYY-MM-DD pattern first (with optional text suffix)
    let match = basename.match(/^(\d{4})-(\d{2})-(\d{2})(?:-(.+))?$/);
    if (match) {
        const [, y, m, d, titlePart] = match;
        const date = `${y}-${m}-${d}`;
        const title = titlePart ? titlePart.trim() : date;
        return { date, title };
    }

    // Try YYYYMMDD pattern (with optional text suffix after a dash)
    match = basename.match(/^(\d{4})(\d{2})(\d{2})(?:-(.+))?$/);
    if (match) {
        const [, y, m, d, titlePart] = match;
        const date = `${y}-${m}-${d}`;
        const title = titlePart ? titlePart.trim() : date;
        return { date, title };
    }

    return null;
}

export function BulkImportModal({ open, onClose, masterKey, userId }: BulkImportModalProps) {
    const { t } = useTranslation();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [files, setFiles] = useState<File[]>([]);
    const [importing, setImporting] = useState(false);
    const [progress, setProgress] = useState({ current: 0, total: 0 });
    const [results, setResults] = useState<ImportResult[]>([]);
    const [status, setStatus] = useState<"select" | "importing" | "done">("select");
    const [dragOver, setDragOver] = useState(false);
    const [tagsInput, setTagsInput] = useState("");
    const importTags = useMemo(() => parseTags(tagsInput), [tagsInput]);

    const handleFileSelect = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const selected = Array.from(e.target.files || []);
        // Only .txt files
        const txtFiles = selected.filter((f) => f.name.endsWith(".txt"));
        setFiles(txtFiles);
        setResults([]);
        setStatus("select");
    }, []);

    const handleDrop = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        setDragOver(false);
        const files = Array.from(e.dataTransfer.files).filter((f) => f.name.endsWith(".txt"));
        if (files.length > 0) {
            setFiles(files);
            setResults([]);
            setStatus("select");
        }
    }, []);

    const handleDragOver = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        setDragOver(true);
    }, []);

    const handleDragLeave = useCallback(() => {
        setDragOver(false);
    }, []);

    /** Import a single file and return the result */
    const importSingleFile = useCallback(async (file: File): Promise<ImportResult> => {
        try {
            const parsed = parseDateFromFilename(file.name);
            if (!parsed) {
                return { fileName: file.name, status: "error", title: file.name, message: t("errors.failed_parse_date") };
            }

            const content = (await file.text()).trim();
            if (!content) {
                return { fileName: file.name, status: "error", title: parsed.title, message: t("errors.file_empty") };
            }

            if (masterKey) {
                if (!userId) throw new Error(t("errors.not_authenticated"));
                const sodium = (await import("libsodium-wrappers-sumo")).default;
                await sodium.ready;
                const { wrapEntryKey, encryptEntryPayload } = await import("@/lib/crypto/entries");
                const { entryKeyAad, entryManifestAad, entryPayloadAad } = await import("@/lib/crypto/aad");

                const textBytes = new TextEncoder().encode(content);
                const presignRes = await api.presignUpload({
                    purpose: "entry_payload",
                    items: [{
                        kind: "text_json",
                        content_type: "application/json",
                        byte_size: textBytes.byteLength,
                        checksum_sha256_b64: await computeSha256Base64(textBytes),
                    }],
                });

                if (presignRes.objects.length === 0) throw new Error(t("errors.failed_presigned_upload"));

                const uploadObj = presignRes.objects[0];
                const imageObjectIds: string[] = [];
                const entryKey = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_KEYBYTES);
                const entryKeyWrapped = await wrapEntryKey(
                    masterKey,
                    entryKey,
                    entryKeyAad(userId, uploadObj.object_id, imageObjectIds),
                );
                const textCipher = await encryptEntryPayload(
                    entryKey,
                    textBytes,
                    entryPayloadAad(userId, uploadObj.object_id, "text_json"),
                );
                await api.uploadToS3(uploadObj.upload_url, uploadObj.headers, new TextEncoder().encode(JSON.stringify(textCipher)));
                await api.commitObjects(presignRes.upload_batch_id, [uploadObj.object_id]);

                const manifest = { text_object_id: uploadObj.object_id, image_object_ids: imageObjectIds };
                const manifestCipher = await encryptEntryPayload(
                    entryKey,
                    new TextEncoder().encode(JSON.stringify(manifest)),
                    entryManifestAad(userId, uploadObj.object_id, imageObjectIds),
                );

                await api.createEntry({
                    title: parsed.title, starred: false, occurred_on: parsed.date, visibility: "private",
                    tags: importTags,
                    entry_key_wrapped_by_master: entryKeyWrapped, payload_manifest_cipher: manifestCipher,
                    payload_objects: { text_object_id: uploadObj.object_id, image_object_ids: [] },
                });

                return { fileName: file.name, status: "success", title: parsed.title };
            } else {
                const textPayload = JSON.stringify({ content });
                const presignRes = await api.presignUpload({
                    purpose: "entry_payload",
                    items: [{
                        kind: "text_json", content_type: "application/json",
                        byte_size: textPayload.length,
                        checksum_sha256_b64: await computeSha256Base64(new TextEncoder().encode(textPayload)),
                    }],
                });

                if (presignRes.objects.length === 0) throw new Error(t("errors.failed_presigned_upload"));

                const uploadObj = presignRes.objects[0];
                await api.uploadToS3(uploadObj.upload_url, uploadObj.headers, new TextEncoder().encode(textPayload));
                await api.commitObjects(presignRes.upload_batch_id, [uploadObj.object_id]);

                await api.createEntry({
                    title: parsed.title, starred: false, occurred_on: parsed.date, visibility: "public",
                    tags: importTags,
                    payload_objects: { text_object_id: uploadObj.object_id, image_object_ids: [] },
                });

                return { fileName: file.name, status: "success", title: parsed.title };
            }
        } catch (err) {
            return { fileName: file.name, status: "error", title: file.name, message: err instanceof Error ? err.message : t("errors.unknown") };
        }
    }, [masterKey, userId, importTags, t]);

    const startImport = useCallback(async () => {
        if (files.length === 0) return;

        setImporting(true);
        setStatus("importing");
        setProgress({ current: 0, total: files.length });
        setResults([]);

        const resultsList: ImportResult[] = new Array(files.length);
        const CONCURRENCY = 5; // Process 5 files at a time

        for (let batchStart = 0; batchStart < files.length; batchStart += CONCURRENCY) {
            const batchEnd = Math.min(batchStart + CONCURRENCY, files.length);
            const batch = files.slice(batchStart, batchEnd);

            // Process batch in parallel
            const batchResults = await Promise.all(
                batch.map((file) => importSingleFile(file))
            );

            // Store results and update progress
            for (let j = 0; j < batchResults.length; j++) {
                resultsList[batchStart + j] = batchResults[j];
                setProgress({ current: batchStart + j + 1, total: files.length });
            }
        }

        setResults(resultsList);
        setImporting(false);
        setStatus("done");
    }, [files, importSingleFile]);

    const handleReset = useCallback(() => {
        setFiles([]);
        setResults([]);
        setTagsInput("");
        setStatus("select");
        if (fileInputRef.current) {
            fileInputRef.current.value = "";
        }
    }, []);

    const handleClose = useCallback(() => {
        handleReset();
        onClose();
    }, [handleReset, onClose]);

    if (!open) return null;

    const successCount = results.filter((r) => r.status === "success").length;
    const errorCount = results.filter((r) => r.status === "error").length;

    return (
        <div data-testid="bulk-import-modal" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
            <div className="bg-white dark:bg-zinc-900 rounded-2xl p-6 max-w-lg w-full mx-4 shadow-2xl psychedelic-border max-h-[90vh] overflow-y-auto">
                {/* Header */}
                <div className="flex items-center justify-between mb-6">
                    <div className="flex items-center gap-2">
                        <Upload className="h-5 w-5 text-purple-500" />
                        <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                            {t("diary.import.title")}
                        </h2>
                    </div>
                    <button
                        onClick={handleClose}
                        data-testid="bulk-import-close-icon-button"
                        className="p-1 rounded-lg text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                        aria-label={t("common.close")}
                    >
                        <X className="h-5 w-5" />
                    </button>
                </div>

                {status === "select" && (
                    <div className="space-y-4">
                        <div
                            data-testid="bulk-import-dropzone"
                            onDragOver={handleDragOver}
                            onDragLeave={handleDragLeave}
                            onDrop={handleDrop}
                            className={`border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors ${dragOver
                                ? "border-purple-500 bg-purple-50 dark:bg-purple-900/20"
                                : "border-purple-300 dark:border-purple-600 hover:border-purple-500 dark:hover:border-purple-400"
                                }`}
                            onClick={() => fileInputRef.current?.click()}
                        >
                            <Upload className="h-10 w-10 text-purple-400 mx-auto mb-3" />
                            <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-1">
                                {t("diary.import.select_hint")}
                            </p>
                            <p className="text-xs text-zinc-400 dark:text-zinc-500">
                                {t("diary.import.file_hint")}
                            </p>
                            <input
                                ref={fileInputRef}
                                data-testid="bulk-import-file-input"
                                type="file"
                                multiple
                                accept=".txt"
                                onChange={handleFileSelect}
                                className="hidden"
                            />
                        </div>

                        <div>
                            <label htmlFor="bulk-import-tags" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                                {t("diary.import.tags")}
                            </label>
                            <input
                                id="bulk-import-tags"
                                data-testid="bulk-import-tags-input"
                                type="text"
                                value={tagsInput}
                                onChange={(event) => setTagsInput(event.target.value)}
                                placeholder={t("diary.tags.placeholder")}
                                className="w-full rounded-xl border border-purple-200 bg-white px-4 py-2.5 text-sm text-zinc-900 focus:outline-none focus:ring-2 focus:ring-purple-400 dark:border-purple-800 dark:bg-zinc-900 dark:text-zinc-100"
                            />
                        </div>

                        {files.length > 0 && (
                            <div className="space-y-2">
                                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                                    {t("diary.import.selected_files", { count: files.length })}
                                </p>
                                <div className="max-h-32 overflow-y-auto space-y-1">
                                    {files.map((f, i) => {
                                        const parsed = parseDateFromFilename(f.name);
                                        return (
                                            <div key={i} className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                                                <FileText className="h-4 w-4 flex-shrink-0" />
                                                <span className="truncate">{f.name}</span>
                                                {parsed && (
                                                    <span className="text-xs text-purple-500 flex-shrink-0">
                                                        → {parsed.title}
                                                    </span>
                                                )}
                                                {!parsed && (
                                                    <span className="text-xs text-red-500 flex-shrink-0">
                                                        ({t("diary.import.invalid_filename")})
                                                    </span>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        )}

                        <div className="flex justify-end gap-2">
                            <Button variant="ghost" data-testid="bulk-import-cancel-button" onClick={handleClose}>
                                {t("common.cancel")}
                            </Button>
                            <Button
                                variant="primary"
                                data-testid="bulk-import-start-button"
                                onClick={startImport}
                                disabled={files.length === 0 || importing}
                                leftIcon={<Upload className="h-4 w-4" />}
                            >
                                {t("diary.import.start", { count: files.length })}
                            </Button>
                        </div>
                    </div>
                )}

                {status === "importing" && (
                    <div className="text-center space-y-4">
                        <Loader2 className="h-10 w-10 animate-spin text-purple-500 mx-auto" />
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                            {t("diary.import.progress", { current: progress.current, total: progress.total })}
                        </p>
                        <div className="w-full bg-zinc-200 dark:bg-zinc-700 rounded-full h-2">
                            <div
                                className="bg-purple-500 h-2 rounded-full transition-all duration-300"
                                style={{
                                    width: `${Math.round((progress.current / progress.total) * 100)}%`,
                                }}
                            />
                        </div>
                    </div>
                )}

                {status === "done" && (
                    <div className="space-y-4">
                        {/* Summary */}
                        <div className="flex items-center justify-center gap-6 py-3">
                            <div className="text-center">
                                <CheckCircle className="h-8 w-8 text-green-500 mx-auto mb-1" />
                                <p className="text-sm font-medium text-green-600 dark:text-green-400">
                                    {successCount} {t("diary.import.success")}
                                </p>
                            </div>
                            {errorCount > 0 && (
                                <div className="text-center">
                                    <AlertCircle className="h-8 w-8 text-red-500 mx-auto mb-1" />
                                    <p className="text-sm font-medium text-red-600 dark:text-red-400">
                                        {errorCount} {t("diary.import.failed")}
                                    </p>
                                </div>
                            )}
                        </div>

                        {/* Detailed results */}
                        {results.length > 0 && (
                            <div className="max-h-48 overflow-y-auto space-y-1 border border-zinc-200 dark:border-zinc-700 rounded-xl p-2">
                                {results.map((r, i) => (
                                    <div
                                        key={i}
                                        className={`flex items-center gap-2 text-sm p-2 rounded-lg ${r.status === "success"
                                            ? "text-green-700 dark:text-green-300 bg-green-50 dark:bg-green-900/20"
                                            : "text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-900/20"
                                            }`}
                                    >
                                        {r.status === "success" ? (
                                            <CheckCircle className="h-4 w-4 flex-shrink-0" />
                                        ) : (
                                            <AlertCircle className="h-4 w-4 flex-shrink-0" />
                                        )}
                                        <span className="truncate font-medium">{r.title}</span>
                                        {r.status === "error" && r.message && (
                                            <span className="text-xs truncate flex-shrink-0 ml-auto">
                                                {r.message}
                                            </span>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}

                        <div className="flex justify-end gap-2">
                            <Button variant="ghost" data-testid="bulk-import-done-close-button" onClick={handleClose}>
                                {t("common.close")}
                            </Button>
                            <Button variant="secondary" data-testid="bulk-import-import-more-button" onClick={handleReset}>
                                {t("diary.import.import_more")}
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
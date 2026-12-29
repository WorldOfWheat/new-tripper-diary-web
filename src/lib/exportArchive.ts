import JSZip from "jszip";
import { api } from "./api";
import { t } from "./i18n";
import type { CipherEnvelope } from "./crypto/types";
import { unwrapEntryKey, decryptEntryPayload } from "./crypto/entries";
import { entryKeyAad, entryManifestAad, entryPayloadAad } from "./crypto/aad";
import type { ApiEntrySummary } from "./api";

export interface ExportProgress {
    current: number;
    total: number;
    message: string;
}

export type OnProgress = (progress: ExportProgress) => void;

/**
 * Fetches ALL entries for the current user via cursor-based pagination.
 * The server only returns the authenticated user's own entries, so
 * friends' entries are excluded automatically.
 */
async function fetchAllOwnEntries(): Promise<ApiEntrySummary[]> {
    const allEntries: ApiEntrySummary[] = [];
    let cursor: string | null = null;
    const PAGE_SIZE = 100;

    for (let page = 0; ; page++) {
        const res = await api.getEntries({
            limit: PAGE_SIZE,
            sort: "occurred_on_desc",
            cursor,
        });
        const batch = res.entries || [];
        allEntries.push(...batch);

        // If fewer entries returned than page size, we're done
        if (batch.length < PAGE_SIZE) break;

        cursor = res.next_cursor ?? null;
        if (!cursor) break;
    }

    return allEntries;
}

/**
 * Exports all of the current user's diary entries as a ZIP archive containing:
 * - Each entry's text as a .txt file
 * - Each entry's images as original-image files
 *
 * Returns a Blob of the generated ZIP file.
 */
export async function exportAllEntriesAsZip(
    masterKey: Uint8Array | null,
    onProgress?: OnProgress,
    userId?: string | null,
): Promise<Blob> {
    // 1. Fetch ALL entry summaries via cursor-based pagination
    onProgress?.({ current: 0, total: 0, message: t("diary.export_fetching") });
    const entries = await fetchAllOwnEntries();

    if (entries.length === 0) {
        throw new Error(t("diary.export_no_entries"));
    }

    const zip = new JSZip();
    let processed = 0;
    const total = entries.length;

    for (const summary of entries) {
        processed++;
        onProgress?.({
            current: processed,
            total,
            message: t("diary.export_processing", {
                title: summary.title || t("common.untitled"),
            }),
        });

        // 2. Fetch full detail for each entry
        const entry = await api.getEntry(summary.entry_id);

        // Compute a safe filename slug from the title
        const dateStr = (entry.occurred_on || entry.created_at).slice(0, 10);
        const titleSlug = sanitizeFilename(summary.title || "Untitled");
        const entryFolder = zip.folder(`${dateStr}_${titleSlug}_${summary.entry_id.slice(0, 8)}`);
        if (!entryFolder) continue;

        entryFolder.file(
            "metadata.json",
            JSON.stringify(
                {
                    entry_id: summary.entry_id,
                    title: entry.title,
                    occurred_on: entry.occurred_on,
                    visibility: entry.visibility,
                    tags: entry.tags ?? summary.tags ?? [],
                    word_count: entry.word_count ?? summary.word_count ?? 0,
                },
                null,
                2,
            ),
            { unixPermissions: "644" },
        );

        // 3. Try to decrypt the entry content
        let entryKey: Uint8Array | null = null;
        const isEncrypted = entry.entry_key_wrapped_by_master != null;
        const hasManifest = entry.payload_manifest_cipher != null;
        const ownerId = entry.owner?.user_id || entry.user_id || userId || "";
        const objects = entry.payload_objects;
        const entryAad = ownerId
            ? entryKeyAad(ownerId, objects.text_object_id, objects.image_object_ids)
            : null;
        const manifestAad = ownerId
            ? entryManifestAad(ownerId, objects.text_object_id, objects.image_object_ids)
            : null;

        if (isEncrypted && hasManifest && masterKey && ownerId && entryAad) {
            try {
                entryKey = await unwrapEntryKey(
                    masterKey,
                    entry.entry_key_wrapped_by_master as CipherEnvelope,
                    entryAad,
                );
            } catch {
                // Master key didn't work – try friend decryption
                try {
                    const { decryptEntryKeyFromFriend } = await import("@/lib/crypto/friends");
                    if (ownerId && userId) {
                        entryKey = await decryptEntryKeyFromFriend(
                            ownerId,
                            userId,
                            entry.entry_id,
                            entry.entry_key_wrapped_by_master as CipherEnvelope,
                        );
                    }
                } catch {
                    // Friend decryption also failed
                }
            }
        }

        // 4. Extract / decrypt text content
        if (entryKey && hasManifest && ownerId && manifestAad) {
            try {
                const manifestDecrypted = await decryptEntryPayload(
                    entryKey,
                    entry.payload_manifest_cipher as CipherEnvelope,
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
                        const textContent = new TextDecoder().decode(textDecrypted);
                        entryFolder.file("content.txt", textContent, { unixPermissions: "644" });
                    }
                }
            } catch (err) {
                console.error(`Failed to decrypt text for entry ${summary.entry_id}:`, err);
                entryFolder.file("content.txt", t("diary.export_content_decryption_failed"), { unixPermissions: "644" });
            }
        } else if (entry.payload_objects?.text_object_id) {
            // Public/unencrypted entry
            try {
                const downloadRes = await api.presignDownload([entry.payload_objects.text_object_id]);
                if (downloadRes.downloads.length > 0) {
                    const textResp = await fetch(downloadRes.downloads[0].download_url);
                    if (textResp.ok) {
                        const textJson = await textResp.json();
                        const textContent = textJson.content || textJson.ciphertext_b64 || JSON.stringify(textJson);
                        entryFolder.file("content.txt", textContent, { unixPermissions: "644" });
                    }
                }
            } catch (err) {
                console.error(`Failed to load text for public entry ${summary.entry_id}:`, err);
                entryFolder.file("content.txt", t("diary.export_content_load_failed"), { unixPermissions: "644" });
            }
        } else {
            entryFolder.file("content.txt", t("diary.export_no_content"), { unixPermissions: "644" });
        }

        // 5. Extract / decrypt images
        const imageIds = entry.payload_objects?.image_object_ids || [];
        if (imageIds.length > 0) {
            try {
                const imageDownloadRes = await api.presignDownload(imageIds);
                for (let i = 0; i < imageDownloadRes.downloads.length; i++) {
                    const download = imageDownloadRes.downloads[i];
                    const imgResp = await fetch(download.download_url);
                    if (imgResp.ok) {
                        let imageBytes: Uint8Array;
                        if (entryKey && ownerId) {
                            const imgCipherEnvelope: CipherEnvelope = await imgResp.json();
                            const objectId = download.object_id || imageIds[i];
                            const decrypted = await decryptEntryPayload(
                                entryKey,
                                imgCipherEnvelope,
                                entryPayloadAad(ownerId, objectId, "image"),
                            );
                            imageBytes = new Uint8Array(decrypted);
                        } else {
                            const blob = await imgResp.blob();
                            imageBytes = new Uint8Array(await blob.arrayBuffer());
                        }

                        // Detect extension from the content type, or use .png as fallback
                        const contentType = download.download_url.includes(".jpg") ? "jpg" : "png";
                        entryFolder.file(`image_${i + 1}.${contentType}`, imageBytes, {
                            unixPermissions: "644",
                        });
                    }
                }
            } catch (err) {
                console.error(`Failed to load images for entry ${summary.entry_id}:`, err);
            }
        }
    }

    // 6. Generate the ZIP blob
    onProgress?.({ current: total, total, message: t("diary.export_generating") });
    const blob = await zip.generateAsync({ type: "blob" });
    return blob;
}

/**
 * Triggers a browser download of a Blob.
 */
export function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

function sanitizeFilename(name: string): string {
    return name
        .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
        .replace(/\s+/g, "_")
        .replace(/_+/g, "_")
        .replace(/^_|_$/g, "")
        .slice(0, 64) || "untitled";
}
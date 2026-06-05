"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Upload, Star, Trash2, X } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";

const DRAFT_KEY = "tripper_diary_draft";

interface Draft {
    title: string;
    content: string;
    date: string;
    starred: boolean;
    savedAt: string;
}

function EditorContent() {
    const { t } = useTranslation();
    const router = useRouter();
    const { state } = useAuth();
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [title, setTitle] = useState("");
    const [content, setContent] = useState("");
    const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
    const [starred, setStarred] = useState(false);
    const [images, setImages] = useState<{ name: string; url: string }[]>([]);
    const [saving, setSaving] = useState(false);
    const [draftSaved, setDraftSaved] = useState(false);
    const [exitConfirmOpen, setExitConfirmOpen] = useState(false);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [dragOver, setDragOver] = useState(false);
    const [pendingNavigation, setPendingNavigation] = useState<string | null>(null);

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
        }
    }, [state.stage, router]);

    const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;
    const charCount = content.length;

    const handleSave = async () => {
        setSaving(true);
        try {
            localStorage.removeItem(DRAFT_KEY);
            router.push("/diary");
        } catch {
            // handle error
        } finally {
            setSaving(false);
        }
    };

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
            setImages((prev) => [...prev, { name: file.name, url }]);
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
                                    <img src={img.url} alt={img.name} className="w-full h-32 object-cover" />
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
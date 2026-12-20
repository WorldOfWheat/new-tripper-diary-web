"use client";

import { Shield, Check, X } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
import { useTranslation } from "@/lib/i18n";

interface VerifyFriendModalProps {
    open: boolean;
    displayName: string;
    words: string[];
    loading: boolean;
    readonly?: boolean;
    identityChanged?: boolean;
    oldFingerprint?: string;
    newFingerprint?: string;
    onConfirm: () => void;
    onCancel: () => void;
}

export function VerifyFriendModal({
    open,
    displayName,
    words,
    loading,
    readonly = false,
    identityChanged = false,
    oldFingerprint,
    newFingerprint,
    onConfirm,
    onCancel,
}: VerifyFriendModalProps) {
    const { t } = useTranslation();

    if (!open) return null;

    return (
        <div data-testid="verify-friend-modal" className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="relative w-full max-w-lg mx-4 bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl psychedelic-border">
                {/* Header */}
                <div className="flex items-center justify-between p-5 border-b border-purple-100 dark:border-purple-800/50">
                    <div className="flex items-center gap-2">
                        <Shield className="h-5 w-5 text-purple-500" />
                        <h2 className="text-lg font-bold psychedelic-text">
                            {identityChanged
                                ? t("friends.identity_changed_title")
                                : readonly
                                    ? t("friends.verify_title_view")
                                    : t("friends.verify_title")}
                        </h2>
                    </div>
                </div>

                {/* Content */}
                <div className="p-5 space-y-4">
                    {identityChanged ? (
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                            {t("friends.identity_changed_desc", { name: displayName })}
                        </p>
                    ) : readonly ? (
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                            {t("friends.verify_readonly_desc", { name: displayName })}
                        </p>
                    ) : (
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                            {t("friends.verify_desc", { name: displayName })}
                        </p>
                    )}

                    {identityChanged && (
                        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700/30 rounded-xl p-3 space-y-1">
                            <div className="text-xs font-mono text-red-700 dark:text-red-400 break-all">
                                {t("friends.identity_changed_old")}: {oldFingerprint || "—"}
                            </div>
                            <div className="text-xs font-mono text-red-700 dark:text-red-400 break-all">
                                {t("friends.identity_changed_new")}: {newFingerprint || "—"}
                            </div>
                        </div>
                    )}

                    {/* Verification Words Display */}
                    <div className="bg-purple-50 dark:bg-purple-900/20 rounded-xl p-5">
                        <div className="grid grid-cols-2 gap-3">
                            {words.map((word, index) => (
                                <div
                                    key={index}
                                    data-testid={`verify-friend-word-${index}`}
                                    className="flex items-center gap-2 bg-white dark:bg-zinc-800 rounded-lg px-3 py-2 border border-purple-200 dark:border-purple-700/50"
                                >
                                    <span className="text-xs font-mono text-purple-400 dark:text-purple-500 w-4 text-right">
                                        {index + 1}
                                    </span>
                                    <span className="font-semibold text-zinc-800 dark:text-zinc-200">
                                        {word}
                                    </span>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div
                        className={
                            identityChanged
                                ? "bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-700/30 rounded-xl p-3"
                                : "bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/30 rounded-xl p-3"
                        }
                    >
                        <p
                            className={
                                identityChanged
                                    ? "text-xs text-red-700 dark:text-red-400"
                                    : "text-xs text-amber-700 dark:text-amber-400"
                            }
                        >
                            {identityChanged
                                ? t("friends.identity_changed_warning")
                                : t("friends.verify_warning")}
                        </p>
                    </div>
                </div>

                {/* Footer */}
                <div className="flex justify-end gap-3 p-5 border-t border-purple-100 dark:border-purple-800/50">
                    {readonly ? (
                        <Button
                            variant="primary"
                            data-testid="verify-friend-done-button"
                            onClick={onConfirm}
                            leftIcon={<Check className="h-4 w-4" />}
                        >
                            {t("friends.verify_done")}
                        </Button>
                    ) : (
                        <>
                            <Button
                                variant="ghost"
                                data-testid="verify-friend-cancel-button"
                                onClick={onCancel}
                                disabled={loading}
                                leftIcon={<X className="h-4 w-4" />}
                            >
                                {t("friends.verify_cancel")}
                            </Button>
                            <Button
                                variant="primary"
                                data-testid="verify-friend-confirm-button"
                                onClick={onConfirm}
                                loading={loading}
                                leftIcon={<Check className="h-4 w-4" />}
                            >
                                {identityChanged
                                    ? t("friends.identity_changed_trust")
                                    : t("friends.verify_confirm")}
                            </Button>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

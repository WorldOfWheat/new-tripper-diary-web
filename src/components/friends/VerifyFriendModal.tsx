"use client";

import { Shield, Check, X } from "lucide-react";
import { Button } from "@/components/ui/Button";

interface VerifyFriendModalProps {
    open: boolean;
    displayName: string;
    words: string[];
    loading: boolean;
    readonly?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}

export function VerifyFriendModal({
    open,
    displayName,
    words,
    loading,
    readonly = false,
    onConfirm,
    onCancel,
}: VerifyFriendModalProps) {
    if (!open) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
            <div className="relative w-full max-w-lg mx-4 bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl psychedelic-border">
                {/* Header */}
                <div className="flex items-center justify-between p-5 border-b border-purple-100 dark:border-purple-800/50">
                    <div className="flex items-center gap-2">
                        <Shield className="h-5 w-5 text-purple-500" />
                        <h2 className="text-lg font-bold psychedelic-text">
                            {readonly ? "Security Code" : "Verify Identity"}
                        </h2>
                    </div>
                </div>

                {/* Content */}
                <div className="p-5 space-y-4">
                    {readonly ? (
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                            Show these words to <strong className="text-zinc-900 dark:text-zinc-100">{displayName}</strong> and ask
                            them to verify their security code matches. You can also check this in person or over a phone call.
                        </p>
                    ) : (
                        <p className="text-sm text-zinc-600 dark:text-zinc-400">
                            Ask <strong className="text-zinc-900 dark:text-zinc-100">{displayName}</strong> to read these words aloud
                            and confirm they match what you see. This ensures the connection is secure and no one is eavesdropping.
                        </p>
                    )}

                    {/* Verification Words Display */}
                    <div className="bg-purple-50 dark:bg-purple-900/20 rounded-xl p-5">
                        <div className="grid grid-cols-2 gap-3">
                            {words.map((word, index) => (
                                <div
                                    key={index}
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

                    <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/30 rounded-xl p-3">
                        <p className="text-xs text-amber-700 dark:text-amber-400">
                            ⚠ Only proceed if the words match. If they don't match, the server may have tampered with the keys —{" "}
                            do not continue and report this as a security concern.
                        </p>
                    </div>
                </div>

                {/* Footer */}
                <div className="flex justify-end gap-3 p-5 border-t border-purple-100 dark:border-purple-800/50">
                    {readonly ? (
                        <Button
                            variant="primary"
                            onClick={onCancel}
                            leftIcon={<Check className="h-4 w-4" />}
                        >
                            Done
                        </Button>
                    ) : (
                        <>
                            <Button
                                variant="ghost"
                                onClick={onCancel}
                                disabled={loading}
                                leftIcon={<X className="h-4 w-4" />}
                            >
                                Cancel
                            </Button>
                            <Button
                                variant="primary"
                                onClick={onConfirm}
                                loading={loading}
                                leftIcon={<Check className="h-4 w-4" />}
                            >
                                Words Match — Confirm
                            </Button>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}

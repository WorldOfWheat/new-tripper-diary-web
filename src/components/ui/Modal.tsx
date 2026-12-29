"use client";

import React, { useEffect, useRef } from "react";
import { X } from "@/components/ui/icons";
import { Button } from "./Button";
import { useTranslation } from "@/lib/i18n";

interface ModalProps {
    open: boolean;
    onClose: () => void;
    title?: string;
    children: React.ReactNode;
    footer?: React.ReactNode;
    testId?: string;
}

export function Modal({ open, onClose, title, children, footer, testId = "modal" }: ModalProps) {
    const { t } = useTranslation();
    const overlayRef = useRef<HTMLDivElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const previousFocusRef = useRef<HTMLElement | null>(null);
    const hasOpenedRef = useRef(false);

    useEffect(() => {
        if (!open) {
            hasOpenedRef.current = false;
            return;
        }
        if (hasOpenedRef.current) return; // Already focused on initial open
        hasOpenedRef.current = true;

        // Save current focus
        previousFocusRef.current = document.activeElement as HTMLElement;
        // Focus the dialog
        const timer = setTimeout(() => {
            contentRef.current?.focus();
        }, 50);

        const handleKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") {
                onClose();
                previousFocusRef.current?.focus();
            }
            // Trap focus
            if (e.key === "Tab" && contentRef.current) {
                const focusable = contentRef.current.querySelectorAll<HTMLElement>(
                    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
                );
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (e.shiftKey && document.activeElement === first) {
                    e.preventDefault();
                    last?.focus();
                } else if (!e.shiftKey && document.activeElement === last) {
                    e.preventDefault();
                    first?.focus();
                }
            }
        };
        document.addEventListener("keydown", handleKey);
        document.body.style.overflow = "hidden";
        return () => {
            clearTimeout(timer);
            document.removeEventListener("keydown", handleKey);
            document.body.style.overflow = "";
            previousFocusRef.current?.focus();
        };
    }, [open, onClose]);

    if (!open) return null;

    return (
        <div
            ref={overlayRef}
            data-testid={`${testId}-overlay`}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
            onClick={(e) => { if (e.target === overlayRef.current) { onClose(); previousFocusRef.current?.focus(); } }}
            role="dialog"
            aria-modal="true"
            aria-label={title || t("common.dialog")}
            aria-labelledby={title ? "modal-title" : undefined}
        >
            <div
                ref={contentRef}
                data-testid={`${testId}-content`}
                tabIndex={-1}
                className="relative w-full max-w-md mx-4 bg-white dark:bg-zinc-900 rounded-2xl shadow-2xl psychedelic-border animate-in zoom-in-95 duration-200 outline-none"
            >
                {title && (
                    <div className="flex items-center justify-between p-5 border-b border-purple-100 dark:border-purple-800/50">
                        <h2 id="modal-title" className="text-lg font-bold psychedelic-text">{title}</h2>
                        <button
                            onClick={() => { onClose(); previousFocusRef.current?.focus(); }}
                            data-testid={`${testId}-close-button`}
                            className="p-1 rounded-lg text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                            aria-label={t("common.close_dialog")}
                        >
                            <X className="h-5 w-5" aria-hidden="true" />
                        </button>
                    </div>
                )}
                <div className="p-5">{children}</div>
                {footer && (
                    <div className="flex justify-end gap-3 p-5 border-t border-purple-100 dark:border-purple-800/50">
                        {footer}
                    </div>
                )}
            </div>
        </div>
    );
}

export function ConfirmModal({
    open,
    onClose,
    onConfirm,
    title,
    message,
    confirmLabel,
    loading,
    testId = "confirm-modal",
}: {
    open: boolean;
    onClose: () => void;
    onConfirm: () => void;
    title: string;
    message: string;
    confirmLabel?: string;
    loading?: boolean;
    testId?: string;
}) {
    const { t } = useTranslation();
    return (
        <Modal
            open={open}
            onClose={onClose}
            title={title}
            testId={testId}
            footer={
                <>
                    <Button variant="ghost" data-testid={`${testId}-cancel-button`} onClick={onClose} disabled={loading}>
                        {t("common.cancel")}
                    </Button>
                    <Button variant="danger" data-testid={`${testId}-confirm-button`} onClick={onConfirm} loading={loading}>
                        {confirmLabel || t("common.confirm")}
                    </Button>
                </>
            }
        >
            <p className="text-zinc-600 dark:text-zinc-400">{message}</p>
        </Modal>
    );
}
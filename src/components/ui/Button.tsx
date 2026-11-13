"use client";

import React, { forwardRef, useState } from "react";
import { clsx } from "clsx";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: "primary" | "secondary" | "danger" | "ghost" | "outline";
    size?: "sm" | "md" | "lg";
    loading?: boolean;
    leftIcon?: React.ReactNode;
    rightIcon?: React.ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
    (
        {
            variant = "primary",
            size = "md",
            loading = false,
            disabled,
            className,
            children,
            leftIcon,
            rightIcon,
            onClick,
            ...props
        },
        ref
    ) => {
        const [animating, setAnimating] = useState(false);

        const base =
            "inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-purple-400 disabled:opacity-50 disabled:cursor-not-allowed";

        const sizes = {
            // min-h-11 (44px) on mobile keeps small buttons tappable;
            // sm:min-h-0 restores the compact height on larger screens.
            sm: "px-3 py-1.5 text-sm min-h-11 sm:min-h-0",
            md: "px-5 py-2.5 text-base min-h-11 sm:min-h-0",
            lg: "px-7 py-3 text-lg",
        };

        const variants = {
            primary:
                "psychedelic-btn",
            secondary:
                "bg-zinc-200 dark:bg-zinc-700 text-zinc-900 dark:text-zinc-100 hover:bg-zinc-300 dark:hover:bg-zinc-600 border border-purple-200 dark:border-purple-800",
            danger:
                "bg-gradient-to-r from-red-600 to-pink-600 text-white shadow-lg hover:shadow-xl hover:scale-[1.02] active:scale-[0.98]",
            ghost:
                "bg-transparent text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800",
            outline:
                "bg-transparent text-purple-600 dark:text-purple-400 border-2 border-purple-500 hover:bg-purple-50 dark:hover:bg-purple-900/20 hover:shadow-lg transition-all duration-200",
        };

        const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
            if (disabled || loading) return;
            setAnimating(true);
            onClick?.(e);
            setTimeout(() => setAnimating(false), 300);
        };

        return (
            <button
                ref={ref}
                disabled={disabled || loading}
                className={clsx(base, sizes[size], variants[variant], animating && "animate-pulse", className)}
                onClick={handleClick}
                aria-busy={loading}
                {...props}
            >
                {loading ? (
                    <SpinnerIcon className="h-4 w-4 animate-spin" />
                ) : (
                    leftIcon
                )}
                {children}
                {!loading && rightIcon}
            </button>
        );
    }
);

Button.displayName = "Button";

function SpinnerIcon({ className }: { className?: string }) {
    return (
        <svg
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            aria-hidden="true"
        >
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
        </svg>
    );
}
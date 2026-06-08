"use client";

import React from "react";

interface SpinnerProps {
    size?: number;
    className?: string;
}

/**
 * Psychedelic loading spinner — rotating multi-colored rings.
 */
export function PsychedelicSpinner({ size = 40, className = "" }: SpinnerProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 50 50"
            className={className}
            aria-hidden="true"
        >
            <defs>
                <linearGradient id="spinGrad1" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#7c3aed" />
                    <stop offset="100%" stopColor="#ec4899" />
                </linearGradient>
                <linearGradient id="spinGrad2" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#ec4899" />
                    <stop offset="100%" stopColor="#f97316" />
                </linearGradient>
                <linearGradient id="spinGrad3" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#f97316" />
                    <stop offset="100%" stopColor="#7c3aed" />
                </linearGradient>
            </defs>

            {/* Outer ring */}
            <circle
                cx="25" cy="25" r="22"
                fill="none"
                stroke="url(#spinGrad1)"
                strokeWidth="3"
                strokeLinecap="round"
            >
                <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from="0 25 25"
                    to="360 25 25"
                    dur="1.2s"
                    repeatCount="indefinite"
                />
                <animate
                    attributeName="stroke-dasharray"
                    values="20 120;60 80;120 20;60 80;20 120"
                    dur="1.2s"
                    repeatCount="indefinite"
                />
            </circle>

            {/* Middle ring (counter-rotate, offset start) */}
            <circle
                cx="25" cy="25" r="16"
                fill="none"
                stroke="url(#spinGrad2)"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray="15 85"
            >
                <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from="360 25 25"
                    to="0 25 25"
                    dur="0.9s"
                    repeatCount="indefinite"
                />
                <animate
                    attributeName="stroke-dasharray"
                    values="15 85;45 55;85 15;45 55;15 85"
                    dur="0.9s"
                    repeatCount="indefinite"
                />
            </circle>

            {/* Inner ring */}
            <circle
                cx="25" cy="25" r="9"
                fill="none"
                stroke="url(#spinGrad3)"
                strokeWidth="2"
                strokeLinecap="round"
            >
                <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from="0 25 25"
                    to="360 25 25"
                    dur="0.6s"
                    repeatCount="indefinite"
                />
                <animate
                    attributeName="stroke-dasharray"
                    values="8 48;28 28;48 8;28 28;8 48"
                    dur="0.6s"
                    repeatCount="indefinite"
                />
            </circle>
        </svg>
    );
}
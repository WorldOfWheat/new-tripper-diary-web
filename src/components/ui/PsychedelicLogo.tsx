"use client";

import React from "react";

interface LogoProps {
    size?: number;
    className?: string;
}

/**
 * Psychedelic SVG logo — concentric circles with rotating gradient,
 * pulsing glow, and orbiting rings.
 */
export function PsychedelicLogo({ size = 48, className = "" }: LogoProps) {
    return (
        <svg
            width={size}
            height={size}
            viewBox="0 0 100 100"
            className={className}
            aria-hidden="true"
        >
            <defs>
                <linearGradient id="logoGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#7c3aed">
                        <animate
                            attributeName="stop-color"
                            values="#7c3aed;#ec4899;#f97316;#7c3aed"
                            dur="6s"
                            repeatCount="indefinite"
                        />
                    </stop>
                    <stop offset="50%" stopColor="#ec4899">
                        <animate
                            attributeName="stop-color"
                            values="#ec4899;#f97316;#7c3aed;#ec4899"
                            dur="6s"
                            repeatCount="indefinite"
                        />
                    </stop>
                    <stop offset="100%" stopColor="#f97316">
                        <animate
                            attributeName="stop-color"
                            values="#f97316;#7c3aed;#ec4899;#f97316"
                            dur="6s"
                            repeatCount="indefinite"
                        />
                    </stop>
                </linearGradient>

                <radialGradient id="logoGlow" cx="50%" cy="50%" r="50%">
                    <stop offset="0%" stopColor="#a78bfa" stopOpacity="0.6" />
                    <stop offset="100%" stopColor="#a78bfa" stopOpacity="0" />
                </radialGradient>
            </defs>

            {/* Glow behind the logo */}
            <circle cx="50" cy="50" r="48" fill="url(#logoGlow)">
                <animate
                    attributeName="r"
                    values="45;50;45"
                    dur="3s"
                    repeatCount="indefinite"
                />
                <animate
                    attributeName="opacity"
                    values="0.5;1;0.5"
                    dur="3s"
                    repeatCount="indefinite"
                />
            </circle>

            {/* Outer ring */}
            <circle
                cx="50"
                cy="50"
                r="42"
                fill="none"
                stroke="url(#logoGrad)"
                strokeWidth="3"
                opacity="0.6"
            >
                <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from="0 50 50"
                    to="360 50 50"
                    dur="12s"
                    repeatCount="indefinite"
                />
            </circle>

            {/* Middle ring (counter-rotating) */}
            <circle
                cx="50"
                cy="50"
                r="34"
                fill="none"
                stroke="url(#logoGrad)"
                strokeWidth="2"
                strokeDasharray="8 6"
                opacity="0.5"
            >
                <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from="360 50 50"
                    to="0 50 50"
                    dur="8s"
                    repeatCount="indefinite"
                />
            </circle>

            {/* Inner ring */}
            <circle
                cx="50"
                cy="50"
                r="26"
                fill="none"
                stroke="url(#logoGrad)"
                strokeWidth="2.5"
                strokeDasharray="4 8"
                opacity="0.7"
            >
                <animateTransform
                    attributeName="transform"
                    type="rotate"
                    from="0 50 50"
                    to="360 50 50"
                    dur="6s"
                    repeatCount="indefinite"
                />
            </circle>

            {/* Center book icon (stylized) */}
            <g>
                <rect x="38" y="32" width="24" height="36" rx="3" fill="url(#logoGrad)" opacity="0.9">
                    <animate
                        attributeName="y"
                        values="31;33;31"
                        dur="4s"
                        repeatCount="indefinite"
                    />
                </rect>
                <line x1="50" y1="36" x2="50" y2="64" stroke="white" strokeWidth="1.5" opacity="0.8" />
                <line x1="42" y1="38" x2="42" y2="50" stroke="white" strokeWidth="1" opacity="0.5" />
                <line x1="58" y1="38" x2="58" y2="50" stroke="white" strokeWidth="1" opacity="0.5" />
            </g>
        </svg>
    );
}
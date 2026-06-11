"use client";

import React from "react";

interface BgProps {
    className?: string;
}

/**
 * Decorative psychedelic background shapes — floating gradient orbs
 * and geometric patterns that sit behind content.
 */
export function PsychedelicOrbs({ className = "" }: BgProps) {
    return (
        <div
            className={`pointer-events-none fixed inset-0 overflow-hidden -z-10 ${className}`}
            aria-hidden="true"
        >
            <svg
                className="absolute w-full h-full opacity-30 dark:opacity-20"
                viewBox="0 0 1440 900"
                preserveAspectRatio="xMidYMid slice"
                xmlns="http://www.w3.org/2000/svg"
            >
                <defs>
                    <radialGradient id="orb1" cx="30%" cy="20%" r="60%">
                        <stop offset="0%" stopColor="#7c3aed" stopOpacity="0.4" />
                        <stop offset="100%" stopColor="#7c3aed" stopOpacity="0" />
                    </radialGradient>
                    <radialGradient id="orb2" cx="80%" cy="40%" r="50%">
                        <stop offset="0%" stopColor="#ec4899" stopOpacity="0.3" />
                        <stop offset="100%" stopColor="#ec4899" stopOpacity="0" />
                    </radialGradient>
                    <radialGradient id="orb3" cx="50%" cy="80%" r="55%">
                        <stop offset="0%" stopColor="#f97316" stopOpacity="0.25" />
                        <stop offset="100%" stopColor="#f97316" stopOpacity="0" />
                    </radialGradient>
                    <radialGradient id="orb4" cx="70%" cy="70%" r="40%">
                        <stop offset="0%" stopColor="#a78bfa" stopOpacity="0.2" />
                        <stop offset="100%" stopColor="#a78bfa" stopOpacity="0" />
                    </radialGradient>
                </defs>

                {/* Floating gradient orbs */}
                <ellipse cx="400" cy="150" rx="500" ry="400" fill="url(#orb1)">
                    <animate
                        attributeName="cy"
                        values="150;200;150"
                        dur="12s"
                        repeatCount="indefinite"
                    />
                    <animate
                        attributeName="rx"
                        values="500;550;500"
                        dur="8s"
                        repeatCount="indefinite"
                    />
                </ellipse>

                <ellipse cx="1100" cy="300" rx="400" ry="350" fill="url(#orb2)">
                    <animate
                        attributeName="cy"
                        values="300;250;300"
                        dur="10s"
                        repeatCount="indefinite"
                    />
                    <animate
                        attributeName="rx"
                        values="400;450;400"
                        dur="7s"
                        repeatCount="indefinite"
                    />
                </ellipse>

                <ellipse cx="700" cy="700" rx="450" ry="300" fill="url(#orb3)">
                    <animate
                        attributeName="cy"
                        values="700;650;700"
                        dur="14s"
                        repeatCount="indefinite"
                    />
                    <animate
                        attributeName="rx"
                        values="450;500;450"
                        dur="9s"
                        repeatCount="indefinite"
                    />
                </ellipse>

                <ellipse cx="1000" cy="600" rx="350" ry="250" fill="url(#orb4)">
                    <animate
                        attributeName="cy"
                        values="600;560;600"
                        dur="11s"
                        repeatCount="indefinite"
                    />
                </ellipse>
            </svg>
        </div>
    );
}

/**
 * Full-page psychedelic background wrapper.
 * Add this as a wrapper around your page content.
 */
export function PsychedelicBackground({ children }: { children: React.ReactNode }) {
    return (
        <>
            <PsychedelicOrbs />
            {children}
        </>
    );
}
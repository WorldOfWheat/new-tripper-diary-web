"use client";

import React from "react";

interface BgProps {
    className?: string;
}

/**
 * Decorative psychedelic background shapes — floating gradient orbs
 * and geometric patterns that sit behind content.
 *
 * Uses CSS animations (GPU-friendly opacity + transform) instead of
 * SVG <animate> (CPU-only) for smooth scrolling on GPU-less machines.
 */
export function PsychedelicOrbs({ className = "" }: BgProps) {
    return (
        <div
            className={`pointer-events-none fixed inset-0 overflow-hidden -z-10 ${className}`}
            aria-hidden="true"
        >
            <div className="absolute w-full h-full opacity-30 dark:opacity-20">
                <div
                    className="orb orb-1"
                    style={{
                        position: "absolute",
                        width: "60%",
                        height: "50%",
                        left: "10%",
                        top: "5%",
                        borderRadius: "50%",
                        background: "radial-gradient(circle, rgba(124,58,237,0.4) 0%, transparent 70%)",
                        transform: "translateZ(0)",
                        willChange: "transform",
                    }}
                />
                <div
                    className="orb orb-2"
                    style={{
                        position: "absolute",
                        width: "50%",
                        height: "45%",
                        right: "5%",
                        top: "15%",
                        borderRadius: "50%",
                        background: "radial-gradient(circle, rgba(236,72,153,0.3) 0%, transparent 70%)",
                        transform: "translateZ(0)",
                        willChange: "transform",
                    }}
                />
                <div
                    className="orb orb-3"
                    style={{
                        position: "absolute",
                        width: "55%",
                        height: "40%",
                        left: "20%",
                        bottom: "10%",
                        borderRadius: "50%",
                        background: "radial-gradient(circle, rgba(249,115,22,0.25) 0%, transparent 70%)",
                        transform: "translateZ(0)",
                        willChange: "transform",
                    }}
                />
                <div
                    className="orb orb-4"
                    style={{
                        position: "absolute",
                        width: "40%",
                        height: "35%",
                        right: "15%",
                        bottom: "20%",
                        borderRadius: "50%",
                        background: "radial-gradient(circle, rgba(167,139,250,0.2) 0%, transparent 70%)",
                        transform: "translateZ(0)",
                        willChange: "transform",
                    }}
                />
            </div>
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
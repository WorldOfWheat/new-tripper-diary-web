"use client";

import { Shield, Key, Share2, Layers, User, Mail } from "@/components/ui/icons";
import { useTranslation } from "@/lib/i18n";

const FEATURES = [
    { icon: Shield, key: "about.feature.e2ee", descKey: "about.feature.e2ee_desc" },
    { icon: Key, key: "about.feature.master_key", descKey: "about.feature.master_key_desc" },
    { icon: Share2, key: "about.feature.secure_share", descKey: "about.feature.secure_share_desc" },
];

const TECH_STACK = [
    { name: "Next.js", descKey: "about.tech.nextjs" },
    { name: "Tailwind CSS", descKey: "about.tech.tailwind" },
    { name: "libsodium.js", descKey: "about.tech.libsodium" },
    { name: "Argon2id", descKey: "about.tech.argon2" },
    { name: "XChaCha20-Poly1305", descKey: "about.tech.xchacha" },
    { name: "Ed25519 / X25519", descKey: "about.tech.ed25519" },
    { name: "Signal Protocol", descKey: "about.tech.signal" },
    { name: "S3 Presigned URLs", descKey: "about.tech.s3" },
];

export default function AboutPage() {
    const { t } = useTranslation();

    return (
        <div id="main-content" data-testid="about-page" className="min-h-screen">
            <div className="psychedelic-bg text-white py-16">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 text-center">
                    <Layers className="h-16 w-16 mx-auto mb-4 text-white/80" />
                    <h1 className="text-4xl font-bold mb-4">{t("about.title")}</h1>
                    <p className="text-white/70 text-lg max-w-2xl mx-auto">{t("about.desc")}</p>
                </div>
            </div>

            <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
                {/* Features */}
                <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-8 text-center">{t("about.features")}</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-16">
                    {FEATURES.map((f, i) => {
                        const Icon = f.icon;
                        return (
                            <div key={i} data-testid={`about-feature-${i}`} className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border psychedelic-glow text-center hover:scale-[1.02] transition-all">
                                <div className="h-16 w-16 rounded-2xl psychedelic-bg flex items-center justify-center mx-auto mb-4">
                                    <Icon className="h-8 w-8 text-white" />
                                </div>
                                <h3 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 mb-2">{t(f.key)}</h3>
                                <p className="text-sm text-zinc-500 dark:text-zinc-400">{t(f.descKey)}</p>
                            </div>
                        );
                    })}
                </div>

                {/* Tech Stack */}
                <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-8 text-center">{t("about.tech")}</h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 mb-16">
                    {TECH_STACK.map((tech, i) => (
                        <div key={i} data-testid={`about-tech-${i}`} className="bg-white dark:bg-zinc-900 rounded-xl p-4 text-center psychedelic-border hover:scale-[1.02] transition-all">
                            <p className="font-semibold text-purple-600 dark:text-purple-400">{tech.name}</p>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400">{t(tech.descKey)}</p>
                        </div>
                    ))}
                </div>

                {/* Author Info */}
                <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-8 text-center">{t("about.author.title")}</h2>
                <div className="max-w-lg mx-auto grid grid-cols-1 sm:grid-cols-2 gap-6 mb-16">
                    <div data-testid="about-author-name-card" className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border psychedelic-glow text-center hover:scale-[1.02] transition-all">
                        <User className="h-10 w-10 text-purple-500 mx-auto mb-3" />
                        <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1">{t("about.author.name")}</h3>
                        <p className="text-sm text-zinc-500 dark:text-zinc-400">吳子龍</p>
                    </div>
                    <div data-testid="about-author-email-card" className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border psychedelic-glow text-center hover:scale-[1.02] transition-all">
                        <Mail className="h-10 w-10 text-purple-500 mx-auto mb-3" />
                        <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1">{t("about.author.email")}</h3>
                        <p className="text-sm text-zinc-500 dark:text-zinc-400">4b2g0003@stust.edu.tw</p>
                    </div>
                </div>

                {/* Version */}
                <div className="text-center">
                    <p data-testid="about-version" className="text-zinc-400 dark:text-zinc-500 text-sm">
                        {t("about.version")} 0.1.0 | {t("footer.copyright", { year: new Date().getFullYear() })}
                    </p>
                </div>
            </div>
        </div>
    );
}
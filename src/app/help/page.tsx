"use client";

import { HelpCircle, BookOpen, Users, Shield, Share2, ArrowRight } from "lucide-react";
import { useTranslation } from "@/lib/i18n";

export default function HelpPage() {
    const { t } = useTranslation();

    const sections = [
        {
            icon: Shield,
            title: t("help.getting_started"),
            desc: t("help.getting_started_desc"),
            steps: [
                "Sign in with Google or GitHub OAuth",
                "Set up your master password first time",
                "Verify your master password to unlock encryption",
                "Start writing your encrypted diary entries",
            ],
        },
        {
            icon: BookOpen,
            title: t("help.writing"),
            desc: t("help.writing_desc"),
            steps: [
                "Click 'New Entry' to start writing",
                "Add a title, date, and your content",
                "Upload images by dragging and dropping",
                "Your draft auto-saves in your browser",
                "Click Save to encrypt and upload securely",
            ],
        },
        {
            icon: Users,
            title: t("help.friends"),
            desc: t("help.friends_desc"),
            steps: [
                "Go to the Friends page",
                "Accept incoming friend requests",
                "Your encryption keys are exchanged securely",
                "Once connected, you can share diaries",
            ],
        },
        {
            icon: Share2,
            title: t("help.sharing"),
            desc: t("help.sharing_desc"),
            steps: [
                "Open a diary entry you want to share",
                "Select which friend to share with",
                "The entry key is re-encrypted with your friend's key",
                "Your friend can now decrypt and read the entry",
            ],
        },
    ];

    return (
        <div className="min-h-screen">
            <div className="psychedelic-bg text-white py-16">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 text-center">
                    <HelpCircle className="h-16 w-16 mx-auto mb-4 text-white/80" />
                    <h1 className="text-4xl font-bold mb-4">{t("help.title")}</h1>
                    <p className="text-white/70 text-lg max-w-2xl mx-auto">
                        Everything you need to know about using Tripper Diary securely.
                    </p>
                </div>
            </div>

            <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    {sections.map((section, i) => {
                        const Icon = section.icon;
                        return (
                            <div key={i} className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border psychedelic-glow hover:scale-[1.01] transition-all">
                                <div className="flex items-center gap-3 mb-4">
                                    <div className="h-12 w-12 rounded-xl psychedelic-bg flex items-center justify-center">
                                        <Icon className="h-6 w-6 text-white" />
                                    </div>
                                    <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100">{section.title}</h2>
                                </div>
                                <p className="text-zinc-600 dark:text-zinc-400 mb-6">{section.desc}</p>
                                <ol className="space-y-2">
                                    {section.steps.map((step, j) => (
                                        <li key={j} className="flex items-start gap-3 text-sm text-zinc-600 dark:text-zinc-400">
                                            <span className="flex-shrink-0 w-6 h-6 rounded-full bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 flex items-center justify-center text-xs font-bold mt-0.5">
                                                {j + 1}
                                            </span>
                                            {step}
                                        </li>
                                    ))}
                                </ol>
                            </div>
                        );
                    })}
                </div>

                {/* FAQ */}
                <div className="mt-16">
                    <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-8 text-center">Frequently Asked Questions</h2>
                    <div className="max-w-3xl mx-auto space-y-6">
                        <FaqItem
                            q="Is my data really private?"
                            a="Yes. All diary content is encrypted on your device before it ever leaves your browser. The server stores only encrypted data that cannot be read without your master password."
                        />
                        <FaqItem
                            q="What happens if I forget my master password?"
                            a="Your master password is used to derive encryption keys. If you forget it, there is no way to recover your encrypted diaries. We recommend using a password manager."
                        />
                        <FaqItem
                            q="How does friend sharing work?"
                            a="When you add a friend, your devices exchange encryption keys using the Signal Protocol. When sharing a diary, the entry key is re-encrypted with your friend's key so only they can read it."
                        />
                        <FaqItem
                            q="What encryption algorithms are used?"
                            a="We use Argon2id for key derivation, XChaCha20-Poly1305 for symmetric encryption, Ed25519 for signing, and X25519 for key agreement."
                        />
                    </div>
                </div>
            </div>
        </div>
    );
}

function FaqItem({ q, a }: { q: string; a: string }) {
    return (
        <details className="group bg-white dark:bg-zinc-900 rounded-xl p-6 psychedelic-border">
            <summary className="font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer list-none flex items-center justify-between">
                {q}
                <ArrowRight className="h-4 w-4 text-purple-500 group-open:rotate-90 transition-transform" />
            </summary>
            <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">{a}</p>
        </details>
    );
}
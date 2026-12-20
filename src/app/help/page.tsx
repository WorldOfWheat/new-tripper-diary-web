"use client";

import { HelpCircle, BookOpen, Users, Shield, Share2, ArrowRight } from "@/components/ui/icons";
import { useTranslation } from "@/lib/i18n";

export default function HelpPage() {
    const { t } = useTranslation();

    const sections = [
        {
            icon: Shield,
            titleKey: "help.getting_started",
            descKey: "help.getting_started_desc",
            steps: [
                "help.getting_started.step1",
                "help.getting_started.step2",
                "help.getting_started.step3",
                "help.getting_started.step4",
            ],
        },
        {
            icon: BookOpen,
            titleKey: "help.writing",
            descKey: "help.writing_desc",
            steps: [
                "help.writing.step1",
                "help.writing.step2",
                "help.writing.step3",
                "help.writing.step4",
                "help.writing.step5",
            ],
        },
        {
            icon: Users,
            titleKey: "help.friends",
            descKey: "help.friends_desc",
            steps: [
                "help.friends.step1",
                "help.friends.step2",
                "help.friends.step3",
                "help.friends.step4",
            ],
        },
        {
            icon: Share2,
            titleKey: "help.sharing",
            descKey: "help.sharing_desc",
            steps: [
                "help.sharing.step1",
                "help.sharing.step2",
                "help.sharing.step3",
                "help.sharing.step4",
            ],
        },
    ];

    const faqItems = [
        { qKey: "help.faq.q1", aKey: "help.faq.a1" },
        { qKey: "help.faq.q2", aKey: "help.faq.a2" },
        { qKey: "help.faq.q3", aKey: "help.faq.a3" },
        { qKey: "help.faq.q4", aKey: "help.faq.a4" },
    ];

    return (
        <div id="main-content" data-testid="help-page" className="min-h-screen">
            <div className="psychedelic-bg text-white py-16">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 text-center">
                    <HelpCircle className="h-16 w-16 mx-auto mb-4 text-white/80" />
                    <h1 className="text-4xl font-bold mb-4">{t("help.title")}</h1>
                    <p className="text-white/70 text-lg max-w-2xl mx-auto">
                        {t("help.subtitle")}
                    </p>
                </div>
            </div>

            <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    {sections.map((section, i) => {
                        const Icon = section.icon;
                        return (
                            <div key={i} data-testid={`help-section-${i}`} className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border psychedelic-glow hover:scale-[1.01] transition-all">
                                <div className="flex items-center gap-3 mb-4">
                                    <div className="h-12 w-12 rounded-xl psychedelic-bg flex items-center justify-center">
                                        <Icon className="h-6 w-6 text-white" />
                                    </div>
                                    <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100">{t(section.titleKey)}</h2>
                                </div>
                                <p className="text-zinc-600 dark:text-zinc-400 mb-6">{t(section.descKey)}</p>
                                <ol className="space-y-2">
                                    {section.steps.map((stepKey, j) => (
                                        <li key={j} className="flex items-start gap-3 text-sm text-zinc-600 dark:text-zinc-400">
                                            <span className="flex-shrink-0 w-6 h-6 rounded-full bg-purple-100 dark:bg-purple-900/30 text-purple-600 dark:text-purple-400 flex items-center justify-center text-xs font-bold mt-0.5">
                                                {j + 1}
                                            </span>
                                            {t(stepKey)}
                                        </li>
                                    ))}
                                </ol>
                            </div>
                        );
                    })}
                </div>

                {/* FAQ */}
                <div className="mt-16">
                    <h2 className="text-2xl font-bold text-zinc-900 dark:text-zinc-100 mb-8 text-center">{t("help.faq.title")}</h2>
                    <div className="max-w-3xl mx-auto space-y-6">
                        {faqItems.map((item, i) => (
                            <FaqItem key={i} index={i} q={t(item.qKey)} a={t(item.aKey)} />
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}

function FaqItem({ q, a, index }: { q: string; a: string; index: number }) {
    return (
        <details data-testid={`help-faq-${index}`} className="group bg-white dark:bg-zinc-900 rounded-xl p-6 psychedelic-border">
            <summary className="font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer list-none flex items-center justify-between">
                {q}
                <ArrowRight className="h-4 w-4 text-purple-500 group-open:rotate-90 transition-transform" />
            </summary>
            <p className="mt-4 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">{a}</p>
        </details>
    );
}
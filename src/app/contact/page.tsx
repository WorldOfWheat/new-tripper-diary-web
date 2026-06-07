"use client";

import { Mail, Globe, MessageCircle, Send } from "lucide-react";
import { useTranslation } from "@/lib/i18n";

export default function ContactPage() {
    const { t } = useTranslation();

    return (
        <div className="min-h-screen">
            <div className="psychedelic-bg text-white py-16">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 text-center">
                    <MessageCircle className="h-16 w-16 mx-auto mb-4 text-white/80" />
                    <h1 className="text-4xl font-bold mb-4">{t("contact.title")}</h1>
                    <p className="text-white/70 text-lg max-w-2xl mx-auto">{t("contact.desc")}</p>
                </div>
            </div>

            <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
                <div className="max-w-2xl mx-auto">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 mb-12">
                        <a
                            href="mailto:support@tripper-diary.app"
                            className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border psychedelic-glow hover:scale-[1.02] transition-all text-center group"
                        >
                            <Mail className="h-10 w-10 text-purple-500 mx-auto mb-3 group-hover:text-purple-600 transition-colors" />
                            <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1">{t("contact.email")}</h3>
                            <p className="text-sm text-zinc-500 dark:text-zinc-400">support@tripper-diary.app</p>
                        </a>

                        <a
                            href="https://github.com"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border psychedelic-glow hover:scale-[1.02] transition-all text-center group"
                        >
                            <Globe className="h-10 w-10 text-purple-500 mx-auto mb-3 group-hover:text-purple-600 transition-colors" />
                            <h3 className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1">{t("contact.github")}</h3>
                            <p className="text-sm text-zinc-500 dark:text-zinc-400">github.com/tripper-diary</p>
                        </a>
                    </div>

                    {/* Contact form (visual only - would need backend) */}
                    <div className="bg-white dark:bg-zinc-900 rounded-2xl p-8 psychedelic-border psychedelic-glow">
                        <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mb-6">{t("common.submit")} a message</h2>
                        <form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
                            <div>
                                <label htmlFor="contact-email" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                                    {t("contact.email")}
                                </label>
                                <input
                                    id="contact-email"
                                    type="email"
                                    placeholder="you@example.com"
                                    className="w-full px-4 py-3 bg-zinc-50 dark:bg-zinc-800 border border-purple-200 dark:border-purple-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-400 text-zinc-900 dark:text-zinc-100"
                                    aria-label={t("contact.email")}
                                />
                            </div>
                            <div>
                                <label htmlFor="contact-message" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                                    Message
                                </label>
                                <textarea
                                    id="contact-message"
                                    rows={5}
                                    placeholder="Your message..."
                                    className="w-full px-4 py-3 bg-zinc-50 dark:bg-zinc-800 border border-purple-200 dark:border-purple-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-400 text-zinc-900 dark:text-zinc-100 resize-none"
                                    aria-label="Message"
                                />
                            </div>
                            <button
                                type="submit"
                                className="inline-flex items-center gap-2 px-6 py-3 bg-gradient-to-r from-purple-600 via-pink-500 to-orange-400 text-white rounded-xl font-semibold hover:scale-[1.02] transition-all shadow-lg"
                            >
                                <Send className="h-4 w-4" />
                                {t("common.submit")}
                            </button>
                        </form>
                    </div>
                </div>
            </div>
        </div>
    );
}
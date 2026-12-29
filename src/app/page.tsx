"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { BookOpen, Users, Clock, Plus, UserPlus, Sparkles, Shield, AlertTriangle } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { api } from "@/lib/api";

export default function HomePage() {
  const { t } = useTranslation();
  const router = useRouter();
  const { state } = useAuth();
  const [currentTime, setCurrentTime] = useState("");
  const [entryCount, setEntryCount] = useState(0);
  const [friendCount, setFriendCount] = useState(0);
  const [loading, setLoading] = useState(true);

  // Redirect to login if not authenticated
  useEffect(() => {
    if (state.stage === "unauthenticated") {
      router.replace("/auth/login");
    }
  }, [state.stage, router]);

  // Clock
  useEffect(() => {
    const update = () => {
      const now = new Date();
      setCurrentTime(now.toLocaleString(getLocale()));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, []);

  const loadStats = useCallback(async () => {
    try {
      const [entriesRes, friendsRes] = await Promise.all([
        api.getEntries().catch(() => ({ entries: [] })),
        api.getFriends().catch(() => ({ friends: [] })),
      ]);
      setEntryCount(entriesRes.entries?.length ?? 0);
      setFriendCount(friendsRes.friends?.length ?? 0);
    } catch {
      // silently fail
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (state.stage !== "authenticated") return;
    // Kick the fetch off asynchronously so the effect body itself does not
    // call setState synchronously (react-hooks/set-state-in-effect).
    void (async () => {
      await loadStats();
    })();
  }, [state.stage, loadStats]);

  if (state.stage === "loading" || state.stage === "unauthenticated") {
    return (
      <div data-testid="home-loading" className="flex flex-1 items-center justify-center min-h-screen" role="status">
        <div className="flex flex-col items-center gap-4">
          <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" aria-hidden="true" />
          <p className="text-zinc-500 dark:text-zinc-400">{t("common.loading")}</p>
        </div>
      </div>
    );
  }

  const displayName = state.stage === "authenticated" || state.stage === "oauth_done" ? state.displayName : t("common.user");

  return (
    <div id="main-content" data-testid="home-page" className="min-h-screen">
      {/* Hero section */}
      <div data-testid="home-hero" className="psychedelic-bg text-white">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
          <h1 className="text-3xl sm:text-4xl font-bold mb-3">
            {t("home.welcome", { name: displayName })}
          </h1>
          <p className="text-white/80 text-lg">{t("app.tagline")}</p>
        </div>
      </div>

      <div className="mx-auto max-w-7xl mt-3 px-4 py-8 sm:px-6 lg:px-8 -mt-8">
        {/* Stats cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mb-12">
          <div data-testid="home-stat-entries" className="bg-white dark:bg-zinc-900 rounded-2xl p-6 psychedelic-border psychedelic-glow">
            <div className="flex items-center gap-3 mb-2">
              <BookOpen className="h-6 w-6 text-purple-500" aria-hidden="true" />
              <span className="text-sm font-medium text-zinc-500 dark:text-zinc-400">{t("home.entries")}</span>
            </div>
            <p className="text-3xl font-bold text-zinc-900 dark:text-zinc-100" aria-live="polite" aria-atomic="true">
              {loading ? "..." : entryCount}
            </p>
          </div>

          <div data-testid="home-stat-friends" className="bg-white dark:bg-zinc-900 rounded-2xl p-6 psychedelic-border psychedelic-glow">
            <div className="flex items-center gap-3 mb-2">
              <Users className="h-6 w-6 text-pink-500" aria-hidden="true" />
              <span className="text-sm font-medium text-zinc-500 dark:text-zinc-400">{t("home.friends")}</span>
            </div>
            <p className="text-3xl font-bold text-zinc-900 dark:text-zinc-100" aria-live="polite" aria-atomic="true">
              {loading ? "..." : friendCount}
            </p>
          </div>

          <div data-testid="home-stat-time" className="bg-white dark:bg-zinc-900 rounded-2xl p-6 psychedelic-border psychedelic-glow">
            <div className="flex items-center gap-3 mb-2">
              <Clock className="h-6 w-6 text-orange-500" aria-hidden="true" />
              <span className="text-sm font-medium text-zinc-500 dark:text-zinc-400">{t("home.current_time")}</span>
            </div>
            <p className="text-lg font-bold text-zinc-900 dark:text-zinc-100 font-mono" aria-live="polite" aria-atomic="true">
              {currentTime}
            </p>
          </div>
        </div>

        {/* Quick actions */}
        <div className="mb-12">
          <h2 className="text-xl font-bold text-zinc-900 dark:text-zinc-100 mb-6">{t("home.quick_actions")}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            <button
              onClick={() => router.push("/diary/new")}
              data-testid="home-action-new-entry"
              className="group flex flex-col items-center gap-4 p-8 bg-white dark:bg-zinc-900 rounded-2xl psychedelic-border hover:scale-[1.02] transition-all duration-200"
              aria-label={t("home.new_entry")}
            >
              <div className="h-16 w-16 rounded-full psychedelic-bg flex items-center justify-center group-hover:scale-110 transition-transform" aria-hidden="true">
                <Plus className="h-8 w-8 text-white" aria-hidden="true" />
              </div>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">{t("home.new_entry")}</span>
            </button>

            <button
              onClick={() => router.push("/friends")}
              data-testid="home-action-friends"
              className="group flex flex-col items-center gap-4 p-8 bg-white dark:bg-zinc-900 rounded-2xl psychedelic-border hover:scale-[1.02] transition-all duration-200"
              aria-label={t("home.view_friends")}
            >
              <div className="h-16 w-16 rounded-full psychedelic-bg flex items-center justify-center group-hover:scale-110 transition-transform" aria-hidden="true">
                <UserPlus className="h-8 w-8 text-white" aria-hidden="true" />
              </div>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">{t("home.view_friends")}</span>
            </button>

            <button
              onClick={() => router.push("/diary")}
              data-testid="home-action-diary"
              className="group flex flex-col items-center gap-4 p-8 bg-white dark:bg-zinc-900 rounded-2xl psychedelic-border hover:scale-[1.02] transition-all duration-200"
              aria-label={t("diary.title")}
            >
              <div className="h-16 w-16 rounded-full psychedelic-bg flex items-center justify-center group-hover:scale-110 transition-transform" aria-hidden="true">
                <Sparkles className="h-8 w-8 text-white" aria-hidden="true" />
              </div>
              <span className="font-semibold text-zinc-900 dark:text-zinc-100">{t("diary.title")}</span>
            </button>
          </div>
        </div>

        {/* Master Key Warning Banner */}
        {state.stage === "authenticated" && state.masterKey === null && (
          <div data-testid="home-master-key-banner" className="mb-8 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700/30 rounded-2xl p-6 flex items-start gap-4" role="alert">
            <AlertTriangle className="h-6 w-6 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h3 className="font-semibold text-amber-800 dark:text-amber-300 mb-1">{t("about.feature.e2ee")}</h3>
              <p className="text-sm text-amber-600 dark:text-amber-400 mb-3">
                {t("home.banner.no_master_key")}
              </p>
              <Button
                variant="secondary"
                size="sm"
                data-testid="home-set-master-key-button"
                onClick={() => router.push("/auth/master-key")}
              >
                {t("home.banner.set_master_key")}
              </Button>
            </div>
          </div>
        )}

        {/* Security note */}
        {(!(state.stage === "authenticated") || state.masterKey !== null) && (
          <div data-testid="home-security-note" className="bg-purple-50 dark:bg-purple-900/20 rounded-2xl p-6 psychedelic-border flex items-start gap-4">
            <Shield className="h-6 w-6 text-purple-600 dark:text-purple-400 flex-shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h3 className="font-semibold text-purple-800 dark:text-purple-300 mb-1">{t("about.feature.e2ee")}</h3>
              <p className="text-sm text-purple-600 dark:text-purple-400">{t("about.feature.e2ee_desc")}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function getLocale() {
  if (typeof window !== "undefined") {
    const stored = localStorage.getItem("tripper_locale");
    if (stored === "en") return "en-US";
  }
  return "zh-TW";
}
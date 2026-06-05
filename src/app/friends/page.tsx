"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, Check, X as XIcon, Users, MessageCircle, Clock, UserX, UserPlus, Mail } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";
import { api, ApiOfflineError, FriendshipListItem, FriendRequestIncomingItem, UserSummary } from "@/lib/api";

function FriendsContent() {
    const { t } = useTranslation();
    const router = useRouter();
    const searchParams = useSearchParams();
    const { state } = useAuth();
    const [friends, setFriends] = useState<FriendshipListItem[]>([]);
    const [requests, setRequests] = useState<FriendRequestIncomingItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [acceptingId, setAcceptingId] = useState<string | null>(null);
    const [removeConfirm, setRemoveConfirm] = useState<string | null>(null);
    const [searchResults, setSearchResults] = useState<UserSummary[] | null>(null);
    const [searching, setSearching] = useState(false);

    // Auto-navigate to friends page if there are incoming requests (from query param)
    useEffect(() => {
        if (searchParams.get("tab") === "requests") {
            // Already here, scroll to requests
        }
    }, [searchParams]);

    useEffect(() => {
        if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
        } else if (state.stage === "authenticated" && state.masterKey === null) {
            router.replace("/auth/master-key");
        }
    }, [state.stage, state, router]);

    const loadData = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [friendsRes, requestsRes] = await Promise.all([
                api.getFriends().catch(() => ({ friends: [] })),
                api.getIncomingRequests().catch(() => ({ requests: [] })),
            ]);
            setFriends(friendsRes.friends || []);
            setRequests(requestsRes.requests || []);
        } catch (err) {
            if (err instanceof ApiOfflineError) {
                setError(t("error.offline"));
            }
        } finally {
            setLoading(false);
        }
    }, [t]);

    useEffect(() => {
        if (state.stage === "authenticated") {
            loadData();
        }
    }, [state.stage, loadData]);

    const handleAccept = async (requestId: string) => {
        setAcceptingId(requestId);
        try {
            await api.acceptRequest(requestId);
            setRequests((prev) => prev.filter((r) => r.friend_request_id !== requestId));
            await loadData(); // Refresh friends list
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to accept request");
        } finally {
            setAcceptingId(null);
        }
    };

    const handleReject = async (requestId: string) => {
        try {
            await api.rejectRequest(requestId);
            setRequests((prev) => prev.filter((r) => r.friend_request_id !== requestId));
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to reject request");
        }
    };

    const handleRemoveConfirm = async () => {
        if (!removeConfirm) return;
        try {
            await api.removeFriend(removeConfirm);
            setFriends((prev) => prev.filter((f) => f.friendship_id !== removeConfirm));
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to remove friend");
        } finally {
            setRemoveConfirm(null);
        }
    };

    const handleSearch = useCallback(async () => {
        const email = searchQuery.trim();
        if (!email) {
            setSearchResults(null);
            return;
        }
        setSearching(true);
        setError(null);
        try {
            const res = await api.searchUsers(email);
            setSearchResults(res.users || []);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Search failed");
            setSearchResults([]);
        } finally {
            setSearching(false);
        }
    }, [searchQuery]);

    const filteredFriends = friends.filter((f) =>
        f.user.display_name.toLowerCase().includes(searchQuery.toLowerCase())
    );

    if (state.stage === "loading" || state.stage === "unauthenticated") {
        return (
            <div className="flex flex-1 items-center justify-center min-h-screen">
                <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
            </div>
        );
    }

    return (
        <div className="min-h-screen">
            <div className="psychedelic-bg text-white py-12">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                    <h1 className="text-3xl font-bold">{t("friends.title")}</h1>
                </div>
            </div>

            <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
                {/* Search bar */}
                <div className="flex gap-2 mb-8">
                    <div className="relative flex-1">
                        <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-zinc-400" />
                        <input
                            type="email"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") handleSearch(); }}
                            placeholder="Search by email address..."
                            className="w-full pl-10 pr-4 py-3 bg-white dark:bg-zinc-900 border border-purple-200 dark:border-purple-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-400 text-zinc-900 dark:text-zinc-100"
                            aria-label="Search by email"
                        />
                    </div>
                    <Button
                        variant="primary"
                        size="sm"
                        onClick={handleSearch}
                        loading={searching}
                        leftIcon={<Search className="h-4 w-4" />}
                    >
                        Search
                    </Button>
                </div>

                {/* Search Results */}
                {searchResults !== null && (
                    <div className="mb-8">
                        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100 mb-4 flex items-center gap-2">
                            <UserPlus className="h-5 w-5 text-green-500" />
                            Search Results
                        </h2>
                        {searchResults.length === 0 ? (
                            <p className="text-zinc-500 dark:text-zinc-400 text-center py-6">
                                No users found with that email.
                            </p>
                        ) : (
                            <div className="space-y-3">
                                {searchResults.map((user) => (
                                    <div
                                        key={user.user_id}
                                        className="flex items-center justify-between bg-white dark:bg-zinc-900 rounded-xl p-4 psychedelic-border"
                                    >
                                        <div className="flex items-center gap-3">
                                            <div className="h-10 w-10 rounded-full psychedelic-bg flex items-center justify-center text-white font-bold">
                                                {user.display_name?.[0]?.toUpperCase() || "?"}
                                            </div>
                                            <div>
                                                <p className="font-medium text-zinc-900 dark:text-zinc-100">{user.display_name}</p>
                                                <p className="text-xs text-zinc-500 dark:text-zinc-400">{user.email}</p>
                                            </div>
                                        </div>
                                        <Button
                                            variant="primary"
                                            size="sm"
                                            leftIcon={<UserPlus className="h-4 w-4" />}
                                            onClick={() => {/* Send friend request - placeholder */ }}
                                        >
                                            Add Friend
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                {/* Incoming Requests */}
                {requests.length > 0 && (
                    <div className="mb-12">
                        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100 mb-4 flex items-center gap-2">
                            <MessageCircle className="h-5 w-5 text-pink-500" />
                            {t("friends.incoming_requests")}
                            <span className="text-sm font-normal text-zinc-400 bg-purple-100 dark:bg-purple-900/30 px-2 py-0.5 rounded-full">
                                {requests.length}
                            </span>
                        </h2>
                        <div className="space-y-3">
                            {requests.map((req) => (
                                <div
                                    key={req.friend_request_id}
                                    className="flex items-center justify-between bg-white dark:bg-zinc-900 rounded-xl p-4 psychedelic-border"
                                >
                                    <div className="flex items-center gap-3">
                                        <div className="h-10 w-10 rounded-full psychedelic-bg flex items-center justify-center text-white font-bold">
                                            {req.from_user.display_name?.[0]?.toUpperCase() || "?"}
                                        </div>
                                        <div>
                                            <p className="font-medium text-zinc-900 dark:text-zinc-100">{req.from_user.display_name}</p>
                                            <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
                                                <Clock className="h-3 w-3" />
                                                {new Date(req.created_at).toLocaleDateString()}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Button
                                            variant="primary"
                                            size="sm"
                                            onClick={() => handleAccept(req.friend_request_id)}
                                            loading={acceptingId === req.friend_request_id}
                                            leftIcon={<Check className="h-4 w-4" />}
                                        >
                                            {t("friends.accept")}
                                        </Button>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => handleReject(req.friend_request_id)}
                                            leftIcon={<XIcon className="h-4 w-4" />}
                                        >
                                            {t("friends.reject")}
                                        </Button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* Friends list */}
                <div>
                    <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100 mb-4 flex items-center gap-2">
                        <Users className="h-5 w-5 text-purple-500" />
                        {t("friends.friend_list")}
                        <span className="text-sm font-normal text-zinc-400 bg-purple-100 dark:bg-purple-900/30 px-2 py-0.5 rounded-full">
                            {friends.length}
                        </span>
                    </h2>

                    {loading ? (
                        <div className="flex justify-center py-8">
                            <div className="h-8 w-8 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                        </div>
                    ) : filteredFriends.length === 0 ? (
                        <div className="text-center py-12 bg-white dark:bg-zinc-900 rounded-2xl psychedelic-border">
                            <Users className="h-16 w-16 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
                            <p className="text-zinc-500 dark:text-zinc-400 text-lg mb-4">
                                {searchQuery ? t("friends.no_matching") : t("friends.no_friends")}
                            </p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                            {filteredFriends.map((f) => (
                                <div
                                    key={f.friendship_id}
                                    className="bg-white dark:bg-zinc-900 rounded-xl p-4 psychedelic-border hover:scale-[1.01] transition-all"
                                >
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-3">
                                            <div className="h-10 w-10 rounded-full psychedelic-bg flex items-center justify-center text-white font-bold">
                                                {f.user.display_name?.[0]?.toUpperCase() || "?"}
                                            </div>
                                            <div>
                                                <p className="font-medium text-zinc-900 dark:text-zinc-100">{f.user.display_name}</p>
                                                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                                    {t("friends.friend_list")} · {new Date(f.created_at).toLocaleDateString()}
                                                </p>
                                            </div>
                                        </div>
                                        <button
                                            onClick={() => setRemoveConfirm(f.friendship_id)}
                                            className="p-2 text-zinc-400 hover:text-red-500 transition-colors rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20"
                                            aria-label={t("friends.remove")}
                                        >
                                            <UserX className="h-4 w-4" />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            <ConfirmModal
                open={!!removeConfirm}
                onClose={() => setRemoveConfirm(null)}
                onConfirm={handleRemoveConfirm}
                title={t("friends.remove")}
                message={t("friends.remove_confirm")}
                confirmLabel={t("friends.remove")}
            />
        </div>
    );
}

export default function FriendsPage() {
    return (
        <Suspense
            fallback={
                <div className="flex flex-1 items-center justify-center min-h-screen">
                    <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                </div>
            }
        >
            <FriendsContent />
        </Suspense>
    );
}

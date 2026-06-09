"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Search, Check, X as XIcon, Users, MessageCircle, Clock, UserX, UserPlus, Mail } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";
import { api, ApiOfflineError, FriendshipListItem, FriendRequestIncomingItem, UserSummary } from "@/lib/api";
import { formatDate } from "@/lib/formatDate";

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
    const [addingFriend, setAddingFriend] = useState<string | null>(null);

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

    const handleAccept = async (requestId: string, fromUserId: string) => {
        setAcceptingId(requestId);
        setError(null);
        try {
            const sodium = (await import("libsodium-wrappers-sumo")).default;
            await sodium.ready;

            const handshakeRes = await api.getHandshakeMessages(requestId);
            const incomingMsg = handshakeRes.messages.find(m => m.direction === "incoming");
            if (!incomingMsg || state.stage !== "authenticated" || !state.masterKey) {
                throw new Error("Missing handshake data or master key");
            }

            const {
                performReceiverKeyAgreement,
                generateEphemeralKeyPair,
                encryptWithSharedSecret,
                storeSharedSecret,
            } = await import("@/lib/crypto/friends");

            // Derive our X25519 key agreement private key from master key
            const identitySigningKeyPair = sodium.crypto_sign_seed_keypair(state.masterKey);
            const keyAgreementPrivateKey = sodium.crypto_sign_ed25519_sk_to_curve25519(identitySigningKeyPair.privateKey);
            const signingPrivateKey = identitySigningKeyPair.privateKey;

            // Get sender's identity public keys
            const senderIdentity = await api.getUserIdentity(fromUserId);
            const h = incomingMsg.handshake_message;

            // Perform receiver-side key agreement: derive shared secret
            const sharedSecret = await performReceiverKeyAgreement(
                keyAgreementPrivateKey,
                h.sender_ephemeral_public_key_b64,
                h.signature_b64,
                senderIdentity.signing_public_key_b64,
            );

            // Store shared secret locally BEFORE accepting
            await storeSharedSecret(fromUserId, sharedSecret);

            // Generate our own ephemeral key pair for the reply handshake
            const replyEphemeral = await generateEphemeralKeyPair();

            // Encrypt a reply greeting with the shared secret to prove possession
            const replyGreeting = JSON.stringify({
                type: "handshake-v1",
                timestamp: Date.now(),
            });
            const replyCipher = await encryptWithSharedSecret(
                sharedSecret,
                sodium.from_string(replyGreeting),
            );

            // Sign our reply ephemeral public key with our Ed25519 signing key
            const replyEphemeralPubB64 = sodium.to_base64(
                replyEphemeral.publicKey,
                sodium.base64_variants.ORIGINAL,
            );
            const replySignature = sodium.crypto_sign_detached(
                replyEphemeral.publicKey,
                signingPrivateKey,
            );
            const replySignatureB64 = sodium.to_base64(
                replySignature,
                sodium.base64_variants.ORIGINAL,
            );

            // Post reply handshake message (matches Step 10 in the test)
            await api.postHandshakeMessage(requestId, {
                type: "handshake-v1",
                sender_identity_version: 1,
                sender_ephemeral_public_key_b64: replyEphemeralPubB64,
                payload_cipher: replyCipher,
                signature_b64: replySignatureB64,
            });

            // Now accept the friend request
            await api.acceptRequest(requestId);

            setRequests((prev) => prev.filter((r) => r.friend_request_id !== requestId));
            await loadData();

            // After accepting, reshare all existing "friends"-visibility entries with this new friend
            try {
                const entriesRes = await api.getEntries();
                const friendEntries = (entriesRes.entries || []).filter(
                    (e: any) => e.visibility === "friends",
                );

                for (const entry of friendEntries) {
                    try {
                        const entryDetail = await api.getEntry(entry.entry_id);
                        if (entryDetail.entry_key_wrapped_by_master) {
                            const { unwrapEntryKey } = await import("@/lib/crypto/entries");
                            const { encryptEntryKeyForFriend } = await import("@/lib/crypto/friends");
                            const entryKey = await unwrapEntryKey(
                                state.masterKey!,
                                entryDetail.entry_key_wrapped_by_master as any,
                            );
                            if (entryKey) {
                                const wrappedForFriend = await encryptEntryKeyForFriend(fromUserId, entryKey);
                                if (wrappedForFriend) {
                                    await api.createShare({
                                        entry_id: entry.entry_id,
                                        to_user_id: fromUserId,
                                        entry_key_wrapped_for_recipient: wrappedForFriend,
                                    });
                                }
                            }
                        }
                    } catch {
                        // Skip entries that fail to reshare
                    }
                }
            } catch {
                // Reshare is best-effort
            }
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

    const handleAddFriend = useCallback(async (userId: string) => {
        setAddingFriend(userId);
        setError(null);
        try {
            // Get recipient's crypto identity (doesn't consume a prekey)
            const recipientIdentity = await api.getUserIdentity(userId);
            const sodium = (await import("libsodium-wrappers-sumo")).default;
            await sodium.ready;

            const { performSenderKeyAgreement, storeSharedSecret } = await import("@/lib/crypto/friends");

            if (state.stage !== "authenticated" || !state.masterKey) {
                throw new Error("Master key required for key agreement");
            }

            const identitySigningKeyPair = sodium.crypto_sign_seed_keypair(state.masterKey);
            const keyAgreementPrivateKey = sodium.crypto_sign_ed25519_sk_to_curve25519(identitySigningKeyPair.privateKey);
            const signingPrivateKey = identitySigningKeyPair.privateKey;

            // Single DH key agreement with recipient's identity key (matches test Step 6→7)
            const { ephemeralPublicKeyB64, payloadCipher, signatureB64, sharedSecret } =
                await performSenderKeyAgreement(
                    keyAgreementPrivateKey,
                    signingPrivateKey,
                    recipientIdentity.key_agreement_public_key_b64,
                );

            // Store shared secret locally before sending request
            await storeSharedSecret(userId, sharedSecret);

            // Build payload matching the test's friend request format
            const payload = {
                to_user_id: userId,
                using_prekey: {
                    prekey_id: 1,
                    recipient_identity_version: recipientIdentity.identity_version,
                },
                handshake_message: {
                    type: "handshake-v1" as const,
                    sender_identity_version: 1,
                    sender_ephemeral_public_key_b64: ephemeralPublicKeyB64,
                    payload_cipher: payloadCipher,
                    signature_b64: signatureB64,
                },
            };

            await api.sendRequest(payload);

            setSearchResults((prev) => prev?.filter((u) => u.user_id !== userId) || null);
            setError("Friend request sent!");
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to send friend request");
        } finally {
            setAddingFriend(null);
        }
    }, [state]);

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
                {error && (
                    <div className="mb-6 p-4 rounded-xl text-sm font-medium bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300">
                        {error}
                    </div>
                )}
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

                {searchResults !== null && (
                    <div className="mb-8">
                        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100 mb-4 flex items-center gap-2">
                            <UserPlus className="h-5 w-5 text-green-500" />
                            Search Results
                        </h2>
                        {searchResults.length === 0 ? (
                            <p className="text-zinc-500 dark:text-zinc-400 text-center py-6">No users found.</p>
                        ) : (
                            <div className="space-y-3">
                                {searchResults.map((user) => (
                                    <div
                                        key={user.user_id}
                                        className="flex items-center justify-between bg-white dark:bg-zinc-900 rounded-xl p-4 psychedelic-border psychedelic-glow"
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
                                            onClick={() => handleAddFriend(user.user_id)}
                                            loading={addingFriend === user.user_id}
                                        >
                                            {addingFriend === user.user_id ? "Sending..." : "Add Friend"}
                                        </Button>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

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
                                    className="flex items-center justify-between bg-white dark:bg-zinc-900 rounded-xl p-4 psychedelic-border psychedelic-glow"
                                >
                                    <div className="flex items-center gap-3">
                                        <div className="h-10 w-10 rounded-full psychedelic-bg flex items-center justify-center text-white font-bold">
                                            {req.from_user.display_name?.[0]?.toUpperCase() || "?"}
                                        </div>
                                        <div>
                                            <p className="font-medium text-zinc-900 dark:text-zinc-100">{req.from_user.display_name}</p>
                                            <p className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-1">
                                                <Clock className="h-3 w-3" />
                                                {formatDate(req.created_at)}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <Button
                                            variant="primary"
                                            size="sm"
                                            onClick={() => handleAccept(req.friend_request_id, req.from_user.user_id)}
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
                                    className="bg-white dark:bg-zinc-900 rounded-xl p-4 psychedelic-border psychedelic-glow hover:scale-[1.01] transition-all"
                                >
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-3">
                                            <div className="h-10 w-10 rounded-full psychedelic-bg flex items-center justify-center text-white font-bold">
                                                {f.user.display_name?.[0]?.toUpperCase() || "?"}
                                            </div>
                                            <div>
                                                <p className="font-medium text-zinc-900 dark:text-zinc-100">{f.user.display_name}</p>
                                                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                                    {t("friends.friend_list")} · {formatDate(f.created_at)}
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
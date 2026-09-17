"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Check, X as XIcon, Users, MessageCircle, Clock, UserX, UserPlus, Mail, Shield } from "lucide-react";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";
import { api, ApiOfflineError, FriendshipListItem, FriendRequestIncomingItem, UserSummary } from "@/lib/api";
import { formatDate } from "@/lib/formatDate";
import { VerifyFriendModal } from "@/components/friends/VerifyFriendModal";

function FriendsContent() {
    const { t } = useTranslation();
    const router = useRouter();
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

    // Verification modal state
    const [verifyModal, setVerifyModal] = useState<{
        type: "send" | "accept" | "view";
        userId: string;
        displayName: string;
        words: string[];
    } | null>(null);
    const [verifyLoading, setVerifyLoading] = useState(false);

    // Pending state after verification but before final execution
    const [pendingAccept, setPendingAccept] = useState<{
        requestId: string;
        userId: string;
        displayName: string;
        replyEphemeralPubB64: string;
        replyCipher: import("@/lib/crypto/types").CipherEnvelope;
        replySignatureB64: string;
    } | null>(null);

    const [pendingSend, setPendingSend] = useState<{
        userId: string;
        displayName: string;
        payload: import("@/lib/api").CreateFriendRequestRequest;
    } | null>(null);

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
        if (state.stage !== "authenticated") return;
        // Kick the fetch off asynchronously so the effect body itself does not
        // call setState synchronously (react-hooks/set-state-in-effect).
        void (async () => {
            await loadData();
        })();
    }, [state.stage, loadData]);

    // ── Verification Modal Handlers ────────────────────────────────────

    const handleVerifyCancel = useCallback(async () => {
        if (verifyModal && verifyModal.type !== "view") {
            // Clean up stored shared secret since user cancelled mid-flow
            // (for "view" mode we NEVER delete the secret)
            try {
                const { secureStorage } = await import("@/lib/storage");
                const map = JSON.parse((await secureStorage.getItem("tripper_friend_secrets")) || "{}");
                delete map[verifyModal.userId];
                await secureStorage.setItem("tripper_friend_secrets", JSON.stringify(map));
            } catch {
                // Best-effort cleanup
            }
        }
        setVerifyModal(null);
        setPendingAccept(null);
        setPendingSend(null);
        setVerifyLoading(false);
    }, [verifyModal]);

    const handleVerifyConfirm = useCallback(async () => {
        if (!verifyModal) return;
        setVerifyLoading(true);
        setError(null);

        try {
            if (verifyModal.type === "send" && pendingSend) {
                await api.sendRequest(pendingSend.payload);
                setSearchResults((prev) =>
                    prev?.filter((u) => u.user_id !== pendingSend.userId) || null,
                );
                setError(t("friends.friend_request_sent", { name: pendingSend.displayName }));
            } else if (verifyModal.type === "accept" && pendingAccept) {
                const sodium = (await import("libsodium-wrappers-sumo")).default;
                await sodium.ready;

                // Post reply handshake message
                await api.postHandshakeMessage(pendingAccept.requestId, {
                    type: "handshake-v1",
                    sender_identity_version: 1,
                    sender_ephemeral_public_key_b64: pendingAccept.replyEphemeralPubB64,
                    payload_cipher: pendingAccept.replyCipher,
                    signature_b64: pendingAccept.replySignatureB64,
                });

                // Accept the friend request
                await api.acceptRequest(pendingAccept.requestId);

                setRequests((prev) =>
                    prev.filter((r) => r.friend_request_id !== pendingAccept.requestId),
                );
                await loadData();
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : t("friends.operation_failed"));
        } finally {
            setVerifyModal(null);
            setPendingAccept(null);
            setPendingSend(null);
            setVerifyLoading(false);
        }
    }, [verifyModal, pendingSend, pendingAccept, loadData, t]);

    // ── Accept (Phase 1: compute shared secret, show verification) ─────

    const handleAccept = useCallback(async (requestId: string, fromUserId: string) => {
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
            const { computeVerificationWords } = await import("@/lib/crypto/verifyFriend");
            const { resolveIdentityFromWrapped } = await import("@/lib/crypto/identity");
            const { unwrapPrekeyPrivateKey } = await import("@/lib/crypto/prekeys");
            const { toBase64 } = await import("@/lib/crypto/utils");

            // Resolve our long-lived identity keys from the master-key-wrapped bundle.
            // The identity key pair is randomly generated once and must NOT be
            // re-derived from the master key, otherwise handshake signatures and DH
            // secrets break.
            const myIdentity = await api.getCryptoIdentity();
            const identity = await resolveIdentityFromWrapped(
                state.masterKey,
                myIdentity.private_keys_wrapped_by_master,
            );
            const keyAgreementPrivateKey = identity.keyAgreementKey.privateKey;
            const signingPrivateKey = identity.signingKey.privateKey;

            // Get sender's identity public keys
            const senderIdentity = await api.getUserIdentity(fromUserId);
            const h = incomingMsg.handshake_message;

            // If the sender claimed one of our prekeys, fetch its private half from the
            // append-only server store so we can mirror the X3DH quadruple DH. Missing
            // (e.g. generated on another device that never uploaded it) → fall back to
            // the legacy single DH.
            let prekeyPrivateKey: Uint8Array | undefined;
            if (h.recipient_prekey_id != null) {
                try {
                    const wrapped = await api.getPrekeyPrivateKey(h.recipient_prekey_id);
                    prekeyPrivateKey = await unwrapPrekeyPrivateKey(state.masterKey, wrapped);
                } catch (err) {
                    console.warn(
                        `Prekey ${h.recipient_prekey_id} was claimed but its private key could not be fetched; falling back to identity-key DH.`,
                        err,
                    );
                }
            }

            // Perform receiver-side key agreement: derive shared secret
            const sharedSecret = await performReceiverKeyAgreement(
                keyAgreementPrivateKey,
                h.sender_ephemeral_public_key_b64,
                h.signature_b64,
                senderIdentity.signing_public_key_b64,
                senderIdentity.key_agreement_public_key_b64,
                prekeyPrivateKey,
            );

            // Store shared secret locally AND upload wrapped copy to server
            await storeSharedSecret(fromUserId, sharedSecret, state.masterKey);

            // Compute verification words
            const mySigningPkB64 = toBase64(identity.signingKey.publicKey);

            const words = await computeVerificationWords(
                mySigningPkB64,
                senderIdentity.signing_public_key_b64,
                sharedSecret,
            );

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

            // Store pending accept data and show verification modal
            const displayName = incomingMsg.handshake_message.type === "handshake-v1"
                ? senderIdentity.display_name || "User"
                : "User";
            setPendingAccept({
                requestId,
                userId: fromUserId,
                displayName,
                replyEphemeralPubB64,
                replyCipher,
                replySignatureB64,
            });
            setVerifyModal({
                type: "accept",
                userId: fromUserId,
                displayName,
                words,
            });
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to compute shared secret");
        } finally {
            setAcceptingId(null);
        }
    }, [state]);

    // ── Send Friend Request (Phase 1: compute, show verification) ──────

    const handleAddFriend = useCallback(async (userId: string) => {
        setAddingFriend(userId);
        setError(null);
        try {
            // Claim one of the recipient's one-time prekeys. This atomically marks it
            // as used on the server so it is never handed out twice.
            // If the recipient has no prekeys left we fall back to the legacy single-DH
            // handshake (no forward secrecy on their side, but still functional).
            let recipientPrekeyPublicKeyB64: string | undefined;
            let recipientPrekeyId: number | undefined;
            let recipientIdentity;
            try {
                const claimed = await api.claimPrekey(userId);
                recipientIdentity = claimed;
                if (claimed.one_time_prekey?.public_key_b64) {
                    recipientPrekeyPublicKeyB64 = claimed.one_time_prekey.public_key_b64;
                    recipientPrekeyId = claimed.one_time_prekey.prekey_id;
                }
            } catch {
                // No prekeys available (or claim failed) → fall back to identity-key DH
                recipientIdentity = await api.getUserIdentity(userId);
            }

            const sodium = (await import("libsodium-wrappers-sumo")).default;
            await sodium.ready;

            const { performSenderKeyAgreement, storeSharedSecret } = await import("@/lib/crypto/friends");
            const { computeVerificationWords } = await import("@/lib/crypto/verifyFriend");
            const { resolveIdentityFromWrapped } = await import("@/lib/crypto/identity");
            const { toBase64 } = await import("@/lib/crypto/utils");

            if (state.stage !== "authenticated" || !state.masterKey) {
                throw new Error("Master key required for key agreement");
            }

            // Resolve our long-lived identity keys from the master-key-wrapped bundle.
            // Must NOT be re-derived from the master key (see identity.ts).
            const myIdentity = await api.getCryptoIdentity();
            const identity = await resolveIdentityFromWrapped(
                state.masterKey,
                myIdentity.private_keys_wrapped_by_master,
            );
            const keyAgreementPrivateKey = identity.keyAgreementKey.privateKey;
            const signingPrivateKey = identity.signingKey.privateKey;

            // X3DH key agreement. When a prekey was claimed this performs the full
            // quadruple DH; otherwise it degrades to the legacy single DH.
            const { ephemeralPublicKeyB64, payloadCipher, signatureB64, sharedSecret } =
                await performSenderKeyAgreement(
                    keyAgreementPrivateKey,
                    signingPrivateKey,
                    recipientIdentity.key_agreement_public_key_b64,
                    recipientPrekeyPublicKeyB64,
                );

            // Store shared secret locally AND upload wrapped copy to server
            await storeSharedSecret(userId, sharedSecret, state.masterKey);

            // Compute verification words
            const mySigningPkB64 = toBase64(identity.signingKey.publicKey);

            const words = await computeVerificationWords(
                mySigningPkB64,
                recipientIdentity.signing_public_key_b64,
                sharedSecret,
            );

            // Build payload (will be sent on confirm)
            const payload: import("@/lib/api").CreateFriendRequestRequest = {
                to_user_id: userId,
                using_prekey: {
                    // Real claimed prekey id, or 1 as a legacy placeholder when none was available
                    prekey_id: recipientPrekeyId ?? 1,
                    recipient_identity_version: recipientIdentity.identity_version,
                },
                handshake_message: {
                    type: "handshake-v1",
                    sender_identity_version: 1,
                    // Tells the receiver which of THEIR prekeys to use for the DH
                    recipient_prekey_id: recipientPrekeyId ?? null,
                    sender_ephemeral_public_key_b64: ephemeralPublicKeyB64,
                    payload_cipher: payloadCipher,
                    signature_b64: signatureB64,
                },
            };

            // Get display name from search results
            const user = searchResults?.find((u) => u.user_id === userId);
            const displayName = user?.display_name || recipientIdentity.signing_public_key_b64.slice(0, 8);

            setPendingSend({ userId, displayName, payload });
            setVerifyModal({ type: "send", userId, displayName, words });
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to send friend request");
        } finally {
            setAddingFriend(null);
        }
    }, [state, searchResults]);

    // ── View Security Code (for existing friends) ─────────────────────

    const handleShowSecurityCode = useCallback(async (userId: string, displayName: string) => {
        setError(null);
        try {
            const sodium = (await import("libsodium-wrappers-sumo")).default;
            await sodium.ready;

            const { loadSharedSecret } = await import("@/lib/crypto/friends");
            const { computeVerificationWords } = await import("@/lib/crypto/verifyFriend");
            const { resolveIdentityFromWrapped } = await import("@/lib/crypto/identity");
            const { toBase64 } = await import("@/lib/crypto/utils");

            if (state.stage !== "authenticated" || !state.masterKey) {
                throw new Error("Master key required");
            }

            // Resolve our long-lived identity keys from the master-key-wrapped bundle.
            const myIdentity = await api.getCryptoIdentity();
            const identity = await resolveIdentityFromWrapped(
                state.masterKey,
                myIdentity.private_keys_wrapped_by_master,
            );
            const mySigningPkB64 = toBase64(identity.signingKey.publicKey);

            // Get friend's identity from server
            const friendIdentity = await api.getUserIdentity(userId);

            // Try to load stored shared secret (may not exist for old friendships)
            const sharedSecret = await loadSharedSecret(userId, state.masterKey);

            let words: string[];
            if (sharedSecret) {
                // Full verification with shared secret (new friendships)
                words = await computeVerificationWords(
                    mySigningPkB64,
                    friendIdentity.signing_public_key_b64,
                    sharedSecret,
                );
            } else {
                // Fallback: only use identity keys (old friendships)
                // Hash = SHA256(sort(my_pk, their_pk)), still detects key tampering
                const { fromBase64 } = await import("@/lib/crypto/utils");
                const myPk = fromBase64(mySigningPkB64);
                const theirPk = fromBase64(friendIdentity.signing_public_key_b64);
                // Simple byte comparison for deterministic ordering
                const input = new Uint8Array(64);
                const cmp = myPk[0] - theirPk[0] || myPk[1] - theirPk[1] || myPk[2] - theirPk[2];
                if (cmp <= 0) {
                    input.set(myPk, 0);
                    input.set(theirPk, 32);
                } else {
                    input.set(theirPk, 0);
                    input.set(myPk, 32);
                }
                const hash = sodium.crypto_generichash(32, input, null);
                const { WORD_LIST } = await import("@/lib/crypto/verifyFriend");
                words = [];
                for (let i = 0; i < 6; i++) {
                    words.push(WORD_LIST[hash[i]]);
                }
            }

            setVerifyModal({ type: "view", userId, displayName, words });
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to compute security code");
        }
    }, [state]);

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

        // Client-side guard mirrors the server rule (>=3 chars before '@' + domain)
        // so the user gets a friendly message instead of a raw 422 response.
        if (!/^.{3,}@.+$/.test(email)) {
            setError(t("friends.search_invalid_email"));
            setSearchResults([]);
            return;
        }

        setSearching(true);
        setError(null);
        try {
            const res = await api.searchUsers(email);
            setSearchResults(res.users || []);
        } catch (err) {
            // Prefer the server-provided validation message when available,
            // otherwise fall back to a localized generic message.
            const message = err instanceof Error ? err.message : "";
            const isGenericApiError = !message || /^API error: \d+$/.test(message);
            setError(isGenericApiError ? t("friends.search_failed") : message);
            setSearchResults([]);
        } finally {
            setSearching(false);
        }
    }, [searchQuery, t]);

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
        <div id="main-content" className="min-h-screen">
            <div className="psychedelic-bg text-white py-12">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                    <h1 className="text-3xl font-bold">{t("friends.title")}</h1>
                </div>
            </div>

            <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
                {error && (
                    <div className="mb-6 p-4 rounded-xl text-sm font-medium bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300" role="alert">
                        {error}
                    </div>
                )}

                {/* Search */}
                <div className="flex gap-2 mb-8">
                    <div className="relative flex-1">
                        <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-zinc-400" />
                        <input
                            type="email"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            onKeyDown={(e) => { if (e.key === "Enter") handleSearch(); }}
                            placeholder={t("friends.search_by_email")}
                            className="w-full pl-10 pr-4 py-3 bg-white dark:bg-zinc-900 border border-purple-200 dark:border-purple-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-400 text-zinc-900 dark:text-zinc-100"
                            aria-label={t("friends.search_by_email")}
                        />
                    </div>
                    <Button
                        variant="primary"
                        size="sm"
                        onClick={handleSearch}
                        loading={searching}
                        leftIcon={<Search className="h-4 w-4" />}
                    >
                        {t("friends.search")}
                    </Button>
                </div>

                {/* Search Results */}
                {searchResults !== null && (
                    <div className="mb-8">
                        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100 mb-4 flex items-center gap-2">
                            <UserPlus className="h-5 w-5 text-green-500" />
                            {t("friends.search_results")}
                        </h2>
                        {searchResults.length === 0 ? (
                            <p className="text-zinc-500 dark:text-zinc-400 text-center py-6">{t("friends.no_users_found")}</p>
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
                                            {addingFriend === user.user_id ? t("friends.computing") : t("friends.add_friend")}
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
                                            {acceptingId === req.friend_request_id ? t("friends.verifying") : t("friends.accept")}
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

                {/* Friend List */}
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
                                    <div className="flex items-start justify-between">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="h-10 w-10 rounded-full psychedelic-bg flex items-center justify-center text-white font-bold shrink-0">
                                                {f.user.display_name?.[0]?.toUpperCase() || "?"}
                                            </div>
                                            <div className="min-w-0">
                                                <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">{f.user.display_name}</p>
                                                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                                                    {t("friends.friend_list")} · {formatDate(f.created_at)}
                                                </p>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button
                                                onClick={() => handleShowSecurityCode(f.user.user_id, f.user.display_name)}
                                                className="p-2 text-zinc-400 hover:text-purple-500 transition-colors rounded-lg hover:bg-purple-50 dark:hover:bg-purple-900/20"
                                                aria-label={t("friends.security_code")}
                                                title={t("friends.show_security_code")}
                                            >
                                                <Shield className="h-4 w-4" />
                                            </button>
                                            <button
                                                onClick={() => setRemoveConfirm(f.friendship_id)}
                                                className="p-2 text-zinc-400 hover:text-red-500 transition-colors rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20"
                                                aria-label={t("friends.remove")}
                                            >
                                                <UserX className="h-4 w-4" />
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </div>

            {/* Verification Modal */}
            <VerifyFriendModal
                open={verifyModal !== null}
                displayName={verifyModal?.displayName || ""}
                words={verifyModal?.words || []}
                loading={verifyLoading}
                readonly={verifyModal?.type === "view"}
                onConfirm={handleVerifyConfirm}
                onCancel={handleVerifyCancel}
            />

            {/* Remove Friend Confirmation */}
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
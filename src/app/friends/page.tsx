"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Check, X as XIcon, Users, MessageCircle, Clock, UserX, UserPlus, Mail, Shield } from "@/components/ui/icons";
import { useAuth } from "@/components/providers/AuthProvider";
import { useTranslation } from "@/lib/i18n";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/Modal";
import { api, ApiOfflineError, FriendshipListItem, FriendRequestIncomingItem, FriendRequestOutgoingItem, UserSummary } from "@/lib/api";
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
        type: "accept" | "view";
        userId: string;
        displayName: string;
        words: string[];
        identityChanged?: boolean;
        oldFingerprint?: string;
        newFingerprint?: string;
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
        senderIdentityVersion: number;
        identityChanged: boolean;
        senderIdentity: import("@/lib/crypto/identityPin").IdentityLike;
    } | null>(null);

    // Stable owner id for the local TOFU pin namespace. Pins are scoped per
    // signed-in account, so multiple accounts on one browser do not share them.
    const ownerUserId = state.stage === "authenticated" ? state.userId : null;

    useEffect(() => {
        if (state.stage === "unauthenticated") {
            router.replace("/auth/login");
        } else if (state.stage === "authenticated" && state.masterKey === null) {
            router.replace("/auth/master-key");
        }
    }, [state.stage, state, router]);

    /**
     * Complete any outgoing handshake whose reply has arrived.
     *
     * The initiator cannot derive the shared secret until the responder accepts
     * and posts its ephemeral key. Pending handshakes are stored locally, so we
     * can finish them on the next visit.
     */
    const completePendingHandshakes = useCallback(async () => {
        if (state.stage !== "authenticated" || !state.masterKey) return;
        const masterKey = state.masterKey;
        const ownerId = state.userId;

        const {
            listPendingHandshakes,
            removePendingHandshake,
            completeInitiatorHandshake,
            storeSharedSecret,
            storePendingHandshake,
            resolvePendingHandshakeKey,
            wrapPendingHandshakeKey,
            syncSharedSecretsToServer,
        } = await import("@/lib/crypto/friends");
        const { resolveIdentityFromWrapped } = await import("@/lib/crypto/identity");
        const { identityBundleAad } = await import("@/lib/crypto/aad");
        const { computeVerificationWords } = await import("@/lib/crypto/verifyFriend");
        const { fromBase64, toBase64 } = await import("@/lib/crypto/utils");

        // Shared secrets created before upload retries existed must not remain
        // local-only. Upload any missing wrapped copies before continuing.
        try {
            const synced = await syncSharedSecretsToServer(masterKey, ownerId);
            if (synced.failed > 0) {
                console.warn(
                    `${synced.failed} shared secret(s) could not be uploaded`,
                );
            }
        } catch (err) {
            console.warn("Failed to sync shared secrets to the server", err);
        }

        const pendingList = await listPendingHandshakes();
        let outgoingRequests: FriendRequestOutgoingItem[] = [];
        let outgoingAvailable = false;
        try {
            const res = await api.getOutgoingRequests(200);
            outgoingRequests = res.requests;
            outgoingAvailable = true;
        } catch {
            // Older server or a transient failure: keep local pending rows and
            // do not prune anything based on an incomplete list.
        }
        if (pendingList.length === 0 && outgoingRequests.length === 0) return;

        const myIdentity = await api.getCryptoIdentity();
        const identity = await resolveIdentityFromWrapped(
            masterKey,
            myIdentity.private_keys_wrapped_by_master,
            identityBundleAad(
                ownerId,
                myIdentity.identity_version,
                myIdentity.signing_public_key_b64,
                myIdentity.key_agreement_public_key_b64,
            ),
        );
        const mySigningPkB64 = toBase64(identity.signingKey.publicKey);
        const outgoingById = new Map(
            outgoingRequests.map((req) => [req.friend_request_id, req]),
        );

        // Never leave a handshake key only in this browser. Legacy pending rows
        // stored the plaintext EK_A; wrap it and upload it now. Rows that already
        // have a wrapped key but no server copy are retried here too.
        if (outgoingAvailable) {
            for (const pending of pendingList) {
                const outgoing = outgoingById.get(pending.friendRequestId);
                if (!outgoing) continue; // pruned below

                if (pending.ephemeralPrivateKeyB64) {
                    try {
                        const wrapped = await wrapPendingHandshakeKey(
                            masterKey,
                            fromBase64(pending.ephemeralPrivateKeyB64),
                            ownerId,
                            pending.friendRequestId,
                            pending.recipientUserId,
                        );
                        await api.putPendingEphemeralKey(
                            pending.friendRequestId,
                            wrapped,
                        );
                        pending.wrappedEphemeralPrivateKey = wrapped;
                        delete pending.ephemeralPrivateKeyB64;
                        await storePendingHandshake(pending);
                    } catch (err) {
                        console.warn(
                            "Failed to encrypt/upload legacy pending handshake",
                            pending.friendRequestId,
                            err,
                        );
                    }
                } else if (
                    pending.wrappedEphemeralPrivateKey &&
                    !outgoing.has_wrapped_ephemeral_key
                ) {
                    try {
                        await api.putPendingEphemeralKey(
                            pending.friendRequestId,
                            pending.wrappedEphemeralPrivateKey,
                        );
                    } catch (err) {
                        console.warn(
                            "Failed to upload wrapped pending handshake",
                            pending.friendRequestId,
                            err,
                        );
                    }
                }
            }
        }

        // Restore outgoing handshakes that were started on another device (or
        // before IndexedDB was cleared) from the wrapped key on the server.
        const localIds = new Set(pendingList.map((p) => p.friendRequestId));
        for (const outgoing of outgoingRequests) {
            if (!outgoing.has_wrapped_ephemeral_key) continue;
            if (localIds.has(outgoing.friend_request_id)) continue;

            const createdAt = Date.parse(outgoing.created_at);
            if (
                Number.isFinite(createdAt) &&
                Date.now() - createdAt > 30 * 24 * 60 * 60 * 1000
            ) {
                await api
                    .deletePendingEphemeralKey(outgoing.friend_request_id)
                    .catch(() => {});
                continue;
            }

            try {
                const keyRes = await api.getPendingEphemeralKey(
                    outgoing.friend_request_id,
                );
                const recipientIdentity = await api.getUserIdentity(
                    outgoing.to_user.user_id,
                );
                const restored = {
                    friendRequestId: outgoing.friend_request_id,
                    recipientUserId: outgoing.to_user.user_id,
                    recipientDisplayName: outgoing.to_user.display_name,
                    wrappedEphemeralPrivateKey: keyRes.wrapped_ephemeral_private_key,
                    initiatorSigningPublicKeyB64: mySigningPkB64,
                    recipientSigningPublicKeyB64:
                        recipientIdentity.signing_public_key_b64,
                    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
                };
                await storePendingHandshake(restored);
                pendingList.push(restored);
                localIds.add(outgoing.friend_request_id);
            } catch (err) {
                const statusCode = (err as { statusCode?: number }).statusCode;
                if (statusCode !== 404) {
                    console.warn(
                        "Failed to restore pending handshake",
                        outgoing.friend_request_id,
                        err,
                    );
                }
            }
        }

        // Drop local pending rows whose request is no longer pending/active on
        // the server (rejected, cancelled, or the friendship was removed).
        // Skip this when the server list may have been truncated.
        if (outgoingAvailable && outgoingRequests.length < 200) {
            const outgoingIds = new Set(
                outgoingRequests.map((req) => req.friend_request_id),
            );
            for (let i = pendingList.length - 1; i >= 0; i--) {
                const pending = pendingList[i];
                if (outgoingIds.has(pending.friendRequestId)) continue;
                await removePendingHandshake(pending.friendRequestId);
                pendingList.splice(i, 1);
            }
        }

        for (const pending of pendingList) {
            try {
                if (Date.now() - pending.createdAt > 30 * 24 * 60 * 60 * 1000) {
                    // Give up on requests that were never answered.
                    await removePendingHandshake(pending.friendRequestId);
                    await api
                        .deletePendingEphemeralKey(pending.friendRequestId)
                        .catch(() => {});
                    continue;
                }

                const handshakeRes = await api.getHandshakeMessages(pending.friendRequestId);
                const reply = handshakeRes.messages
                    .map((m) => m.handshake_message)
                    .find((h) => h.type === "handshake-v3" && Boolean(h.payload_cipher));
                if (!reply?.payload_cipher) continue; // not accepted yet

                let ephemeralPrivateKey: Uint8Array | null;
                try {
                    ephemeralPrivateKey = await resolvePendingHandshakeKey(
                        masterKey,
                        pending,
                        ownerId,
                    );
                } catch {
                    // The local wrapped key may use a previous Master Key.
                    // Drop it so the re-wrapped server copy can be restored on
                    // the next load instead of blocking the handshake forever.
                    await removePendingHandshake(pending.friendRequestId);
                    continue;
                }
                if (!ephemeralPrivateKey) {
                    console.warn(
                        "Pending handshake has no usable ephemeral key",
                        pending.friendRequestId,
                    );
                    continue;
                }

                const recipientIdentity = await api.getUserIdentity(pending.recipientUserId);
                const sharedSecret = await completeInitiatorHandshake({
                    initiatorSigningPublicKeyB64: pending.initiatorSigningPublicKeyB64,
                    recipientSigningPublicKeyB64: recipientIdentity.signing_public_key_b64,
                    initiatorAgreementPrivateKey: identity.keyAgreementKey.privateKey,
                    initiatorEphemeralPrivateKey: ephemeralPrivateKey,
                    recipientAgreementPublicKeyB64: recipientIdentity.key_agreement_public_key_b64,
                    recipientEphemeralPublicKeyB64: reply.sender_ephemeral_public_key_b64,
                    recipientPayloadCipher: reply.payload_cipher,
                    recipientSignatureB64: reply.signature_b64,
                });

                const uploaded = await storeSharedSecret(
                    pending.recipientUserId,
                    sharedSecret,
                    ownerId,
                    masterKey,
                );
                if (!uploaded) {
                    // Keep the wrapped EK so a later load can retry. Do not
                    // show the handshake as complete while the secret exists
                    // only in memory.
                    setError(t("friends.secret_upload_failed"));
                    continue;
                }

                await removePendingHandshake(pending.friendRequestId);
                await api
                    .deletePendingEphemeralKey(pending.friendRequestId)
                    .catch(() => {});

                const words = await computeVerificationWords(
                    pending.initiatorSigningPublicKeyB64,
                    recipientIdentity.signing_public_key_b64,
                    sharedSecret,
                );
                setVerifyModal({
                    type: "view",
                    userId: pending.recipientUserId,
                    displayName:
                        pending.recipientDisplayName ||
                        recipientIdentity.display_name ||
                        t("common.user"),
                    words,
                });
            } catch (err) {
                const statusCode = (err as { statusCode?: number }).statusCode;
                if (statusCode === 404) {
                    // Request was rejected/cancelled; stop tracking it.
                    await removePendingHandshake(pending.friendRequestId);
                    await api
                        .deletePendingEphemeralKey(pending.friendRequestId)
                        .catch(() => {});
                } else {
                    console.warn("Failed to complete pending handshake", pending.friendRequestId, err);
                }
            }
        }
    }, [state, t]);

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
            await completePendingHandshakes();
        } catch (err) {
            if (err instanceof ApiOfflineError) {
                setError(t("error.offline"));
            }
        } finally {
            setLoading(false);
        }
    }, [t, completePendingHandshakes]);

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
        setVerifyLoading(false);
    }, [verifyModal]);

    const handleVerifyConfirm = useCallback(async () => {
        if (!verifyModal) return;
        setVerifyLoading(true);
        setError(null);

        try {
            if (!ownerUserId) {
                throw new Error(t("errors.not_authenticated"));
            }

            const {
                markIdentityVerified,
                trustChangedIdentity,
            } = await import("@/lib/crypto/identityPin");

            if (verifyModal.type === "view") {
                // The user just confirmed the six words for an existing friend.
                await markIdentityVerified(ownerUserId, verifyModal.userId);
                return;
            }

            if (verifyModal.type === "accept" && pendingAccept) {
                if (pendingAccept.identityChanged) {
                    await trustChangedIdentity(ownerUserId, pendingAccept.senderIdentity);
                } else {
                    await markIdentityVerified(ownerUserId, pendingAccept.userId);
                }

                // Post reply handshake message
                await api.postHandshakeMessage(pendingAccept.requestId, {
                    type: "handshake-v3",
                    sender_identity_version: pendingAccept.senderIdentityVersion,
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
            setVerifyLoading(false);
        }
    }, [verifyModal, pendingAccept, loadData, t, ownerUserId]);

    // ── Accept (responder step: verify, derive secret, show verification) ─────

    const handleAccept = useCallback(async (requestId: string, fromUserId: string) => {
        setAcceptingId(requestId);
        setError(null);
        try {
            const handshakeRes = await api.getHandshakeMessages(requestId);
            if (state.stage !== "authenticated" || !state.masterKey) {
                throw new Error(t("errors.missing_handshake_data"));
            }
            const masterKey = state.masterKey;

            const { acceptResponderHandshake, storeSharedSecret } = await import("@/lib/crypto/friends");
            const { computeVerificationWords } = await import("@/lib/crypto/verifyFriend");
            const { resolveIdentityFromWrapped } = await import("@/lib/crypto/identity");
            const { identityBundleAad } = await import("@/lib/crypto/aad");
            const { toBase64 } = await import("@/lib/crypto/utils");

            if (!ownerUserId) {
                throw new Error(t("errors.not_authenticated"));
            }

            // The initiator's initial message is the incoming v3 message with no
            // payload: the secret cannot exist until we reply.
            const initial = handshakeRes.messages
                .filter((m) => m.direction === "incoming")
                .map((m) => m.handshake_message)
                .find((h) => h.type === "handshake-v3" && !h.payload_cipher);
            if (!initial) {
                throw new Error(t("errors.handshake_message_not_found"));
            }

            // Resolve our long-lived identity keys from the master-key-wrapped bundle.
            const myIdentity = await api.getCryptoIdentity();
            const identity = await resolveIdentityFromWrapped(
                masterKey,
                myIdentity.private_keys_wrapped_by_master,
                identityBundleAad(
                    ownerUserId,
                    myIdentity.identity_version,
                    myIdentity.signing_public_key_b64,
                    myIdentity.key_agreement_public_key_b64,
                ),
            );
            const mySigningPkB64 = toBase64(identity.signingKey.publicKey);

            // Get the initiator's identity public keys from the server.
            const senderIdentity = await api.getUserIdentity(fromUserId);

            const result = await acceptResponderHandshake({
                initiatorSigningPublicKeyB64: senderIdentity.signing_public_key_b64,
                initiatorAgreementPublicKeyB64: senderIdentity.key_agreement_public_key_b64,
                initiatorEphemeralPublicKeyB64: initial.sender_ephemeral_public_key_b64,
                initiatorSignatureB64: initial.signature_b64,
                recipientSigningPublicKeyB64: mySigningPkB64,
                recipientSigningPrivateKey: identity.signingKey.privateKey,
                recipientAgreementPrivateKey: identity.keyAgreementKey.privateKey,
            });

            // Local TOFU: compare the sender's long-lived keys with the pin from
            // the first time this device saw them. This runs after the handshake
            // signature is verified, so we never pin an identity that did not
            // authenticate the handshake. A mismatch is not fatal yet — the new
            // safety code is still shown for out-of-band verification, but the pin
            // is only overwritten after the user confirms it.
            const {
                pinOrVerifyIdentity,
                IdentityKeyChangedError,
                fingerprintIdentity,
                fingerprintPin,
            } = await import("@/lib/crypto/identityPin");

            let identityChanged = false;
            let oldFingerprint: string | undefined;
            let newFingerprint: string | undefined;
            try {
                await pinOrVerifyIdentity(ownerUserId, senderIdentity);
            } catch (err) {
                if (err instanceof IdentityKeyChangedError) {
                    identityChanged = true;
                    oldFingerprint = await fingerprintPin(err.pinned);
                    newFingerprint = await fingerprintIdentity(err.current);
                } else {
                    throw err;
                }
            }

            // Upload the wrapped shared secret before continuing. If this
            // fails, abort instead of leaving a local-only shared secret.
            const uploaded = await storeSharedSecret(
                fromUserId,
                result.sharedSecret,
                ownerUserId,
                masterKey,
            );
            if (!uploaded) {
                throw new Error(t("friends.secret_upload_failed"));
            }

            const words = await computeVerificationWords(
                mySigningPkB64,
                senderIdentity.signing_public_key_b64,
                result.sharedSecret,
            );

            const displayName = senderIdentity.display_name || t("common.user");
            setPendingAccept({
                requestId,
                userId: fromUserId,
                displayName,
                replyEphemeralPubB64: result.ephemeralPublicKeyB64,
                replyCipher: result.payloadCipher,
                replySignatureB64: result.signatureB64,
                senderIdentityVersion: myIdentity.identity_version,
                identityChanged,
                senderIdentity,
            });
            setVerifyModal({
                type: "accept",
                userId: fromUserId,
                displayName,
                words,
                identityChanged,
                oldFingerprint,
                newFingerprint,
            });
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_compute_shared_secret"));
        } finally {
            setAcceptingId(null);
        }
    }, [state, ownerUserId, t]);

    // ── Send Friend Request (initiator step 1) ─────────────────────────

    const handleAddFriend = useCallback(async (userId: string) => {
        setAddingFriend(userId);
        setError(null);
        try {
            const {
                startInitiatorHandshake,
                storePendingHandshake,
                wrapPendingHandshakeKey,
            } = await import("@/lib/crypto/friends");
            const { resolveIdentityFromWrapped } = await import("@/lib/crypto/identity");
            const { identityBundleAad } = await import("@/lib/crypto/aad");
            const { fromBase64, toBase64 } = await import("@/lib/crypto/utils");

            if (state.stage !== "authenticated" || !state.masterKey) {
                throw new Error(t("errors.master_key_required_for_agreement"));
            }
            const masterKey = state.masterKey;

            // Fetch the recipient's long-lived public identity. There are no
            // prekeys to claim: the responder will contribute its ephemeral key
            // when it accepts.
            const recipientIdentity = await api.getUserIdentity(userId);
            if (!ownerUserId) {
                throw new Error(t("errors.not_authenticated"));
            }

            // Local TOFU: a changed identity is a hard stop on the send path
            // because we cannot show a new safety code until the reply arrives.
            const {
                pinOrVerifyIdentity,
                IdentityKeyChangedError,
                fingerprintIdentity,
                fingerprintPin,
            } = await import("@/lib/crypto/identityPin");
            try {
                await pinOrVerifyIdentity(ownerUserId, recipientIdentity);
            } catch (err) {
                if (err instanceof IdentityKeyChangedError) {
                    const oldFp = await fingerprintPin(err.pinned);
                    const newFp = await fingerprintIdentity(err.current);
                    throw new Error(
                        t("friends.identity_changed_view", {
                            name: recipientIdentity.display_name || t("common.user"),
                            oldFingerprint: oldFp,
                            newFingerprint: newFp,
                        }),
                    );
                }
                throw err;
            }

            const myIdentity = await api.getCryptoIdentity();
            const identity = await resolveIdentityFromWrapped(
                masterKey,
                myIdentity.private_keys_wrapped_by_master,
                identityBundleAad(
                    ownerUserId,
                    myIdentity.identity_version,
                    myIdentity.signing_public_key_b64,
                    myIdentity.key_agreement_public_key_b64,
                ),
            );
            const mySigningPkB64 = toBase64(identity.signingKey.publicKey);

            const started = await startInitiatorHandshake({
                initiatorSigningPublicKeyB64: mySigningPkB64,
                initiatorSigningPrivateKey: identity.signingKey.privateKey,
                recipientSigningPublicKeyB64: recipientIdentity.signing_public_key_b64,
            });

            const user = searchResults?.find((u) => u.user_id === userId);
            const displayName =
                user?.display_name ||
                recipientIdentity.display_name ||
                recipientIdentity.signing_public_key_b64.slice(0, 8);

            const res = await api.sendRequest({
                to_user_id: userId,
                handshake_message: {
                    type: "handshake-v3",
                    sender_identity_version: myIdentity.identity_version,
                    sender_ephemeral_public_key_b64: started.ephemeralPublicKeyB64,
                    signature_b64: started.signatureB64,
                },
            });

            // The request id is part of the AAD, so wrap after the server creates
            // the request. If the upload fails, completePendingHandshakes retries it.
            const wrappedEphemeralPrivateKey = await wrapPendingHandshakeKey(
                masterKey,
                fromBase64(started.ephemeralPrivateKeyB64),
                ownerUserId,
                res.friend_request_id,
                userId,
            );
            try {
                await api.putPendingEphemeralKey(
                    res.friend_request_id,
                    wrappedEphemeralPrivateKey,
                );
            } catch (err) {
                console.warn(
                    "Failed to upload wrapped pending handshake",
                    res.friend_request_id,
                    err,
                );
            }

            // Keep the wrapped ephemeral private key until the responder replies.
            // The plaintext key never touches IndexedDB; a copy also lives on the
            // server so this handshake can be finished on another device.
            await storePendingHandshake({
                friendRequestId: res.friend_request_id,
                recipientUserId: userId,
                recipientDisplayName: displayName,
                wrappedEphemeralPrivateKey,
                initiatorSigningPublicKeyB64: mySigningPkB64,
                recipientSigningPublicKeyB64: recipientIdentity.signing_public_key_b64,
                createdAt: Date.now(),
            });

            setSearchResults((prev) =>
                prev?.filter((u) => u.user_id !== userId) || null,
            );
            setError(t("friends.friend_request_sent", { name: displayName }));
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_send_friend_request"));
        } finally {
            setAddingFriend(null);
        }
    }, [state, ownerUserId, searchResults, t]);

    // ── View Security Code (for existing friends) ─────────────────────

    const handleShowSecurityCode = useCallback(async (userId: string, displayName: string) => {
        setError(null);
        try {
            const { loadSharedSecret } = await import("@/lib/crypto/friends");
            const { computeVerificationWords } = await import("@/lib/crypto/verifyFriend");
            const { resolveIdentityFromWrapped } = await import("@/lib/crypto/identity");
            const { identityBundleAad } = await import("@/lib/crypto/aad");
            const { toBase64 } = await import("@/lib/crypto/utils");

            if (state.stage !== "authenticated" || !state.masterKey) {
                throw new Error(t("errors.master_key_required"));
            }

            if (!ownerUserId) {
                throw new Error(t("errors.not_authenticated"));
            }

            // Resolve our long-lived identity keys from the master-key-wrapped bundle.
            const myIdentity = await api.getCryptoIdentity();
            const identity = await resolveIdentityFromWrapped(
                state.masterKey,
                myIdentity.private_keys_wrapped_by_master,
                identityBundleAad(
                    ownerUserId,
                    myIdentity.identity_version,
                    myIdentity.signing_public_key_b64,
                    myIdentity.key_agreement_public_key_b64,
                ),
            );
            const mySigningPkB64 = toBase64(identity.signingKey.publicKey);

            // Get friend's identity from server
            const friendIdentity = await api.getUserIdentity(userId);

            // A changed identity makes the stored shared secret (and therefore
            // the old safety code) invalid. Block the view instead of showing a
            // code that cannot be meaningfully compared.
            const {
                pinOrVerifyIdentity,
                IdentityKeyChangedError,
                fingerprintIdentity,
                fingerprintPin,
            } = await import("@/lib/crypto/identityPin");
            try {
                await pinOrVerifyIdentity(ownerUserId, friendIdentity);
            } catch (err) {
                if (err instanceof IdentityKeyChangedError) {
                    const oldFp = await fingerprintPin(err.pinned);
                    const newFp = await fingerprintIdentity(err.current);
                    throw new Error(
                        t("friends.identity_changed_view", {
                            name: displayName,
                            oldFingerprint: oldFp,
                            newFingerprint: newFp,
                        }),
                    );
                }
                throw err;
            }

            // The safety code MUST include the shared secret. A public-keys-only
            // fallback produces different words from the ones shown during the
            // handshake, which is worse than showing no code at all.
            const sharedSecret = await loadSharedSecret(userId, ownerUserId, state.masterKey);
            if (!sharedSecret) {
                throw new Error(t("errors.shared_secret_missing"));
            }

            const words = await computeVerificationWords(
                mySigningPkB64,
                friendIdentity.signing_public_key_b64,
                sharedSecret,
            );

            setVerifyModal({ type: "view", userId, displayName, words });
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_compute_security_code"));
        }
    }, [state, ownerUserId, t]);

    const handleReject = async (requestId: string) => {
        try {
            await api.rejectRequest(requestId);
            setRequests((prev) => prev.filter((r) => r.friend_request_id !== requestId));
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_reject_request"));
        }
    };

    const handleRemoveConfirm = async () => {
        if (!removeConfirm) return;
        try {
            await api.removeFriend(removeConfirm);
            setFriends((prev) => prev.filter((f) => f.friendship_id !== removeConfirm));
        } catch (err) {
            setError(err instanceof Error ? err.message : t("errors.failed_remove_friend"));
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
            const isGenericApiError = !message || /^(?:API error|API 錯誤)[:：]\s*\d+$/.test(message);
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
            <div data-testid="friends-loading" className="flex flex-1 items-center justify-center min-h-screen">
                <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
            </div>
        );
    }

    return (
        <div id="main-content" data-testid="friends-page" className="min-h-screen">
            <div className="psychedelic-bg text-white py-12">
                <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
                    <h1 className="text-3xl font-bold">{t("friends.title")}</h1>
                </div>
            </div>

            <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
                {error && (
                    <div data-testid="friends-error" className="mb-6 p-4 rounded-xl text-sm font-medium bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300" role="alert">
                        {error}
                    </div>
                )}

                {/* Search */}
                <div className="flex gap-2 mb-8">
                    <div className="relative flex-1">
                        <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-zinc-400" />
                        <input
                            type="email"
                            data-testid="friends-search-input"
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
                        data-testid="friends-search-button"
                        onClick={handleSearch}
                        loading={searching}
                        leftIcon={<Search className="h-4 w-4" />}
                    >
                        {t("friends.search")}
                    </Button>
                </div>

                {/* Search Results */}
                {searchResults !== null && (
                    <div data-testid="friends-search-results" className="mb-8">
                        <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100 mb-4 flex items-center gap-2">
                            <UserPlus className="h-5 w-5 text-green-500" />
                            {t("friends.search_results")}
                        </h2>
                        {searchResults.length === 0 ? (
                            <p data-testid="friends-search-empty" className="text-zinc-500 dark:text-zinc-400 text-center py-6">{t("friends.no_users_found")}</p>
                        ) : (
                            <div className="space-y-3">
                                {searchResults.map((user) => (
                                    <div
                                        key={user.user_id}
                                        data-testid={`friends-search-result-${user.user_id}`}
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
                                            data-testid={`friends-add-friend-button-${user.user_id}`}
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
                    <div data-testid="friends-incoming-requests" className="mb-12">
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
                                    data-testid={`friends-incoming-request-${req.friend_request_id}`}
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
                                            data-testid={`friends-accept-request-button-${req.friend_request_id}`}
                                            onClick={() => handleAccept(req.friend_request_id, req.from_user.user_id)}
                                            loading={acceptingId === req.friend_request_id}
                                            leftIcon={<Check className="h-4 w-4" />}
                                        >
                                            {acceptingId === req.friend_request_id ? t("friends.verifying") : t("friends.accept")}
                                        </Button>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            data-testid={`friends-reject-request-button-${req.friend_request_id}`}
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
                <div data-testid="friends-list-section">
                    <h2 className="text-xl font-semibold text-zinc-900 dark:text-zinc-100 mb-4 flex items-center gap-2">
                        <Users className="h-5 w-5 text-purple-500" />
                        {t("friends.friend_list")}
                        <span className="text-sm font-normal text-zinc-400 bg-purple-100 dark:bg-purple-900/30 px-2 py-0.5 rounded-full">
                            {friends.length}
                        </span>
                    </h2>

                    {loading ? (
                        <div data-testid="friends-list-loading" className="flex justify-center py-8">
                            <div className="h-8 w-8 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                        </div>
                    ) : filteredFriends.length === 0 ? (
                        <div data-testid="friends-empty-state" className="text-center py-12 bg-white dark:bg-zinc-900 rounded-2xl psychedelic-border">
                            <Users className="h-16 w-16 text-zinc-300 dark:text-zinc-600 mx-auto mb-4" />
                            <p className="text-zinc-500 dark:text-zinc-400 text-lg mb-4">
                                {searchQuery ? t("friends.no_matching") : t("friends.no_friends")}
                            </p>
                        </div>
                    ) : (
                        <div data-testid="friends-list" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                            {filteredFriends.map((f) => (
                                <div
                                    key={f.friendship_id}
                                    data-testid={`friend-card-${f.friendship_id}`}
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
                                                data-testid={`friend-security-code-button-${f.user.user_id}`}
                                                className="p-2 text-zinc-400 hover:text-purple-500 transition-colors rounded-lg hover:bg-purple-50 dark:hover:bg-purple-900/20"
                                                aria-label={t("friends.security_code")}
                                                title={t("friends.show_security_code")}
                                            >
                                                <Shield className="h-4 w-4" />
                                            </button>
                                            <button
                                                onClick={() => setRemoveConfirm(f.friendship_id)}
                                                data-testid={`friend-remove-button-${f.friendship_id}`}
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
                identityChanged={verifyModal?.identityChanged}
                oldFingerprint={verifyModal?.oldFingerprint}
                newFingerprint={verifyModal?.newFingerprint}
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
                testId="friends-remove-confirm-modal"
            />
        </div>
    );
}

export default function FriendsPage() {
    return (
        <Suspense
            fallback={
                <div data-testid="friends-suspense-loading" className="flex flex-1 items-center justify-center min-h-screen">
                    <div className="h-12 w-12 rounded-full border-4 border-purple-500 border-t-transparent animate-spin" />
                </div>
            }
        >
            <FriendsContent />
        </Suspense>
    );
}
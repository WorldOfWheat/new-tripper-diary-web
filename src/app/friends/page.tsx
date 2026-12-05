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
        protocolType: "handshake-v1" | "handshake-v2";
        senderIdentityVersion: number;
        identityChanged: boolean;
        senderIdentity: import("@/lib/crypto/identityPin").IdentityLike;
    } | null>(null);

    const [pendingSend, setPendingSend] = useState<{
        userId: string;
        displayName: string;
        payload: import("@/lib/api").CreateFriendRequestRequest;
        identityChanged: boolean;
        recipientIdentity: import("@/lib/crypto/identityPin").IdentityLike;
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
            if (!ownerUserId) {
                throw new Error("Not authenticated");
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

            if (verifyModal.type === "send" && pendingSend) {
                // A changed identity is only overwritten after the user explicitly
                // confirmed the new safety code in this modal.
                if (pendingSend.identityChanged) {
                    await trustChangedIdentity(ownerUserId, pendingSend.recipientIdentity);
                } else {
                    await markIdentityVerified(ownerUserId, pendingSend.userId);
                }
                await api.sendRequest(pendingSend.payload);
                setSearchResults((prev) =>
                    prev?.filter((u) => u.user_id !== pendingSend.userId) || null,
                );
                setError(t("friends.friend_request_sent", { name: pendingSend.displayName }));
            } else if (verifyModal.type === "accept" && pendingAccept) {
                if (pendingAccept.identityChanged) {
                    await trustChangedIdentity(ownerUserId, pendingAccept.senderIdentity);
                } else {
                    await markIdentityVerified(ownerUserId, pendingAccept.userId);
                }

                const sodium = (await import("libsodium-wrappers-sumo")).default;
                await sodium.ready;

                // Post reply handshake message
                await api.postHandshakeMessage(pendingAccept.requestId, {
                    type: pendingAccept.protocolType,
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
            setPendingSend(null);
            setVerifyLoading(false);
        }
    }, [verifyModal, pendingSend, pendingAccept, loadData, t, ownerUserId]);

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
            const masterKey = state.masterKey;

            const {
                performReceiverKeyAgreement,
                generateEphemeralKeyPair,
                encryptWithSharedSecret,
                storeSharedSecret,
                signHandshakeTranscript,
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
                masterKey,
                myIdentity.private_keys_wrapped_by_master,
            );
            const keyAgreementPrivateKey = identity.keyAgreementKey.privateKey;
            const signingPrivateKey = identity.signingKey.privateKey;

            // Get sender's identity public keys
            const senderIdentity = await api.getUserIdentity(fromUserId);
            const h = incomingMsg.handshake_message;
            const isV2 = h.type === "handshake-v2";

            // Fetch and unwrap every prekey private key the sender used. A missing
            // private half is a hard error: silently falling back would derive a
            // different secret from the sender (and hide a downgrade attempt).
            const fetchPrekeyPrivate = async (
                prekeyId: number | null | undefined,
            ): Promise<Uint8Array | undefined> => {
                if (prekeyId == null) return undefined;
                try {
                    const wrapped = await api.getPrekeyPrivateKey(prekeyId);
                    return await unwrapPrekeyPrivateKey(masterKey, wrapped);
                } catch (err) {
                    console.error(`Prekey ${prekeyId} could not be unwrapped`, err);
                    throw new Error(
                        `無法取得 prekey ${prekeyId} 的私鑰；為避免降級成較弱的握手，已中止。`,
                    );
                }
            };

            if (isV2 && h.recipient_prekey_id == null) {
                throw new Error("handshake-v2 is missing the signed-prekey id");
            }

            const signedPrekeyPrivateKey = await fetchPrekeyPrivate(h.recipient_prekey_id);
            const oneTimePrekeyPrivateKey = await fetchPrekeyPrivate(
                h.recipient_one_time_prekey_id,
            );

            if (isV2 && !signedPrekeyPrivateKey) {
                throw new Error("handshake-v2 requires the signed prekey private key");
            }

            const mySigningPkB64 = toBase64(identity.signingKey.publicKey);
            const context = isV2
                ? {
                    protocol: "tripper-x3dh-v2" as const,
                    initiatorSigningPublicKeyB64: senderIdentity.signing_public_key_b64,
                    recipientSigningPublicKeyB64: mySigningPkB64,
                    recipientSignedPrekeyId: h.recipient_prekey_id ?? null,
                    recipientOneTimePrekeyId: h.recipient_one_time_prekey_id ?? null,
                    payloadCipher: h.payload_cipher,
                }
                : undefined;

            // Perform receiver-side key agreement: derive shared secret
            const sharedSecret = await performReceiverKeyAgreement(
                keyAgreementPrivateKey,
                h.sender_ephemeral_public_key_b64,
                h.signature_b64,
                senderIdentity.signing_public_key_b64,
                senderIdentity.key_agreement_public_key_b64,
                signedPrekeyPrivateKey,
                oneTimePrekeyPrivateKey,
                context,
            );

            if (!ownerUserId) {
                throw new Error("Not authenticated");
            }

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

            // Store shared secret locally AND upload wrapped copy to server
            await storeSharedSecret(fromUserId, sharedSecret, masterKey);

            // Compute verification words
            const words = await computeVerificationWords(
                mySigningPkB64,
                senderIdentity.signing_public_key_b64,
                sharedSecret,
            );

            // Generate our own ephemeral key pair for the reply handshake
            const replyEphemeral = await generateEphemeralKeyPair();

            // Encrypt a reply greeting with the shared secret to prove possession
            const replyGreeting = JSON.stringify({
                type: isV2 ? "handshake-v2" : "handshake-v1",
                timestamp: Date.now(),
            });
            const replyCipher = await encryptWithSharedSecret(
                sharedSecret,
                sodium.from_string(replyGreeting),
            );

            const replyEphemeralPubB64 = sodium.to_base64(
                replyEphemeral.publicKey,
                sodium.base64_variants.ORIGINAL,
            );

            let replySignatureB64: string;
            if (isV2) {
                const replyContext = {
                    protocol: "tripper-x3dh-v2" as const,
                    initiatorSigningPublicKeyB64: mySigningPkB64,
                    recipientSigningPublicKeyB64: senderIdentity.signing_public_key_b64,
                    recipientSignedPrekeyId: null,
                    recipientOneTimePrekeyId: null,
                };
                replySignatureB64 = await signHandshakeTranscript(
                    signingPrivateKey,
                    replyContext,
                    replyEphemeral.publicKey,
                    replyCipher,
                );
            } else {
                const replySignature = sodium.crypto_sign_detached(
                    replyEphemeral.publicKey,
                    signingPrivateKey,
                );
                replySignatureB64 = sodium.to_base64(
                    replySignature,
                    sodium.base64_variants.ORIGINAL,
                );
            }

            // Store pending accept data and show verification modal
            const displayName = senderIdentity.display_name || "User";
            setPendingAccept({
                requestId,
                userId: fromUserId,
                displayName,
                replyEphemeralPubB64,
                replyCipher,
                replySignatureB64,
                protocolType: h.type,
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
            setError(err instanceof Error ? err.message : "Failed to compute shared secret");
        } finally {
            setAcceptingId(null);
        }
    }, [state, ownerUserId]);

    // ── Send Friend Request (Phase 1: compute, show verification) ──────

    const handleAddFriend = useCallback(async (userId: string) => {
        setAddingFriend(userId);
        setError(null);
        try {
            const { performSenderKeyAgreement, storeSharedSecret } = await import("@/lib/crypto/friends");
            const { computeVerificationWords } = await import("@/lib/crypto/verifyFriend");
            const { resolveIdentityFromWrapped } = await import("@/lib/crypto/identity");
            const { verifyPrekeySignature } = await import("@/lib/crypto/prekeys");
            const { toBase64, fromBase64 } = await import("@/lib/crypto/utils");

            if (state.stage !== "authenticated" || !state.masterKey) {
                throw new Error("Master key required for key agreement");
            }
            const masterKey = state.masterKey;

            // Claim the recipient's signed-prekey slot. If this fails we abort.
            // Silently falling back to the legacy single-DH handshake would let a
            // server force a weaker protocol by withholding prekeys.
            let recipientIdentity: import("@/lib/api").ClaimPrekeyResponse | undefined;
            let signedPrekey: import("@/lib/api").Prekey | undefined;
            try {
                const claimed = await api.claimPrekey(userId);
                if (!claimed.one_time_prekey?.public_key_b64) {
                    throw new Error("Recipient has no available prekey");
                }
                recipientIdentity = claimed;
                signedPrekey = claimed.one_time_prekey;
            } catch (err) {
                console.error("Failed to claim a signed prekey", err);
                throw new Error(
                    "對方目前沒有可用的 prekey，無法建立安全連線。請對方重新登入以補充 prekey 後再試。",
                );
            }
            if (!recipientIdentity || !signedPrekey) {
                throw new Error("Failed to obtain the recipient's signed prekey");
            }

            // Optionally claim a second, distinct prekey for the one-time slot.
            // handshake-v2 allows this slot to be absent (3-DH variant).
            let oneTimePrekey: import("@/lib/api").Prekey | undefined;
            try {
                const claimed = await api.claimPrekey(userId);
                const candidate = claimed.one_time_prekey;
                if (
                    candidate?.public_key_b64 &&
                    candidate.prekey_id !== signedPrekey.prekey_id
                ) {
                    oneTimePrekey = candidate;
                }
            } catch {
                // Optional slot unavailable; continue with the signed prekey only.
            }

            // Verify every prekey signature against the recipient's identity key.
            // Without this a malicious server can swap the agreement key + prekey
            // and derive the shared secret itself.
            const recipientSigningPk = fromBase64(recipientIdentity.signing_public_key_b64);
            const signedPrekeyOk = await verifyPrekeySignature(
                recipientSigningPk,
                fromBase64(signedPrekey.public_key_b64),
                signedPrekey.signature_b64,
            );
            if (!signedPrekeyOk) {
                throw new Error(
                    "Prekey signature verification failed; aborting to avoid a key-substitution attack.",
                );
            }
            if (oneTimePrekey) {
                const oneTimeOk = await verifyPrekeySignature(
                    recipientSigningPk,
                    fromBase64(oneTimePrekey.public_key_b64),
                    oneTimePrekey.signature_b64,
                );
                if (!oneTimeOk) {
                    throw new Error(
                        "One-time prekey signature verification failed; aborting to avoid a key-substitution attack.",
                    );
                }
            }

            if (!ownerUserId) {
                throw new Error("Not authenticated");
            }

            // Local TOFU: detect a server-side identity-key substitution after the
            // first time this device saw the recipient. On mismatch we still
            // derive the new safety code for out-of-band verification, but the pin
            // is only updated after the user confirms it. The check runs after the
            // prekey signatures pass, so we never pin an identity whose keys did
            // not authenticate the prekey bundle.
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
                await pinOrVerifyIdentity(ownerUserId, recipientIdentity);
            } catch (err) {
                if (err instanceof IdentityKeyChangedError) {
                    identityChanged = true;
                    oldFingerprint = await fingerprintPin(err.pinned);
                    newFingerprint = await fingerprintIdentity(err.current);
                } else {
                    throw err;
                }
            }

            // Resolve our long-lived identity keys from the master-key-wrapped bundle.
            // Must NOT be re-derived from the master key (see identity.ts).
            const myIdentity = await api.getCryptoIdentity();
            const identity = await resolveIdentityFromWrapped(
                masterKey,
                myIdentity.private_keys_wrapped_by_master,
            );
            const keyAgreementPrivateKey = identity.keyAgreementKey.privateKey;
            const signingPrivateKey = identity.signingKey.privateKey;
            const mySigningPkB64 = toBase64(identity.signingKey.publicKey);

            const context = {
                protocol: "tripper-x3dh-v2" as const,
                initiatorSigningPublicKeyB64: mySigningPkB64,
                recipientSigningPublicKeyB64: recipientIdentity.signing_public_key_b64,
                recipientSignedPrekeyId: signedPrekey.prekey_id,
                recipientOneTimePrekeyId: oneTimePrekey?.prekey_id ?? null,
            };

            // handshake-v2: DH1/DH3 use the signed-prekey slot, DH4 (optional)
            // uses a distinct one-time prekey. The KDF also binds both identities.
            const { ephemeralPublicKeyB64, payloadCipher, signatureB64, sharedSecret } =
                await performSenderKeyAgreement(
                    keyAgreementPrivateKey,
                    signingPrivateKey,
                    recipientIdentity.key_agreement_public_key_b64,
                    signedPrekey.public_key_b64,
                    oneTimePrekey?.public_key_b64,
                    context,
                );

            // Store shared secret locally AND upload wrapped copy to server
            await storeSharedSecret(userId, sharedSecret, masterKey);

            // Compute verification words
            const words = await computeVerificationWords(
                mySigningPkB64,
                recipientIdentity.signing_public_key_b64,
                sharedSecret,
            );

            // Build payload (will be sent on confirm)
            const payload: import("@/lib/api").CreateFriendRequestRequest = {
                to_user_id: userId,
                using_prekey: {
                    prekey_id: signedPrekey.prekey_id,
                    recipient_identity_version: recipientIdentity.identity_version,
                },
                handshake_message: {
                    type: "handshake-v2",
                    sender_identity_version: myIdentity.identity_version,
                    recipient_prekey_id: signedPrekey.prekey_id,
                    recipient_one_time_prekey_id: oneTimePrekey?.prekey_id ?? null,
                    sender_ephemeral_public_key_b64: ephemeralPublicKeyB64,
                    payload_cipher: payloadCipher,
                    signature_b64: signatureB64,
                },
            };

            // Get display name from search results
            const user = searchResults?.find((u) => u.user_id === userId);
            const displayName = user?.display_name || recipientIdentity.signing_public_key_b64.slice(0, 8);

            setPendingSend({
                userId,
                displayName,
                payload,
                identityChanged,
                recipientIdentity,
            });
            setVerifyModal({
                type: "send",
                userId,
                displayName,
                words,
                identityChanged,
                oldFingerprint,
                newFingerprint,
            });
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to send friend request");
        } finally {
            setAddingFriend(null);
        }
    }, [state, ownerUserId, searchResults]);

    // ── View Security Code (for existing friends) ─────────────────────

    const handleShowSecurityCode = useCallback(async (userId: string, displayName: string) => {
        setError(null);
        try {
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

            if (!ownerUserId) {
                throw new Error("Not authenticated");
            }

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
            const sharedSecret = await loadSharedSecret(userId, state.masterKey);
            if (!sharedSecret) {
                throw new Error(
                    "此裝置沒有這位好友的 shared secret，無法顯示安全碼。請重新建立好友關係以重新產生。",
                );
            }

            const words = await computeVerificationWords(
                mySigningPkB64,
                friendIdentity.signing_public_key_b64,
                sharedSecret,
            );

            setVerifyModal({ type: "view", userId, displayName, words });
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to compute security code");
        }
    }, [state, ownerUserId, t]);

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
import type { CipherEnvelope } from './crypto/types';
import { secureStorage } from '@/lib/storage';
import { t } from './i18n';

/** Runtime config injected by the RuntimeConfig server component. */
export interface RuntimeConfig {
  NEXT_PUBLIC_API_URL?: string;
  APP_VERSION?: string;
  GIT_HASH?: string;
}

declare global {
  interface Window {
    __RUNTIME_CONFIG__?: RuntimeConfig;
  }
}

/** Error augmented with the HTTP status code and backend error code. */
export interface ApiError extends Error {
  statusCode?: number;
  errorCode?: string;
}

/**
 * Returns the backend API URL with runtime override support.
 *
 * Priority order:
 * 1. `window.__RUNTIME_CONFIG__.NEXT_PUBLIC_API_URL` — injected by RuntimeConfig
 *    server component at request time (works with Docker env vars).
 * 2. `process.env.NEXT_PUBLIC_API_URL` — baked in at build time (classic Next.js).
 * 3. Fallback to localhost.
 */
export function getApiUrl(): string {
  // Priority:
  // 1. window.__RUNTIME_CONFIG__ — injected by RuntimeConfig server component at request time
  //    (RuntimeConfig reads process.env.API_URL — NOT NEXT_PUBLIC_ — at runtime,
  //     so this works with Docker/k8s runtime env overrides)
  // 2. process.env.API_URL — runtime env (NOT NEXT_PUBLIC_, so NOT inlined at build time)
  // 3. Fallback
  if (typeof window !== 'undefined' && window.__RUNTIME_CONFIG__?.NEXT_PUBLIC_API_URL) {
    return window.__RUNTIME_CONFIG__.NEXT_PUBLIC_API_URL;
  }
  return process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || '';
}

// Export for external consumers. Note: this is evaluated at module load time,
// so for runtime overrides (window.__RUNTIME_CONFIG__), use getApiUrl() instead.
export const API_URL = getApiUrl();

// Custom error to differentiate offline server from other errors
export class ApiOfflineError extends Error {
  constructor() {
    super(t('error.offline'));
    this.name = 'ApiOfflineError';
  }
}

/** Clears stored session and redirects to login */
function redirectToLogin() {
  if (typeof window !== "undefined") {
    secureStorage.clear().catch(() => { });
    // The local full-text index holds decrypted content; drop it with the session.
    import("@/lib/searchIndex")
      .then(({ clearSearchIndex }) => clearSearchIndex())
      .catch(() => { });
  }
  // Use window.location to force full page reload and reset all React state
  if (typeof window !== "undefined" && !window.location.pathname.startsWith("/auth/login")) {
    window.location.href = "/auth/login";
  }
}

/**
 * Extracts a human-readable message from a FastAPI validation error payload.
 *
 * FastAPI's default 422 body is `{ detail: [ { msg, loc, type }, ... ] }`.
 * Pydantic prefixes custom `ValueError` messages with "Value error, " which we
 * strip so the message can be shown to the user as-is.
 */
function extractValidationMessage(detail: unknown): string | null {
  if (!Array.isArray(detail)) return null;
  const messages = detail
    .map((item) => {
      const msg = typeof item?.msg === "string" ? item.msg : "";
      return msg.replace(/^(Value error|Assertion failed),\s*/, "").trim();
    })
    .filter((msg) => msg.length > 0);
  const unique = Array.from(new Set(messages));
  return unique.length > 0 ? unique.join("; ") : null;
}

interface RequestConfig {
  /**
   * Do not treat a 401 as an expired session. Used by public login endpoints
   * (e.g. passkey login complete) where 401 means invalid credentials, not an
   * expired session, so the backend error is surfaced instead of being masked.
   */
  skipSessionExpiry?: boolean;
}

// Safe request wrapper that checks for offline states
async function request<T = unknown>(
  path: string,
  options: RequestInit = {},
  config: RequestConfig = {},
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof Uint8Array || options.body instanceof Blob)) {
    headers.set('Content-Type', 'application/json');
  }

  try {
    const response = await fetch(`${getApiUrl()}/api/v1${path}`, {
      ...options,
      headers,
      credentials: 'include',
    });

    if (response.status === 401 && !config.skipSessionExpiry) {
      redirectToLogin();
      throw new Error(t("errors.session_expired"));
    }

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      // Current backend: { error: { code, message } }
      // Legacy/transitional: { detail: "message" } or { detail: { error: ... } }
      const detail = errBody?.error ? errBody : (errBody?.detail ?? errBody);
      const errorMsg =
        detail?.error?.message ||
        (typeof detail === "string" ? detail : undefined) ||
        detail?.message ||
        extractValidationMessage(detail) ||
        t("errors.api_error", { status: response.status });
      const errorCode = detail?.error?.code || detail?.code || "unknown";
      const err: ApiError = new Error(errorMsg);
      err.statusCode = response.status;
      err.errorCode = errorCode;
      throw err;
    }

    // Handle 204 No Content
    if (response.status === 204) {
      return null as T;
    }

    return (await response.json()) as T;
  } catch (err) {
    // Treat network failure as offline
    if (err instanceof TypeError && err.message.includes('Failed to fetch')) {
      throw new ApiOfflineError();
    }
    throw err;
  }
}

// Compute SHA-256 checksum of bytes in base64 format for S3 uploads
export async function computeSha256Base64(bytes: Uint8Array): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  const hashArray = new Uint8Array(hashBuffer);
  let binary = '';
  for (let i = 0; i < hashArray.byteLength; i++) {
    binary += String.fromCharCode(hashArray[i]);
  }
  return btoa(binary);
}

// ---------------------------------------------------------------------------
// Type definitions matching OpenAPI schemas
// ---------------------------------------------------------------------------

// Auth
export type OAuthProviderName = 'google' | 'github' | 'oidc';

export interface OAuthProvider {
  provider: OAuthProviderName;
  auth_url: string;
}

export interface OAuthProvidersResponse {
  providers: OAuthProvider[];
  registration_enabled: boolean;
}

export interface OAuthCallbackRequest {
  provider: OAuthProviderName;
  code: string;
  redirect_uri: string;
  state: string;
}

export interface UserSummary {
  user_id: string;
  display_name: string;
  email?: string | null;
  avatar_url?: string | null;
}

export interface OAuthCallbackResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: UserSummary;
  onboarding_required: boolean;
}

export interface PasskeyLoginCompleteResponse extends OAuthCallbackResponse {
  /** Master Key envelope wrapped by this passkey's PRF-derived KEK, if set up. */
  key_envelope?: CipherEnvelope | null;
}

export interface PasskeyCredentialSummary {
  credential_id: string;
  display_name: string;
  created_at: string;
  has_key_envelope: boolean;
}

export interface RefreshTokenRequest {
  refresh_token: string;
}

export interface RefreshTokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

// Me
export interface MeResponse {
  user_id: string;
  display_name: string;
  avatar_url?: string | null;
  created_at: string;
}

// Master Key
export interface KDFParams {
  name: 'argon2id';
  m: number;
  t: number;
  p: number;
}

export interface MasterKeyChallengeResponse {
  challenge_id: string;
  challenge_b64: string;
  created_at: string;
  expires_at: string;
  salt_b64?: string | null;
  kdf_m?: number | null;
  kdf_t?: number | null;
  kdf_p?: number | null;
}

export interface MasterKeyVerifierUpsertRequest {
  verifier_version: number;
  kdf_params: KDFParams;
  salt_b64: string;
  verifier_b64: string;
  hint?: string | null;
}

export interface MasterKeyVerifyRequest {
  challenge_id: string;
  proof_b64: string;
}

export interface MasterKeyVerifyResponse {
  valid: boolean;
}

export interface MasterKeyChangeRequest {
  old_challenge_id: string;
  old_proof_b64: string;
  new_verifier: MasterKeyVerifierUpsertRequest;
  new_private_keys_wrapped_by_master: CipherEnvelope;
}

// Recovery passphrase (Master Key envelope wrapped by Argon2id-derived KEK)
export interface RecoveryKeyDataPayload {
  kdf_params: KDFParams;
  salt_b64: string;
  envelope: CipherEnvelope;
}

export interface RecoveryKeyUpsertRequest extends RecoveryKeyDataPayload {
  challenge_id: string;
  proof_b64: string;
}

export interface RecoveryKeyResponse {
  configured: boolean;
  kdf_params?: KDFParams | null;
  salt_b64?: string | null;
  envelope?: CipherEnvelope | null;
  created_at?: string | null;
  updated_at?: string | null;
}

// Crypto Identity
export interface CryptoIdentityUpsertRequest {
  identity_version: number;
  signing_public_key_b64: string;
  key_agreement_public_key_b64: string;
  private_keys_wrapped_by_master: CipherEnvelope;
  device_label: string;
}

export interface CryptoIdentityResponse {
  identity_version: number;
  signing_public_key_b64: string;
  key_agreement_public_key_b64: string;
  private_keys_wrapped_by_master: CipherEnvelope;
  device_label: string;
}

// User identity (public keys only; no prekeys)
export interface UserIdentityResponse {
  user_id: string;
  identity_version: number;
  signing_public_key_b64: string;
  key_agreement_public_key_b64: string;
  display_name?: string | null;
}

// Entries
export interface ApiEntrySummary {
  entry_id: string;
  title: string;
  starred: boolean;
  occurred_on: string;
  visibility?: string;
  word_count?: number;
  tags?: string[];
  created_at: string;
  updated_at: string;
}

export interface TagCount {
  name: string;
  count: number;
}

export interface ListTagsResponse {
  tags: TagCount[];
}

export interface ListEntriesResponse {
  entries: ApiEntrySummary[];
  next_cursor?: string | null;
}

export interface ApiEntryDetail {
  entry_id: string;
  title: string;
  starred: boolean;
  occurred_on: string;
  visibility?: string;
  word_count?: number;
  tags?: string[];
  created_at: string;
  updated_at: string;
  /** Present when the entry belongs to another user (shared/friend entry). */
  owner?: { user_id: string; display_name?: string } | null;
  /** Present on the current user's own entries. */
  user_id?: string;
  entry_key_wrapped_by_master?: CipherEnvelope | null;
  payload_manifest_cipher?: CipherEnvelope | null;
  payload_objects: {
    text_object_id: string;
    image_object_ids: string[];
  };
}

export interface CreateEntryRequest {
  title: string;
  starred: boolean;
  occurred_on: string;
  visibility: 'private' | 'friends' | 'public';
  tags?: string[];
  entry_key_wrapped_by_master?: CipherEnvelope | null;
  payload_manifest_cipher?: CipherEnvelope | null;
  payload_objects: { text_object_id: string; image_object_ids: string[] };
}

export interface CreateEntryResponse {
  entry_id: string;
  created_at: string;
  updated_at: string;
}

export interface PatchEntryRequest {
  title?: string | null;
  starred?: boolean | null;
  occurred_on?: string | null;
  visibility?: 'private' | 'friends' | 'public' | null;
  tags?: string[] | null;
}

export interface ReplaceEntryPayloadRequest {
  entry_key_wrapped_by_master: CipherEnvelope;
  payload_manifest_cipher: CipherEnvelope;
  payload_objects: { text_object_id: string; image_object_ids: string[] };
}

export interface EntryDatesResponse {
  dates: string[];
}

export interface ListEntriesParams {
  from?: string | null;
  to?: string | null;
  starred?: boolean | null;
  tag?: string | null;
  sort?: 'occurred_on_desc' | 'occurred_on_asc' | string;
  limit?: number;
  cursor?: string | null;
}

// Objects
export interface PresignUploadItem {
  kind: 'text_json' | 'image';
  content_type: string;
  byte_size: number;
  checksum_sha256_b64: string;
}

export interface PresignUploadRequest {
  purpose: 'entry_payload';
  items: PresignUploadItem[];
}

export interface PresignedUploadObject {
  object_id: string;
  kind: 'text_json' | 'image';
  method: 'PUT';
  upload_url: string;
  headers: Record<string, string>;
  expires_at: string;
}

export interface PresignUploadResponse {
  upload_batch_id: string;
  objects: PresignedUploadObject[];
}

export interface CommitObjectItem {
  object_id: string;
}

export interface CommitObjectsRequest {
  upload_batch_id: string;
  objects: CommitObjectItem[];
}

export interface PresignDownloadItem {
  object_id: string;
}

export interface PresignDownloadRequest {
  objects: PresignDownloadItem[];
}

export interface PresignedDownload {
  object_id: string;
  method: 'GET';
  download_url: string;
  expires_at: string;
}

export interface PresignDownloadResponse {
  downloads: PresignedDownload[];
}

// Friends
export interface FriendHandshakeMessage {
  type: 'handshake-v3';
  sender_identity_version: number;
  /** The sender's ephemeral X25519 public key for this handshake step. */
  sender_ephemeral_public_key_b64: string;
  /** Present on the responder's reply; absent on the initial request. */
  payload_cipher?: CipherEnvelope | null;
  signature_b64: string;
}

export interface CreateFriendRequestRequest {
  to_user_id: string;
  handshake_message: FriendHandshakeMessage;
  /** The initiator's ephemeral private key, wrapped by the Master Key. */
  wrapped_ephemeral_private_key?: CipherEnvelope | null;
}

export interface CreateFriendRequestResponse {
  friend_request_id: string;
  status: 'pending';
  created_at: string;
}

export interface FriendRequestIncomingItem {
  friend_request_id: string;
  from_user: UserSummary;
  status: 'pending' | 'active' | 'rejected' | 'cancelled';
  created_at: string;
}

export interface ListIncomingFriendRequestsResponse {
  requests: FriendRequestIncomingItem[];
  next_cursor?: string | null;
}

export interface FriendRequestOutgoingItem {
  friend_request_id: string;
  to_user: UserSummary;
  status: 'pending' | 'active' | 'rejected' | 'cancelled';
  created_at: string;
  has_wrapped_ephemeral_key: boolean;
}

export interface ListOutgoingFriendRequestsResponse {
  requests: FriendRequestOutgoingItem[];
  next_cursor?: string | null;
}

export interface WrappedEphemeralKeyResponse {
  wrapped_ephemeral_private_key: CipherEnvelope;
}

export interface HandshakeMessageItem {
  message_id: string;
  direction: 'incoming' | 'outgoing';
  handshake_message: FriendHandshakeMessage;
  created_at: string;
}

export interface ListHandshakeMessagesResponse {
  messages: HandshakeMessageItem[];
  next_cursor?: string | null;
}

export interface FriendshipListItem {
  friendship_id: string;
  user: UserSummary;
  created_at: string;
}

export interface SearchUsersRequest {
  email: string;
}

export interface SearchUsersResponse {
  users: UserSummary[];
}

export interface ListFriendsResponse {
  friends: FriendshipListItem[];
}

// Shares
export interface CreateShareRequest {
  entry_id: string;
  to_user_id: string;
  entry_key_wrapped_for_recipient: CipherEnvelope;
  note_cipher?: CipherEnvelope | null;
}

export interface CreateShareResponse {
  share_id: string;
  status: 'sent';
  created_at: string;
}

export interface ShareIncomingListItem {
  share_id: string;
  from_user: UserSummary;
  entry_id: string;
  created_at: string;
}

export interface ListIncomingSharesResponse {
  shares: ShareIncomingListItem[];
  next_cursor?: string | null;
}

// Generic
export interface StatusOk {
  status: string;
}

// Admin
export interface AdminUser {
  user_id: string;
  email: string | null;
  display_name: string;
  avatar_url: string | null;
  has_master_key: boolean;
  entry_count: number;
  passkey_count: number;
  created_at: string;
}

// ---------------------------------------------------------------------------
// WebAuthn (passkey) JSON types — the base64url-encoded shapes the browser
// exchanges with the server, as opposed to the ArrayBuffer-based DOM types.
// ---------------------------------------------------------------------------

export interface PublicKeyCredentialCreationOptionsJSON {
  rp: { id?: string; name: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: { type: PublicKeyCredentialType; alg: number }[];
  timeout?: number;
  excludeCredentials?: { id: string; type: PublicKeyCredentialType; transports?: string[] }[];
  authenticatorSelection?: Record<string, unknown>;
  attestation?: AttestationConveyancePreference;
}

export interface PublicKeyCredentialRequestOptionsJSON {
  challenge: string;
  timeout?: number;
  rpId?: string;
  allowCredentials?: { id: string; type: PublicKeyCredentialType; transports?: string[] }[];
  userVerification?: UserVerificationRequirement;
}

export interface RegistrationCredentialJSON {
  id: string;
  rawId: string;
  type: PublicKeyCredentialType;
  response: {
    clientDataJSON: string;
    attestationObject: string;
  };
  clientExtensionResults?: AuthenticationExtensionsClientOutputs;
  transports?: string[];
  displayName?: string;
}

export interface AuthenticationCredentialJSON {
  id: string;
  rawId: string;
  type: PublicKeyCredentialType;
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle?: string | null;
  };
  clientExtensionResults?: AuthenticationExtensionsClientOutputs;
}

// ---------------------------------------------------------------------------
// API client
// ---------------------------------------------------------------------------

// Friend Secrets
export interface WrappedSecret {
  ciphertext_b64: string;
  alg: string;
  nonce_b64: string;
  aad_b64?: string;
  version: number;
}

export interface FriendSecretItem {
  friend_user_id: string;
  wrapped_secret: WrappedSecret;
  created_at: string;
}

export interface ListFriendSecretsResponse {
  secrets: FriendSecretItem[];
}

export const api = {
  // ── Auth ────────────────────────────────────────────────────────────────

  /** Get available OAuth providers and their auth URLs */
  getOAuthProviders: async (): Promise<OAuthProvidersResponse> => {
    return request('/auth/oauth/providers');
  },

  /** Exchange OAuth code for JWT tokens */
  oauthCallback: async (payload: OAuthCallbackRequest): Promise<OAuthCallbackResponse> => {
    return request('/auth/oauth/callback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Refresh access token */
  refreshToken: async (payload: RefreshTokenRequest): Promise<RefreshTokenResponse> => {
    return request('/auth/refresh', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Logout current session — revoke the given refresh token */
  logout: async (refreshToken?: string): Promise<StatusOk> => {
    return request('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({ refresh_token: refreshToken || null }),
    });
  },

  // ── Passkey ─────────────────────────────────────────────────────────────

  /** Check if passkey authentication is available */
  passkeyStatus: async (): Promise<{ passkey_enabled: boolean }> => {
    return request('/auth/passkey/status');
  },

  /** List registered passkeys for the current user */
  passkeyListCredentials: async (): Promise<{ credentials: PasskeyCredentialSummary[] }> => {
    return request('/auth/passkey/credentials');
  },

  /** Rename a passkey credential */
  passkeyRenameCredential: async (credentialId: string, displayName: string): Promise<PasskeyCredentialSummary> => {
    return request(`/auth/passkey/credentials/${credentialId}`, {
      method: 'PATCH',
      body: JSON.stringify({ display_name: displayName }),
    });
  },

  /** Upload a Master Key envelope wrapped by a passkey's PRF-derived KEK */
  passkeyPutKeyEnvelope: async (credentialId: string, envelope: CipherEnvelope): Promise<{ status: string }> => {
    return request(`/auth/passkey/credentials/${encodeURIComponent(credentialId)}/envelope`, {
      method: 'PUT',
      body: JSON.stringify(envelope),
    });
  },

  /** Fetch the wrapped Master Key envelope for one of the user's passkeys */
  passkeyGetKeyEnvelope: async (credentialId: string): Promise<CipherEnvelope> => {
    return request(`/auth/passkey/credentials/${encodeURIComponent(credentialId)}/envelope`);
  },

  /** Unlink/delete a passkey credential */
  passkeyDeleteCredential: async (credentialId: string): Promise<{ status: string }> => {
    return request(`/auth/passkey/credentials/${credentialId}`, {
      method: 'DELETE',
    });
  },

  /** Begin passkey registration — returns a challenge id and creation options */
  passkeyRegisterBegin: async (displayName?: string): Promise<{ challenge_id: string; creation_options: PublicKeyCredentialCreationOptionsJSON }> => {
    return request('/auth/passkey/register/begin', {
      method: 'POST',
      body: JSON.stringify({ display_name: displayName || 'My Passkey' }),
    });
  },

  /** Complete passkey registration — send the browser's credential response and challenge id */
  passkeyRegisterComplete: async (credential: RegistrationCredentialJSON, challengeId?: string): Promise<{ status: string }> => {
    return request('/auth/passkey/register/complete', {
      method: 'POST',
      body: JSON.stringify({ credential, ...(challengeId ? { challenge_id: challengeId } : {}) }),
    });
  },

  /** Begin passkey login — returns challenge options for the browser */
  passkeyLoginBegin: async (): Promise<{ challenge_id: string; request_options: PublicKeyCredentialRequestOptionsJSON }> => {
    return request('/auth/passkey/login/begin', {
      method: 'POST',
    });
  },

  /** Complete passkey login — send the browser's credential response, get JWT tokens */
  passkeyLoginComplete: async (credential: AuthenticationCredentialJSON): Promise<PasskeyLoginCompleteResponse> => {
    return request('/auth/passkey/login/complete', {
      method: 'POST',
      body: JSON.stringify({ credential }),
    }, { skipSessionExpiry: true });
  },

  // ── Me ──────────────────────────────────────────────────────────────────

  /** Get current user profile */
  getMe: async (): Promise<MeResponse> => {
    return request('/me');
  },

  /** Get login history */
  getLoginHistory: async (): Promise<{ records: { id: string; ip_address: string; auth_method: string; success: boolean; created_at: string }[] }> => {
    return request('/me/login-history');
  },

  /** Request a Telegram verification code */
  requestTelegramLink: async (): Promise<{ code: string; bot_username: string; expires_at: string }> => {
    return request('/me/telegram/request-link', { method: 'POST' });
  },

  /** Check Telegram linking status */
  getTelegramLinkStatus: async (): Promise<{ linked: boolean; chat_id: string | null }> => {
    return request('/me/telegram/status');
  },

  /** Unlink Telegram account */
  unlinkTelegram: async (): Promise<{ status: string; message: string }> => {
    return request('/me/telegram/unlink', { method: 'POST' });
  },

  // ── Master Key ──────────────────────────────────────────────────────────

  /** Get a challenge for master key verification */
  getChallenge: async (): Promise<MasterKeyChallengeResponse> => {
    return request('/me/master-key/challenge');
  },

  /** Verify a master key challenge proof */
  verifyChallenge: async (challengeId: string, proofB64: string): Promise<MasterKeyVerifyResponse> => {
    return request('/me/master-key/verify', {
      method: 'POST',
      body: JSON.stringify({ challenge_id: challengeId, proof_b64: proofB64 } satisfies MasterKeyVerifyRequest),
    });
  },

  /** Set master key verifier (onboarding) */
  setVerifier: async (payload: MasterKeyVerifierUpsertRequest): Promise<StatusOk> => {
    return request('/me/master-key/verifier', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // ── Recovery passphrase ────────────────────────────────────────────────

  /** Get the recovery-passphrase envelope (or configured=false) */
  getRecoveryKey: async (): Promise<RecoveryKeyResponse> => {
    return request('/me/recovery-key');
  },

  /** Store/replace the recovery-passphrase envelope (requires a fresh MK proof) */
  putRecoveryKey: async (payload: RecoveryKeyUpsertRequest): Promise<StatusOk> => {
    return request('/me/recovery-key', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  /** Disable the recovery passphrase (requires a fresh MK proof) */
  deleteRecoveryKey: async (payload: { challenge_id: string; proof_b64: string }): Promise<StatusOk> => {
    return request('/me/recovery-key', {
      method: 'DELETE',
      body: JSON.stringify(payload),
    });
  },

  // ── Crypto Identity ────────────────────────────────────────────────────

  /** Change master key (requires old challenge proof + new verifier + re-wrapped private keys) */
  changeMasterKey: async (payload: MasterKeyChangeRequest): Promise<StatusOk> => {
    return request('/me/master-key/change', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Get crypto identity (public keys + wrapped private keys) */
  getCryptoIdentity: async (): Promise<CryptoIdentityResponse> => {
    return request('/me/crypto-identity');
  },

  /** Set crypto identity keys */
  setCryptoIdentity: async (payload: CryptoIdentityUpsertRequest): Promise<StatusOk> => {
    return request('/me/crypto-identity', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  /** Atomic re-key: change master key + re-wrap all encrypted data in a single transaction */
  reKey: async (payload: {
    old_challenge_id: string;
    old_proof_b64: string;
    new_verifier: {
      verifier_version: number;
      kdf_params: { name: 'argon2id'; m: number; t: number; p: number };
      salt_b64: string;
      verifier_b64: string;
    };
    new_private_keys_wrapped_by_master: CipherEnvelope;
    entries?: {
      entry_id: string;
      entry_key_ciphertext: string;
      entry_key_alg: string;
      entry_key_nonce: string;
      entry_key_aad?: string | null;
      entry_key_version: number;
    }[];
    friend_secrets?: {
      friend_user_id: string;
      ciphertext_b64: string;
      alg: string;
      nonce_b64: string;
      aad_b64?: string | null;
      version: number;
    }[];
    pending_handshake_keys?: {
      friend_request_id: string;
      ciphertext_b64: string;
      alg: string;
      nonce_b64: string;
      aad_b64?: string | null;
      version: number;
    }[];
    /** Wraps the NEW Master Key with the existing recovery passphrase. */
    new_recovery_key?: RecoveryKeyDataPayload;
  }): Promise<StatusOk> => {
    return request('/me/re-key', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

    // ── User identity ───────────────────────────────────────────────────────

    /** Get another user's public crypto identity (signing + agreement keys). */
    getUserIdentity: async (userId: string): Promise<UserIdentityResponse> => {
        return request(`/identity/${userId}`);
    },

    // ── Entries ─────────────────────────────────────────────────────────────

  /** List entries with optional filters */
  getEntries: async (params: ListEntriesParams = {}): Promise<ListEntriesResponse> => {
    const searchParams = new URLSearchParams();
    if (params.from) searchParams.set('from', params.from);
    if (params.to) searchParams.set('to', params.to);
    if (params.starred !== undefined && params.starred !== null) searchParams.set('starred', String(params.starred));
    if (params.tag) searchParams.set('tag', params.tag);
    if (params.sort) searchParams.set('sort', params.sort);
    if (params.limit) searchParams.set('limit', String(params.limit));
    if (params.cursor) searchParams.set('cursor', params.cursor);
    const qs = searchParams.toString();
    return request(`/entries${qs ? `?${qs}` : ''}`);
  },

  /** Get a single entry by ID */
  getEntry: async (id: string): Promise<ApiEntryDetail> => {
    return request(`/entries/${id}`);
  },

  /** Get the entry key wrapped for the current user (for shared entries) */
  getEntryShareKey: async (id: string): Promise<{ entry_key_wrapped_for_recipient: CipherEnvelope }> => {
    return request(`/entries/share-key/${id}`);
  },

  /** Create a new entry */
  createEntry: async (payload: CreateEntryRequest): Promise<CreateEntryResponse> => {
    return request('/entries', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Patch entry metadata (title, starred, occurred_on) */
  patchEntry: async (id: string, payload: PatchEntryRequest): Promise<StatusOk> => {
    return request(`/entries/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  /** Replace entry payload (re-encrypt with new key) */
  updateEntry: async (id: string, payload: ReplaceEntryPayloadRequest): Promise<StatusOk> => {
    return request(`/entries/${id}/payload`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  /** List friends' entries (friends/public visibility) */
  getFriendEntries: async (limit?: number): Promise<ListEntriesResponse> => {
    const qs = limit ? `?limit=${limit}` : '';
    return request(`/entries/friends${qs}`);
  },

  /** Get only entry dates (for calendar highlighting) */
  getEntryDates: async (): Promise<EntryDatesResponse> => {
    return request('/entries/dates');
  },

  /** List the current user's tags with usage counts */
  getTags: async (): Promise<ListTagsResponse> => {
    return request('/entries/tags');
  },

  /** List public entries from all users */
  getPublicEntries: async (limit?: number): Promise<ListEntriesResponse> => {
    const qs = limit ? `?limit=${limit}` : '';
    return request(`/entries/public${qs}`);
  },

  /** Delete an entry */
  deleteEntry: async (id: string): Promise<StatusOk> => {
    return request(`/entries/${id}`, {
      method: 'DELETE',
    });
  },

  // ── Objects (S3 Presigned URLs) ─────────────────────────────────────────

  /** Request presigned upload URLs for entry payload objects */
  presignUpload: async (payload: PresignUploadRequest): Promise<PresignUploadResponse> => {
    return request('/objects/presign-upload', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** Commit successfully uploaded objects */
  commitObjects: async (uploadBatchId: string, objectIds: string[]): Promise<StatusOk> => {
    return request('/objects/commit', {
      method: 'POST',
      body: JSON.stringify({
        upload_batch_id: uploadBatchId,
        objects: objectIds.map((id) => ({ object_id: id })),
      } satisfies CommitObjectsRequest),
    });
  },

  /** Request presigned download URLs for objects */
  presignDownload: async (objectIds: string[]): Promise<PresignDownloadResponse> => {
    return request('/objects/presign-download', {
      method: 'POST',
      body: JSON.stringify({
        objects: objectIds.map((id) => ({ object_id: id })),
      } satisfies PresignDownloadRequest),
    });
  },

  /** Direct upload bytes to S3 using a presigned PUT URL */
  uploadToS3: async (uploadUrl: string, headers: Record<string, string>, bytes: Uint8Array): Promise<void> => {
    const fetchHeaders = new Headers();
    Object.entries(headers).forEach(([k, v]) => {
      fetchHeaders.set(k, v);
    });

    try {
      const response = await fetch(uploadUrl, {
        method: 'PUT',
        headers: fetchHeaders,
        body: bytes as unknown as BodyInit,
      });

      if (!response.ok) {
        throw new Error(`S3 upload failed: ${response.status}`);
      }
    } catch (err) {
      if (err instanceof TypeError && err.message.includes('Failed to fetch')) {
        throw new ApiOfflineError();
      }
      throw err;
    }
  },

  // ── Friends ─────────────────────────────────────────────────────────────

  /** List friends */
  getFriends: async (): Promise<ListFriendsResponse> => {
    return request('/friends');
  },

  /** List incoming friend requests */
  getIncomingRequests: async (limit?: number): Promise<ListIncomingFriendRequestsResponse> => {
    const qs = limit ? `?limit=${limit}` : '';
    return request(`/friends/requests/incoming${qs}`);
  },

  /** List outgoing pending/active requests (for cross-device handshake recovery) */
  getOutgoingRequests: async (limit?: number): Promise<ListOutgoingFriendRequestsResponse> => {
    const qs = limit ? `?limit=${limit}` : '';
    return request(`/friends/requests/outgoing${qs}`);
  },

  /** Fetch the initiator's wrapped pending-handshake private key */
  getPendingEphemeralKey: async (
    friendRequestId: string,
  ): Promise<WrappedEphemeralKeyResponse> => {
    return request(`/friends/requests/${friendRequestId}/ephemeral-key`);
  },

  /** Upload or replace the wrapped pending-handshake private key */
  putPendingEphemeralKey: async (
    friendRequestId: string,
    wrapped_ephemeral_private_key: CipherEnvelope,
  ): Promise<StatusOk> => {
    return request(`/friends/requests/${friendRequestId}/ephemeral-key`, {
      method: 'PUT',
      body: JSON.stringify({ wrapped_ephemeral_private_key }),
    });
  },

  /** Delete the wrapped pending-handshake private key */
  deletePendingEphemeralKey: async (friendRequestId: string): Promise<StatusOk> => {
    return request(`/friends/requests/${friendRequestId}/ephemeral-key`, {
      method: 'DELETE',
    });
  },

  /** Search users by email */
  searchUsers: async (email: string): Promise<SearchUsersResponse> => {
    return request('/friends/search', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  },

  /** Send a friend request */
  sendRequest: async (payload: CreateFriendRequestRequest): Promise<CreateFriendRequestResponse> => {
    return request('/friends/requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** List handshake messages for a friend request */
  getHandshakeMessages: async (
    friendRequestId: string,
    limit?: number,
  ): Promise<ListHandshakeMessagesResponse> => {
    const qs = limit ? `?limit=${limit}` : '';
    return request(`/friends/requests/${friendRequestId}/handshake-messages${qs}`);
  },

  /** Post a reply handshake message (accepter replies to requester) */
  postHandshakeMessage: async (
    friendRequestId: string,
    handshake_message: FriendHandshakeMessage,
  ): Promise<{ message_id: string; created_at: string }> => {
    return request(`/friends/requests/${friendRequestId}/handshake-messages`, {
      method: 'POST',
      body: JSON.stringify({ handshake_message }),
    });
  },

  /** Reject a friend request */
  rejectRequest: async (requestId: string): Promise<StatusOk> => {
    return request(`/friends/requests/${requestId}/reject`, {
      method: 'POST',
    });
  },

  /** Accept a friend request */
  acceptRequest: async (requestId: string): Promise<StatusOk> => {
    return request(`/friends/requests/${requestId}/accept`, {
      method: 'POST',
    });
  },

  /** Remove a friend */
  removeFriend: async (friendshipId: string): Promise<StatusOk> => {
    return request(`/friends/${friendshipId}`, {
      method: 'DELETE',
    });
  },

  // ── Admin ───────────────────────────────────────────────────────────────

  /** Check if current user is an admin */
  checkAdmin: async (): Promise<{ is_admin: boolean }> => {
    return request('/admin/check');
  },

  /** List all users (admin only) */
  listUsers: async (): Promise<{ users: AdminUser[] }> => {
    return request('/admin/users');
  },

  /** Delete a user (admin only) */
  deleteUser: async (userId: string): Promise<StatusOk> => {
    return request(`/admin/users/${userId}`, {
      method: 'DELETE',
    });
  },

  /** List user's entries (admin only) */
  adminListUserEntries: async (userId: string): Promise<{ entries: { entry_id: string; title: string; visibility: string; starred: boolean; occurred_on: string; created_at: string }[] }> => {
    return request(`/admin/users/${userId}/entries`);
  },

  /** Delete a public entry (admin only) */
  deletePublicEntry: async (entryId: string): Promise<StatusOk> => {
    return request(`/admin/entries/${entryId}`, {
      method: 'DELETE',
    });
  },

  /** Read audit log entries (admin only, read-only). Supports offset pagination, returns newest first. */
  getAuditLog: async (limit: number = 100, offset: number = 0): Promise<{ entries: { line: string }[]; truncated: boolean; total_lines: number }> => {
    return request(`/admin/audit-log?limit=${limit}&offset=${offset}`);
  },

  /** Get Telegram webhook status (admin only) */
  getTelegramWebhookStatus: async (): Promise<{ configured: boolean; url: string | null; has_custom_certificate: boolean; pending_update_count: number; error: string | null }> => {
    return request('/admin/telegram/webhook-status');
  },

  /** Set Telegram webhook URL (admin only) */
  setTelegramWebhook: async (url: string): Promise<{ ok: boolean; description: string }> => {
    return request('/admin/telegram/set-webhook', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  },

  /** Delete Telegram webhook (admin only) */
  deleteTelegramWebhook: async (): Promise<{ ok: boolean; description: string }> => {
    return request('/admin/telegram/delete-webhook', {
      method: 'POST',
    });
  },

  /** List login records for a user (admin only) */
  adminListLoginRecords: async (userId: string, limit: number = 50, offset: number = 0): Promise<{ login_records: { id: string; ip_address: string; auth_method: string; created_at: string }[] }> => {
    return request(`/admin/users/${userId}/login-records?limit=${limit}&offset=${offset}`);
  },

  /** List orphaned S3 objects (admin only, dry-run) */
  adminListS3Orphans: async (): Promise<{ total_candidates: number; orphaned: { object_id: string; user_id: string; kind: string; status: string; byte_size: number; created_at: string; reason: string }[]; errors: string[] }> => {
    return request('/admin/s3-orphans');
  },

  /** Delete orphaned S3 objects (admin only) */
  adminCleanupS3Orphans: async (): Promise<{ total_candidates: number; deleted_count: number; failed_count: number; orphaned: { object_id: string; user_id: string; kind: string; status: string; byte_size: number; created_at: string; reason: string }[]; errors: string[] }> => {
    return request('/admin/s3-orphans/cleanup', {
      method: 'POST',
    });
  },

  // ── Friend Secrets ─────────────────────────────────────────────────────

  /** List all wrapped shared secrets for the current user */
  getFriendSecrets: async (): Promise<ListFriendSecretsResponse> => {
    return request('/friend-secrets');
  },

  /** Upload or update a wrapped shared secret for a friend */
  putFriendSecret: async (friendUserId: string, wrapped_secret: WrappedSecret): Promise<void> => {
    return request('/friend-secrets', {
      method: 'PUT',
      body: JSON.stringify({ friend_user_id: friendUserId, wrapped_secret }),
    });
  },

  /** Delete a wrapped shared secret (e.g. when removing a friend) */
  deleteFriendSecret: async (friendUserId: string): Promise<void> => {
    return request(`/friend-secrets/${friendUserId}`, {
      method: 'DELETE',
    });
  },

  // ── Shares ──────────────────────────────────────────────────────────────

  /** Create a share (share an entry with a friend) */
  createShare: async (payload: CreateShareRequest): Promise<CreateShareResponse> => {
    return request('/shares', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /** List incoming shares */
  getIncomingShares: async (limit?: number): Promise<ListIncomingSharesResponse> => {
    const qs = limit ? `?limit=${limit}` : '';
    return request(`/shares/incoming${qs}`);
  },

  // ── Health ──────────────────────────────────────────────────────────────

  /** Health check */
  healthCheck: async (): Promise<Record<string, never>> => {
    const url = `${getApiUrl()}/health`;
    try {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`Health check failed: ${response.status}`);
      }
      return await response.json();
    } catch (err) {
      if (err instanceof TypeError && err.message.includes('Failed to fetch')) {
        throw new ApiOfflineError();
      }
      throw err;
    }
  },
};
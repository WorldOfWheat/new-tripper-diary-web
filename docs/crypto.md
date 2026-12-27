# Client-side E2EE design

> 繁體中文: [zh-tw/crypto.md](zh-tw/crypto.md)

> All cryptography runs in the browser. The server stores only ciphertext and
> public keys. This document describes the primitives and flows implemented in
> `src/lib/crypto/`.

## Primitives

| Purpose | Primitive | Implementation |
| ---- | ---- | ---- |
| Password → Master Key | Argon2id13 (`crypto_pwhash`, interactive params) | libsodium-wrappers-sumo |
| Authenticated encryption | XChaCha20-Poly1305 IETF | libsodium |
| Signatures | Ed25519 (`crypto_sign`) | libsodium |
| Key agreement | X25519 (`crypto_scalarmult`) | libsodium |
| KDF / hashing | BLAKE2b (`crypto_generichash`) | libsodium |
| Object checksum | SHA-256 | Web Crypto (`crypto.subtle.digest`) |

> `verifyFriend.ts` derives safety words with `crypto_generichash`
> (BLAKE2b-256). Some comments say SHA-256; the code is authoritative.

## Key hierarchy

```
master password
   │ Argon2id (salt + opslimit + memlimit, stored as kdf_params)
   ▼
Master Key (32 bytes, never sent to server)
   ├── wrapped by Argon2id(password) KEK (optional passkey unlock is additive)
   ├── wrapped by Passkey PRF → KEK (per-credential envelope, optional)
   ├── wraps Ed25519 signing private key      ┐
   ├── wraps X25519 agreement private key     ┘ identity bundle
   │
   ├── wraps per-entry entry keys
   └── wraps per-friend shared secrets
```

**There are no prekeys.** The friend handshake is an interactive two-pass
exchange (below) that only needs each party's long-lived identity keys — no
published, claimed, or stored one-time key pool.

The Master Key stays in memory for the session and is cached as hex in IndexedDB
for 30 minutes (`MASTER_KEY_EXPIRY_MS`). JWT/refresh tokens are **not** exposed
to JS — they are httpOnly cookies.

## AAD binding

New envelopes use `version: 2` and carry `aad_b64`; legacy `version: 1`
envelopes remain decryptable without AAD. AAD is built by `src/lib/crypto/aad.ts`
as `"tripper-aad-v1" || lengthPrefixed(purpose) || lengthPrefixed(field)...`
with only immutable public identifiers (never titles, tags, or other mutable
metadata).

| Purpose | Bound fields | Prevents |
| ---- | ---- | ---- |
| `entry-key` | owner, text object id, ordered image object ids | Moving a wrapped entry key between entries/object sets |
| `entry-manifest` | owner, text object id, ordered image object ids | Manifest pointing at a different object set |
| `entry-payload` | owner, object id, kind (`text_json` / `image`) | Swapping text/image ciphertexts or reordering images |
| `identity-bundle` | owner, identity version, both public keys | Mixing identity bundle versions or public keys |
| `friend-secret` | owner, friend user id | Moving a wrapped shared secret to another friend |
| `pending-handshake-key` | owner, friend request id, recipient | Moving a pending ephemeral key between requests |
| `share-entry-key` | sender, recipient, entry id | Copying a share key to another entry or recipient |
| `handshake-v3-greeting` | handshake context, both ephemeral keys | Context binding for the greeting (already signed in the transcript) |
| `passkey-kek` | owner user id, credential id | Domain separation when deriving a passkey KEK from PRF output |
| `passkey-master-key` | owner user id, credential id, envelope version | Moving a passkey-wrapped Master Key between users/credentials/versions |

Decryption always reconstructs the **expected** AAD from trusted context and
passes that to libsodium — it never trusts `envelope.aad_b64` as the source of
truth. An AAD failure on a v2 identity envelope throws instead of silently
falling back to legacy key derivation.

## Master Key setup and verification

`setupMasterKey(password)`:

1. Derive the Master Key with Argon2id (`deriveMasterKey`), producing `salt_b64`,
   `opslimit`, and `memlimit`.
2. Derive a deterministic Ed25519 key pair from the Master Key seed.
3. Upload the **public key** as the server verifier, together with the KDF
   params.

To prove possession later, the server issues a random challenge; the client
signs it with the seed-derived Ed25519 key (`signChallenge`) and the server
verifies with the stored verifier. The Master Key never leaves the device.

Changing the master password triggers a **re-key**: the client re-wraps the
identity private-key bundle, every entry key, every friend shared secret, and
any pending-handshake keys with the new Master Key, preserving their contextual
AAD, and uploads them in one `/me/re-key` request. The server swaps all wrapped
blobs atomically. Because passkey envelopes wrap the *old* Master Key, the
server deletes them during re-key; quick unlock must be re-enabled per passkey
afterwards.

## Passkey PRF unlock

Passkey authentication by itself only replaces OAuth as the **login** factor; it
does not yield a key. To let a passkey unlock the Master Key, the client uses the
WebAuthn **PRF extension** (`prf`, CTAP2 `hmac-secret`).

- Registration advertises `extensions: { prf: {} }`; login and the enrollment
  assertion request `prf.eval.first = SHA-256("tripper-passkey-mk-wrap-v1")`
  (`getPasskeyPrfSalt()`).
- When the authenticator supports PRF and the Master Key is unlocked, the
  client obtains the 32-byte PRF output (from the creation response if present,
  otherwise from a follow-up assertion) and derives a KEK:
  `BLAKE2b-256(prfOutput || canonicalAad("passkey-kek", ownerUserId, credentialId))`.
- The Master Key is wrapped with XChaCha20-Poly1305 as a `version: 2` envelope
  whose AAD is `("passkey-master-key", ownerUserId, credentialId, version)` and
  uploaded to `PUT /auth/passkey/credentials/{credential_id}/envelope`.
- On passkey login the assertion returns the PRF output; `/auth/passkey/login/complete`
  returns the credential's envelope; the client derives the KEK, unwraps the
  Master Key, and confirms it against the verifier via the normal challenge/verify
  endpoint before treating the session as `authenticated`. If PRF is
  unsupported, no envelope exists, or unwrapping fails, the app falls back to
  `/auth/master-key`.

Security properties and limits:

- The PRF output and KEK never leave the browser and are never sent to the API.
  The client strips `clientExtensionResults` before serializing credentials.
- One envelope is stored per passkey credential; adding/deleting a passkey only
  affects its own envelope. Existing passkeys can be enrolled from Settings while
  the Master Key is unlocked.
- Passkeys without PRF support still work for login; they simply cannot skip the
  master password. Synced platform passkeys may reproduce the same PRF output on
  other devices, but support varies by browser and authenticator and must be
  verified in practice.
- The server cannot verify PRF output truthfulness (it is a client extension
  result). This fits the existing E2EE model, where the served client JS is
  trusted anyway; envelope AAD still binds the ciphertext to user + credential.
- Losing every passkey while forgetting the Master Password still makes entries
  unrecoverable; keep the password or multiple passkeys as recovery paths.

## Recovery passphrase

An optional recovery passphrase wraps the **same** Master Key so a forgotten
Master Password does not lose the diary. It does not replace or derive the
Master Key.

- Settings generates a 140-bit code (`XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`,
  Crockford-style alphabet) and shows it once. The client derives a KEK with
  Argon2id using an independent salt + params, then wraps the Master Key with
  XChaCha20-Poly1305 as a `version: 2` envelope whose AAD is
  `("recovery-master-key", ownerUserId, version)`.
- The server stores only the envelope plus KDF params in
  `recovery_key_envelopes` via `PUT /me/recovery-key`. Because the envelope is
  password-equivalent, the passphrase is generated high-entropy rather than
  chosen, and the KDF params are stored per user. `PUT`/`DELETE` require a fresh
  master-key challenge proof so an authenticated session alone cannot overwrite
  the recovery path.
- On the master-key screen, "Forgot master password?" fetches
  `GET /me/recovery-key`, derives the KEK, unwraps the Master Key, verifies it
  against the existing verifier, then re-keys to a new master password in one
  `/me/re-key` call. The same recovery passphrase is re-wrapped around the new
  Master Key inside that call (`new_recovery_key`).
- A normal master-password change omits `new_recovery_key`, so the server
  deletes the stale recovery envelope during re-key; the user must set up a
  new recovery passphrase afterwards.

## Crypto identity

`generateIdentityKeys()` produces:

- an **Ed25519** signing key pair (authentication), and
- an **X25519** agreement key pair (DH).

`wrapIdentityPrivateKeys(masterKey, identity, aad)` serializes:

```json
{
  "signing_private_key_b64": "...",
  "agreement_private_key_b64": "..."
}
```

into a `CipherEnvelope`. The server stores the public keys in plaintext plus the
wrapped bundle.

`resolveIdentityFromWrapped()` supports both the current bundle format and the
legacy format (identity keys derived directly from the Master Key), so old
accounts keep working. A legacy bundle that still contains a
`prekey_private_keys` field is read and the field is ignored.

## Friend handshake (handshake-v3)

`handshake-v3` is an **interactive** triple-DH exchange. It does not use an X3DH
prekey bundle.

```mermaid
sequenceDiagram
    participant A as Initiator A
    participant S as Server
    participant B as Responder B

    A->>S: Fetch B's identity public keys
    A->>A: Generate EK_A, sign the initial transcript
    A->>S: Send friend request (EK_A + signature)
    S-->>B: Relay request and handshake message

    B->>S: Fetch A's identity public keys
    B->>B: Verify A's signature (abort on failure)
    B->>B: Generate EK_B, derive the shared secret
    B->>B: Produce reply ciphertext + signature
    B->>S: Post reply handshake + accept request

    A->>S: Fetch B's reply
    A->>A: Verify B's signature, derive the same secret
    Note over A,B: Compare the 6-word safety code out of band
```

### DH inputs

The responder runs `acceptResponderHandshake()` and the initiator runs
`completeInitiatorHandshake()`. Each side uses its own private keys to compute
the same three DH outputs:

```
DH1 = DH(IK_A, EK_B)   A's identity key   × B's ephemeral key
DH2 = DH(EK_A, IK_B)   A's ephemeral key  × B's identity key
DH3 = DH(EK_A, EK_B)   both ephemeral keys
```

- `IK_A` / `IK_B`: long-lived X25519 identity agreement keys.
- `EK_A` / `EK_B`: X25519 keys generated fresh for each handshake.

`DH1` lets B authenticate A (only A holds the `IK_A` private key), `DH2` lets A
authenticate B, and `DH3` binds both ephemeral keys. Both ephemeral keys can be
discarded after use, giving handshake-level forward secrecy.

### KDF and transcript binding

```
context = "tripper-dh-v3" || lengthPrefixed(IK_A_signing_pk)
          || lengthPrefixed(IK_B_signing_pk)
material = "tripper-dh-v3-kdf" || context || DH1 || DH2 || DH3
sharedSecret = BLAKE2b-256(material)
```

Every variable-length field is length-prefixed so the concatenation is
unambiguous.

- The **initiator** signs the initial transcript:
  `context || "initiator" || EK_A`.
- The **responder** signs the response transcript:
  `context || "responder" || EK_A || EK_B || canonical(payload_cipher)`.

The responder verifies the initiator's signature before doing any DH; the
initiator verifies the responder's signature before deriving the secret. A bad
signature throws `Invalid handshake signature`. The reply's `payload_cipher` is a
greeting encrypted with the shared secret, so a successful decrypt proves both
sides derived the same key.

The server does not verify cryptographic signatures. It only relays messages and
stores ciphertext, checking format conditions such as the recipient existing and
no duplicate request.

### No downgrade path

`handshake-v3` has no "fall back to a weaker handshake when no prekey is
available" branch. The old `handshake-v1` / `handshake-v2` paths are removed.
Existing friendships keep their shared secret locally and in `/friend-secrets`,
so they are unaffected.

The derived shared secret is stored locally **and** wrapped with the Master Key
and uploaded to `/friend-secrets`, so it can be recovered after IndexedDB is
cleared or on another device.

### Pending handshake recovery

The initiator creates the friend request first, then wraps its ephemeral
private key (`EK_A`) with the Master Key using AAD bound to the request id and
recipient, and uploads the envelope with
`PUT /friends/requests/{id}/ephemeral-key`. The same wrapped envelope is stored
locally. A `pending_handshake_keys` row keeps it for 30 days so a new device can
call `GET /friends/requests/outgoing`, fetch the wrapped key, unwrap it with the
Master Key, and finish the handshake. Legacy rows from before this feature are
re-wrapped with the same request-bound AAD and uploaded on the next load; the
plaintext local row is removed after a successful upload. The key is deleted
when the handshake completes, the request is rejected, the friendship is
removed, or the TTL expires. The server never receives the plaintext `EK_A`.

The derived shared secret follows the same rule: `storeSharedSecret()` uploads
the Master-Key-wrapped copy **before** writing the local cache. If the upload
fails, the local copy is not created and the handshake is not marked complete.
This prevents a shared secret from existing only in one browser.

## Safety code

`computeVerificationWords(mySigningPk, theirSigningPk, sharedSecret)`:

```
input = sorted(Ed25519_pk_A, Ed25519_pk_B) || sharedSecret
hash  = BLAKE2b-256(input)
words = [ WORD_LIST[hash[0..5]] ]        // 6 words from a 256-word list
```

Both parties derive the same six words out of band (read aloud / compare). If the
server swaps identity keys during the handshake, the words differ — this is the
defense against a malicious server substituting keys.

Viewing the safety code for an existing friend requires the stored shared secret.
There is **no** public-key-only fallback algorithm, because it would not match
the words shown during the handshake.

## Local TOFU identity pinning

The first time the client sees a friend's long-lived identity keys, it pins them
(Trust On First Use). Pins live in a **separate IndexedDB database**
(`tripper_diary_identity_pins`) rather than `secureStorage`, because a 401 clears
`secureStorage` and would wipe the trust history. Pins are scoped by the signed-in
owner user id, so different accounts on one browser do not share them.

Each pin stores:

```
ownerUserId, friendUserId,
signingPublicKeyB64, agreementPublicKeyB64, identityVersion,
firstSeenAt, lastSeenAt, verifiedAt
```

The check runs every time a friend's identity keys are fetched:

| Flow | Behavior |
| ---- | ---- |
| Send request (`handleAddFriend`) | Pin on first sight; continue if unchanged; **abort if changed** (there is no shared secret yet, so no new safety code can be shown) |
| Accept request (`handleAccept`) | Same check for the sender; on change the new safety code is still shown, but the pin is overwritten only after the user confirms |
| Complete a pending request (`completePendingHandshakes`) | The initiator derives the secret only after the reply arrives; if the identity changed, show the new code for confirmation |
| View safety code (`handleShowSecurityCode`) | Block when keys differ and explain that the old code is invalid; re-add the friend or verify the new keys out of band |

A first pin has an empty `verifiedAt`; it is set to now only after the user
confirms the six words. A changed key is never auto-overwritten; only an explicit
confirmation calls `trustChangedIdentity`. Confirming the view modal also marks
the pin verified.

Limitations of local TOFU:

- **It does not protect first contact.** A malicious server can present a fake
  identity before any pin exists; the first contact still relies on the six-word
  safety code.
- **Pins are per-device.** A new device or cleared site data starts TOFU over.
- **It does not detect equivocation.** Different key histories shown to different
  devices require a key transparency log to detect.

## Diary encryption

- `generateEntryKey()` — 32 random bytes.
- `wrapEntryKey(masterKey, entryKey, aad)` / `unwrapEntryKey(...)` — an
  XChaCha20-Poly1305 envelope wrapped by the Master Key with AAD bound to the
  owner and ordered object ids.
- Payloads (text and images) are encrypted with the entry key and AAD bound to
  `(owner, object_id, kind)`. A wrapped **payload manifest** binds object ids to
  the entry key; the entry row also stores text/image object ids in plaintext so
  the server can authorize and presign downloads. Object *contents* remain
  ciphertext.
- Every envelope carries `alg`, `nonce_b64`, `aad_b64`, and `version`; new
  envelopes use `version: 2` (AAD-bound) while legacy `version: 1` envelopes are
  decrypted without AAD. Decryption rejects unsupported algorithms and failed
  authentication.

## Tags and local full-text search

- `title` and `tags` are **plaintext metadata** stored in PostgreSQL alongside
  the date, word count, and visibility. Tags are NFKC-normalized, casefolded,
  deduplicated, and scoped per user. The server can therefore filter and count
  tags; the cost is that tag names, like titles, are visible to operators.
- Diary bodies stay encrypted, so full-text search runs in the browser.
  `searchIndex.ts` incrementally fetches entries the user can decrypt, decrypts
  the text (Master Key or local fallback key), and caches it in the
  `tripper_diary_search` IndexedDB. `searchText.ts` scores and summarizes locally
  and never uploads queries or content.
- The index is keyed by `entry_id` and rebuilt when `updated_at`, title, or tags
  change. Tag-only PATCHes update `updated_at` explicitly so the client notices.
- The index is plaintext on the device. It is cleared on logout, 401, and user
  switch, but not on a simple tab close. This is part of the local threat surface
  described in `SECURITY.md`.

## Sharing entries with friends

`encryptEntryKeyForFriend(fromUserId, toUserId, entryId, entryKey, masterKey?)`
loads the friend's shared secret and wraps the entry key with it using
`share-entry-key` AAD bound to sender, recipient, and entry id; the result is
posted to `/shares` and stored as a `Share`. The recipient fetches it via
`/entries/share-key/{id}` and unwraps it with the same shared secret and expected
AAD, then downloads and decrypts objects via `/objects/presign-download`.

Limitation: if a `friends`-visibility entry has **no** `Share` record, the server
only has the owner's Master-Key-wrapped copy and cannot re-wrap it for the
friend. The recipient gets a 404.

## Recovery, export, and deletion

- **The Master Password is unrecoverable without a recovery path.** The Master
  Key is derived from the password and never stored on the server. If the
  password is forgotten and there is no enrolled recovery passphrase or
  PRF-capable passkey, encrypted diaries cannot be recovered.
- **Export is plaintext.** The ZIP produced by `exportArchive.ts` is decrypted on
  the device and has left the E2EE boundary; treat it as sensitive and do not
  upload it to shared storage.
- **Deletion.** Deleting an entry removes server metadata and objects, but local
  exports, browser downloads, and operator backups are not automatically
  removed.
- **New device.** After entering the Master Password, the wrapped identity bundle
  and friend shared secrets can be restored from the server without the original
  IndexedDB. If the passkey supports PRF and has a wrapped Master Key envelope,
  passkey login can unlock the Master Key instead of typing the password.

## Known limitations

- **No Double Ratchet.** The per-friend shared secret derived at handshake time is
  reused long-term to wrap every shared entry key. If that secret (or the Master
  Key) leaks, past and future shares with that friend are exposed. Triple DH only
  protects the initial agreement, not the forward secrecy of later shares.
- **The initiator cannot show a safety code ahead of time.** The interactive
  handshake needs the responder's `EK_B` before the secret exists, so the
  initiator sees the six words only after the other side accepts. This is the
  trade-off for removing prekeys.
- **First contact still needs the safety code.** Local TOFU catches key changes
  after the first sighting, but a malicious server can still present a fake
  identity before any pin exists. There is no key transparency log, so first
  contact and cross-device equivocation cannot be detected automatically.
- **Uploaded wrapped `EK_A` extends the exposure window.** Keeping the wrapped
  ephemeral key server-side enables cross-device recovery, but if both the
  Master Key and the server data leak, an attacker can derive shared secrets
  for *pending* handshakes. Completed friendships already store a wrapped
  shared secret in `/friend-secrets`, so their exposure is unchanged. Rows are
  deleted on completion, rejection, friendship removal, and TTL expiry.
- **No post-compromise security.** If a device is compromised while unlocked, an
  attacker can read the Master Key and subsequent plaintext; there is no ratchet
  to recover.
- **Handshake compatibility.** `handshake-v1` / `handshake-v2` are removed;
  pending requests created before the upgrade must be sent again.
- **Passkey PRF unlock is optional and authenticator-dependent.** Only
  authenticators that implement the WebAuthn PRF extension can derive an unlock
  key. Changing the Master Password (re-key) replaces the Master Key and clears
  passkey envelopes, so quick unlock must be re-enabled for each passkey.

## Threat model

| Attacker capability | Mitigation |
| ---------- | -------- |
| Read the database | All keys are ciphertext; the Master Key is never stored |
| Read S3 | Objects are encrypted with the entry key |
| Substitute identity keys during a handshake | Signature verification fails; safety-code comparison also fails |
| Replace a previously pinned identity key | The local TOFU pin blocks until the user confirms the new safety code |
| Replay/tamper with a handshake | Full transcript signature (identities + both ephemeral keys + payload) + AEAD |
| Clear local storage / switch devices | The wrapped identity bundle and friend secrets restore from the server |
| Steal a logged-in browser | Limited to the in-memory Master Key lifetime; not defended — rely on device security and logout |
| Steal passkey envelope + server data | Envelope is AEAD-encrypted under a PRF-derived KEK; without the authenticator's PRF output the Master Key cannot be unwrapped |
| Inject scripts into the app (XSS) | Production CSP removes `unsafe-eval`, but the Master Key is readable while unlocked; secure dependencies and output |
| Compromise the frontend deployment | Can serve malicious JS; E2EE cannot defend against a malicious client. Pin images, review changes, and use release integrity controls |

The server can still observe metadata (who talks to whom, entry sizes and dates),
drop messages, and deny service, but cannot read entry content or entry keys.

# Changelog

All notable changes to the web app are documented here. Format follows
[Keep a Changelog](https://keepachangelog.com/) and the project uses semantic
versioning.

## [Unreleased]

### Added

- **Passkey PRF Master Key unlock.** Passkeys can now skip the master password
  on login. The client requests the WebAuthn PRF extension with a fixed salt
  (`SHA-256("tripper-passkey-mk-wrap-v1")`), derives a per-user/per-credential
  KEK with BLAKE2b, wraps the Master Key in an AAD-bound XChaCha20-Poly1305
  envelope, and stores it per credential via the new passkey envelope endpoint.
  Login unwraps and verifies the Master Key before entering `authenticated`;
  authenticators without PRF support fall back to `/auth/master-key`.
- Settings now shows whether each passkey is unlock-enabled and can enable quick
  unlock for existing passkeys while the Master Key is unlocked.
- Crypto unit tests for passkey PRF handling (`passkey.test.ts`).

### Fixed

- Passkey registration sends the `challenge_id` returned by
  `/auth/passkey/register/begin` with `/register/complete`, preventing stale
  pending challenges from failing registration.
- `passkeyLoginComplete` no longer converts a 401 into "Session expired. Please
  log in again."; the backend error (e.g. `Passkey not found. Please register
  first.`) is surfaced to the login screen instead.

### Changed

- **Removed prekeys.** Friend handshakes now use the interactive `handshake-v3`
  triple-DH: the initiator sends an ephemeral key, the responder replies with its
  own ephemeral key, and both derive the shared secret from `DH(IK_A, EK_B)`,
  `DH(EK_A, IK_B)`, and `DH(EK_A, EK_B)`. Prekey generation, signing, upload,
  claim, private-key storage, and refill code paths (and their tests) are gone.
- The initiator can no longer show the six-word safety code before sending a
  request; it is shown after the responder accepts and the reply is received.
- `handshake-v1` / `handshake-v2` support was removed. Previously stored shared
  secrets keep working; pending requests must be re-sent.
- Pending handshakes are now recoverable across devices. The initiator's
  ephemeral private key is wrapped with the Master Key before being stored
  locally and uploaded; outgoing requests are listed from the server and
  completed with the wrapped key. Legacy local-only rows are wrapped and
  uploaded on load (or via `PUT` when they need to be migrated). Master-key
  re-key re-wraps both the server copy and the local cache, and the key is
  deleted once the handshake finishes.
- `storeSharedSecret()` now uploads the wrapped shared secret before writing the
  local cache. A failed upload aborts the accept/completion flow instead of
  leaving the secret only in the browser; existing local-only secrets are
  retried on load.

### Security

- The sender now verifies the Ed25519 signature on every claimed prekey before
  using it. A failed signature aborts the handshake instead of continuing.
- New handshakes use `handshake-v2`: two distinct prekey slots, a
  domain-separated KDF (`F` + identity/prekey-id associated data), and an
  Ed25519 signature over the full transcript (identities, prekey ids, ephemeral
  key, payload cipher). `handshake-v1` remains for existing handshakes.
- Removed silent downgrades: claim failures and missing prekey private keys
  abort the handshake rather than falling back to the weaker single-DH path.
- The pending-handshake ephemeral private key is now stored as a Master-Key
  wrapped envelope instead of plaintext in IndexedDB; legacy plaintext rows are
  still readable and are removed when the handshake completes.
- The safety-code view no longer uses a public-keys-only fallback; it requires
  the stored shared secret so its words match the handshake.
- `sender_identity_version` is taken from the real identity instead of being
  hard-coded to `1`.
- `handshake-v2` uses DH1/DH3 with the signed-prekey slot and an optional DH4
  with a distinct one-time prekey; DH3 is no longer duplicated as DH4.
- Added local TOFU identity pinning in a dedicated IndexedDB database. The first
  sighting of a friend's Ed25519/X25519 keys is recorded; later changes block the
  handshake and show old/new fingerprints until the user confirms the new
  six-word safety code. Pins are scoped per account and survive logout/401.

### Known limitations

- Passkey quick unlock requires a PRF-capable authenticator/browser; PRF output
  cannot be verified by the server (client extension result), and re-keying the
  master password invalidates existing passkey envelopes until re-enabled.
- The per-friend shared secret is long-lived and there is no Double Ratchet yet.
- Local TOFU detects identity-key changes after first contact, but first contact
  still requires out-of-band safety-code verification, and there is no key
  transparency log for cross-device equivocation.

## [1.0.0] - 2026-11-13

First stable release.

### Added

- OAuth (Google, GitHub, Keycloak), passkey login, and Argon2id master-key
  setup/verification.
- Client-side E2EE for entries: per-entry keys, XChaCha20-Poly1305 payloads,
  wrapped manifests, and presigned S3 uploads/downloads.
- Signal-style friend handshake with prekeys, safety-code verification, and
  entry-key sharing.
- Public wall, friends wall, bulk import, ZIP export, dark mode, responsive UI,
  and English / Traditional Chinese localization.
- Production deployment guide covering runtime config, S3 CORS, CSP, browser
  support, and release checks.

### Changed

- ZIP export is explicitly documented as plaintext and outside the E2EE
  boundary.
- Production CSP drops `unsafe-eval` (keeps `wasm-unsafe-eval` for libsodium).
- Docker builds install from the frozen lockfile for reproducibility.
- README now documents the known limitations and the 1.0.0 test expectations.

### Security

- Documented XSS/compromised-deployment limits of browser-side E2EE.
- Added a security policy and operator responsibilities.

### Known issues

- A forgotten Master Password cannot be recovered.
- A `friends`-visibility entry created before the friendship and without a
  `Share` record returns 404 to the friend because the server cannot re-wrap
  the entry key.
- The Master Key is readable in the browser while unlocked; XSS is mitigated
  but not eliminated by CSP.

## [0.1.0] - 2026-06-09

- Initial development release.

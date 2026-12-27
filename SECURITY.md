# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 1.0.x   | Yes       |
| < 1.0   | No        |

## Reporting a vulnerability

Do **not** open a public issue for a suspected vulnerability. Report it
privately to the maintainers (for example through a GitHub private security
advisory on the repository) with:

- affected version/commit,
- a reproduction or proof of concept,
- impact and any known preconditions,
- whether the issue is already public.

We aim to acknowledge reports within 3 business days, agree on a disclosure
timeline, and credit reporters unless they ask to stay anonymous.

## Security model

All encryption, decryption, and key management happen in the browser. The
server stores ciphertext, wrapped keys, and public keys; it never receives the
Master Key or plaintext entries. See [docs/crypto.md](docs/crypto.md) for the
key hierarchy, handshake, safety codes, and threat model.

The client trusts the JavaScript it is served. A compromised web deployment, a
malicious dependency, or XSS while the Master Key is unlocked can read diary
content for that session. E2EE protects data at rest and from a curious server,
not from a compromised client.

## Known limitations

- **No Master Password recovery.** Losing the password and all unlocked devices
  means losing access to encrypted entries. Enabling passkey PRF quick unlock
  adds another unlock path, but losing all passkeys as well does not help
  recover a forgotten password.
- **Passkey PRF unlock depends on the authenticator.** Only WebAuthn PRF-capable
  authenticators can wrap/unwrap the Master Key. The PRF output stays in the
  browser and is never sent to the server; the server stores only an AEAD
  envelope. The server cannot verify PRF output truthfulness (client extension),
  consistent with the trusted-client-JS model above. Re-keying the Master
  Password invalidates existing passkey envelopes.
- **ZIP export is plaintext.** It is not protected by E2EE.
- A stolen signed-in browser exposes the in-memory Master Key for up to 30
  minutes; there is no server-side remote wipe.
- Entry titles, **tags**, dates, word counts, visibility, object sizes, and the
  social graph are visible to the server.
- The local full-text search index stores decrypted entry text in IndexedDB. It
  is cleared on logout, 401, and user switch, but persists across browser
  restarts while the session remains valid. Treat the device as sensitive and
  log out on shared machines.
- A `friends`-visibility entry created before the friendship and without a
  `Share` record returns 404 to the friend.
- Browser storage can be cleared by the user or the browser; wrapped keys and
  friend secrets restore from the server, but local-only state does not.

## Operator responsibilities

- Serve the app over HTTPS and keep the production CSP free of `unsafe-eval`.
- Keep `API_URL` and `CORS_ORIGINS` on the exact production origins.
- Configure S3 bucket CORS narrowly so presigned URLs only work from the app.
- Keep dependencies and the lockfile reviewed; the app ships WebAssembly and
  client-side crypto, so supply-chain integrity matters.
- Publish integrity/version information (the footer shows `APP_VERSION` and
  `GIT_HASH`) and monitor for unexpected deployments.
- Do not enable debug tooling that persists the Master Key or plaintext.

## Out of scope

- Attacks requiring a compromised user device or malicious browser extension.
- Denial of service and provider-side outages.
- Vulnerabilities in OAuth providers, S3 providers, or Telegram.
- Reports that only demonstrate a missing header without a concrete exploit.

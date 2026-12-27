# Deployment

> Production build, runtime configuration, and release checks for the web app.
> Local setup is in [development.md](development.md); E2EE details are in
> [crypto.md](crypto.md).

## Build and run

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

The app listens on port 3000 by default. `next start` requires the `.next`
build output and production dependencies; the provided `Dockerfile` produces
that layout in a multi-stage build.

## Runtime configuration

`NEXT_PUBLIC_*` values are inlined at build time. For Docker/Kubernetes, pass
`API_URL` instead so the `RuntimeConfig` server component can inject the value
at request time:

```bash
docker run -e API_URL=https://api.example.com -p 3000:3000 tripper-diary-web
```

Resolution order for API calls:

1. `window.__RUNTIME_CONFIG__.NEXT_PUBLIC_API_URL`
2. `process.env.API_URL`
3. `process.env.NEXT_PUBLIC_API_URL`
4. `''`

`APP_VERSION` comes from `package.json`; `GIT_HASH` comes from
`NEXT_PUBLIC_GIT_HASH` or the build's git checkout. Both are displayed in the
footer and are useful for confirming which release is live.

The CSP `connect-src` is evaluated during `next build`, so pass `API_URL` and
`S3_PUBLIC_ORIGIN` as build args (the provided `Dockerfile` and Compose stack
accept both).

## S3 bucket CORS

Encrypted objects are uploaded and downloaded directly from S3/MinIO with
presigned URLs. The bucket must allow `PUT`, `GET`, and `HEAD` from the web
origin, and expose `ETag`:

```json
[
  {
    "AllowedOrigins": ["https://diary.example.com"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]
```

Without this, uploads fail in the browser even when the presigned URL is valid.
The companion backend repository's `docs/operations.md` has the full runbook
(backup, key rotation, S3 CORS).

## Content Security Policy

Production uses:

```
default-src 'self';
script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: https:;
connect-src 'self' <API origin> https:;
frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self';
```

- `unsafe-inline` is required by Next.js hydration.
- `wasm-unsafe-eval` is required by libsodium's WebAssembly module.
- `unsafe-eval` is added only in development for HMR.
- `connect-src https:` is broad because the S3/MinIO origin is deployment
  specific. Restrict it if your bucket origin is fixed.

If you override CSP at a reverse proxy, keep the WebAssembly allowance or
crypto initialization will fail. Test with the production build, not just
`pnpm dev`.

## Browser support

| Browser | Minimum |
| ------- | ------- |
| Chrome / Edge (Chromium) | 111+ |
| Firefox | 111+ |
| Safari / iOS Safari | 16.4+ |
| Android Chrome | 111+ |

The app requires Web Crypto, IndexedDB, and WebAssembly. Passkeys require a
platform authenticator and a secure context (HTTPS, or `localhost` in
development). Passkey-based Master Key unlock additionally requires an
authenticator/browser that supports the WebAuthn **PRF** extension; support
varies by platform and security key. Users on unsupported authenticators just
continue to enter their master password (the `/auth/master-key` fallback), so
PRF is additive rather than a hard requirement.

## Release checklist

- [ ] `package.json` version matches the release tag (for 1.0.0: `1.0.0`).
- [ ] `pnpm install --frozen-lockfile` succeeds.
- [ ] `pnpm lint`, `pnpm exec tsc --noEmit`, and `pnpm test` pass.
- [ ] `pnpm build` succeeds with `NODE_ENV=production`.
- [ ] `pnpm test:api` and `pnpm test:e2e` pass against the matching backend.
- [ ] Production CSP includes `wasm-unsafe-eval` and no `unsafe-eval`.
- [ ] `API_URL` points at the production API over HTTPS.
- [ ] S3 bucket CORS allows the production origin.
- [ ] Backend `PASSKEY_RP_ID` / `PASSKEY_RP_ORIGIN` and `CORS_ORIGINS` match
      this deployment.
- [ ] A login + create/read/delete entry round trip works in a real browser.
- [ ] Passkey login works; on a PRF-capable authenticator, quick unlock can be
      enabled in Settings and unlocks without the master password (otherwise
      verify the master-password fallback).
- [ ] The footer shows the expected `APP_VERSION` and `GIT_HASH`.

## Rollback

Redeploy the previous image tag (or checkout the previous release tag and
rebuild). The web app holds no server-side state; IndexedDB remains compatible
across 0.1.0 and 1.0.0 because the client supports the legacy identity format.
If a release changed the backend contract, roll back the backend together with
the web app.

## Known limitations

- A forgotten Master Password can only be recovered if the user enrolled a
  recovery passphrase (or has a PRF-capable passkey with an envelope); otherwise
  encrypted data cannot be recovered.
- ZIP export is plaintext and leaves the E2EE boundary.
- A `friends`-visibility entry created before the friendship and without a
  `Share` record returns 404 to the friend.
- The Master Key is readable in the browser while unlocked, so XSS or a
  compromised deployment can defeat E2EE for that session.

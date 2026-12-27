# Testing

> 繁體中文：[zh-tw/testing.md](zh-tw/testing.md)

> Four independent test layers: Vitest crypto units, Playwright API integration,
> Playwright browser e2e, and Playwright RWD device profiles. Any layer can run
> on its own.

## Summary

| Layer | Runner | Command | Needs backend? | Needs browser? |
| ----- | ------ | ------- | -------------- | -------------- |
| Crypto unit | Vitest | `pnpm test` | No | No |
| API integration | Playwright | `pnpm test:api` | Yes (auto-started) | No |
| Browser e2e | Playwright | `pnpm test:e2e` | Yes (auto-started) | Chromium |
| Responsive (RWD) | Playwright | `pnpm test:rwd` | Yes (auto-started) | 4 device profiles |
| Lighthouse CI | `@lhci/cli` | `pnpm lighthouse` | Yes | Chromium |

## Crypto unit tests (Vitest)

`src/lib/crypto/__tests__/` exercises the primitives and flows in isolation:
master key derivation, identity wrapping/unwrapping and migration, entry key
wrap/unwrap, the interactive handshake, pending-handshake state, re-key, AAD
context binding (including cross-context rejection and v1 compatibility),
verification words, and passkey PRF Master Key wrapping (KEK derivation, AAD
binding, PRF output extraction, legacy/tampered envelope rejection).

```bash
pnpm test          # single run
pnpm test:watch    # watch mode
```

Vitest uses `vitest.config.ts`, which mirrors the tsconfig `@/* → ./src/*` alias,
so modules importing `@/lib/...` resolve correctly.

## API integration tests (Playwright)

`e2e/api-integration.spec.ts` runs in **Node — no browser**. It hits the real
backend through Playwright's `APIRequestContext` and authenticates with the
test-only login endpoint; no client crypto modules are involved.

```bash
pnpm test:api
```

`playwright.config.ts` starts the backend for you:

```bash
cd ../tripper-diary-server && ENV=TEST uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

`ENV=TEST` mounts `/api/v1/testing/*`, whose `POST /api/v1/testing/login?email=...`
issues real session cookies without an OAuth provider. The server prints a
warning banner when the testing router is active.

> Never run the backend with `ENV=TEST` in production. It bypasses
> authentication and relaxes cookie flags.

Prerequisites: the backend environment is set up (`uv sync`). Under `ENV=TEST`
the server creates SQLite tables on startup, so no migration step is needed for
this run. See the [server README](../../tripper-diary-server/README.md).

Filter one spec or test name:

```bash
npx playwright test --project=api api-integration
npx playwright test --project=api -g "entries"
```

### What the integration tests cover

- Health check and the configured OAuth provider list.
- Authentication: unauthenticated `/me` returns 401; `/testing/login` issues a
  usable cookie, is idempotent for the same email, and logout clears the session.
- Crypto identity round-trip and public identity lookup.
- Entry CRUD (create/read/patch/delete) and per-user scoping.
- Friend search and the initial friends list.
- Error envelope shapes for 404, 422, and `{ error: { code, message } }`.

Crypto-level invariants (handshake-v3 derivation, safety words, identity
pinning, pending-handshake keys, entry key wrapping, re-key) are covered by the
Vitest suite in `src/lib/crypto/__tests__/`.

### Known limitation (not covered by an E2E test)

A `friends`-visibility entry with no `Share` record returns 404 to the friend
(the owner must re-save it to create a share). This remains a documented
product limitation; see [deployment.md](deployment.md#known-limitations).

## Browser e2e tests

```bash
pnpm test:e2e
```

Drives Chromium against the Next.js dev server; Playwright starts both backend
and frontend. On first run:

```bash
npx playwright install chromium
```

## Responsive (RWD) tests

```bash
pnpm test:rwd            # all four device profiles
pnpm test:rwd:chrome     # Pixel 7
pnpm test:rwd:safari     # iPhone 14
pnpm test:rwd:small      # Galaxy S5 (320–360px overflow)
pnpm test:rwd:tablet     # iPad Mini
```

These run `e2e/responsive.spec.ts` against real device profiles (viewport,
userAgent, `hasTouch`, deviceScaleFactor). `hasTouch: true` is what makes
hover-only UI fail. See [RWD_TESTING.md](../RWD_TESTING.md) for the full strategy
and breakpoint scan details.

## Lighthouse CI

```bash
pnpm lighthouse
```

Configured in `lighthouserc.js`; audits mobile performance, accessibility, and
touch-target sizes.

## CI

`.github/workflows/lint.yml` runs ESLint, `tsc --noEmit`, Vitest, and a
production build on every push/PR. `release.yml` runs the same checks on version
tags before creating a GitHub release. Playwright API/e2e suites still need the
sibling backend checkout, so run them as a release gate in an environment where
both repositories are available.

## Configuration notes

- `playwright.config.ts` uses `workers: 1` and `fullyParallel: false` because the
  suite shares one backend database.
- `reuseExistingServer: !process.env.CI` reuses already-running services locally.
- API URL defaults to `http://localhost:8000`, app URL to
  `http://localhost:3000`; override with `NEXT_PUBLIC_API_URL` /
  `NEXT_PUBLIC_APP_URL`.

## Adding tests

- Pure crypto → Vitest under `src/lib/crypto/__tests__/`.
- Endpoint contracts → Playwright `--project=api`, authenticating through
  `/testing/login`.
- UI flows → Playwright `chromium` project.
- Layout/overflow → `responsive.spec.ts` (already wired to the RWD projects).

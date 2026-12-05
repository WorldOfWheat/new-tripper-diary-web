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
wrap/unwrap, the interactive handshake, sharing/re-key, and verification words.

```bash
pnpm test          # single run
pnpm test:watch    # watch mode
```

Vitest uses `vitest.config.ts`, which mirrors the tsconfig `@/* → ./src/*` alias,
so modules importing `@/lib/...` resolve correctly.

## API integration tests (Playwright)

`e2e/api-integration.spec.ts` and `e2e/friends-integration.spec.ts` run in
**Node — no browser**. They hit the **real backend** and use the **real client
crypto modules**, not mocks.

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

Prerequisites: the backend environment is set up (`uv sync`) and its database is
migrated. See the [server README](../../tripper-diary-server/README.md).

Filter one spec or test name:

```bash
npx playwright test --project=api friends-integration
npx playwright test --project=api -g "safety code"
```

### What the integration tests assert

The friend/sharing suites verify security properties, not just HTTP codes:

- **Safety codes match on both sides** — both parties derive the same six words.
- **Tampering is detected** — a server-substituted identity key yields different
  words (the test asserts they are *not* equal).
- **Bad signatures are rejected** — `Invalid handshake signature`.
- **Ciphertext is relayed unmodified** — wrapped entry keys compare byte-for-byte
  before and after the round trip.
- **The recipient recovers the exact key** — and uses it to decrypt a real payload.
- **Authorization boundaries hold** — non-recipients get 404, owners are told to
  use their master key (400), unauthenticated calls get 401.

### Known limitation (asserted current behaviour)

`e2e/friends-integration.spec.ts` includes *"a friends-visible entry with no
Share record returns 404"*. It asserts **current, undesired** behaviour: if an
entry is saved with `visibility="friends"` but no `Share` exists (e.g. the
friendship formed later), the friend cannot obtain the key because the server
holds only the master-key-wrapped copy and cannot re-wrap it. If auto-share-on-
accept is implemented, **this test must be inverted**.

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

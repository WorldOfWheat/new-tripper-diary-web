# Development Guide

> 繁體中文：[zh-tw/development.md](zh-tw/development.md)

> Local setup, scripts, environment, and builds. See the [README](../README.md)
> for the feature overview and [architecture.md](architecture.md) for internals.

## Prerequisites

- Node.js 22+
- pnpm 10
- A running backend (`tripper-diary-server`) for anything that touches the API

## Setup

```bash
cd tripper-diary-web
pnpm install
cp .env.example .env.local      # if present
```

`package.json` pins `next@16.2.7`, `react@19.2.4`, `tailwindcss@4`,
`vitest@4`, and `@playwright/test@1.60`.

## Environment variables

| Variable | Required | Default | Description |
| -------- | -------- | ------- | ----------- |
| `NEXT_PUBLIC_API_URL` | Yes (or `API_URL`) | `http://localhost:8000` | Backend base URL |
| `API_URL` | No | — | Runtime override read by the `RuntimeConfig` server component; preferred for Docker/k8s because it is not inlined at build time. Also used at build time to include the API origin in the CSP |
| `S3_PUBLIC_ORIGIN` | No | — | Build-time origin of the S3/MinIO endpoint, added to the CSP `connect-src` |
| `NEXT_PUBLIC_APP_URL` | No | `http://localhost:3000` | Used by Playwright as the app base URL |
| `NEXT_PUBLIC_GIT_HASH` | No | git short hash | Displayed in the UI; injected at build time |

Resolution order for the API URL is documented in
[architecture.md](architecture.md#runtime-configuration). In short:
`window.__RUNTIME_CONFIG__` → `process.env.API_URL` →
`process.env.NEXT_PUBLIC_API_URL` → `''`.

## Scripts

| Command | Description |
| ------- | ----------- |
| `pnpm dev` | Start the dev server |
| `pnpm build` | Production build |
| `pnpm start` | Start the production server |
| `pnpm lint` | Run ESLint |
| `pnpm test` | Vitest unit tests (single run) |
| `pnpm test:watch` | Vitest watch mode |
| `pnpm test:e2e` | Playwright browser e2e (chromium) |
| `pnpm test:api` | Playwright API integration (no browser) |
| `pnpm test:rwd` | Playwright responsive tests (4 device profiles) |
| `pnpm test:rwd:chrome` / `:safari` / `:small` / `:tablet` | Single RWD profile |
| `pnpm test:rwd:report` | Show the last Playwright report |
| `pnpm lighthouse` | Lighthouse CI audits |

## Running the full stack locally

The simplest path is Docker Compose from the repository root:

```bash
docker compose up -d
```

Or run each side manually:

```bash
# backend (SQLite dev: tables are created on startup; Alembic is PostgreSQL-only)
cd ../tripper-diary-server
uv sync
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000

# frontend (this directory)
pnpm dev
```

With a PostgreSQL `DATABASE_URL`, run `alembic upgrade head` before uvicorn. The
default SQLite development database relies on the startup `create_all`, so do
not run Alembic against it (see the server's `docs/deployment.md`).

Open http://localhost:3000. The backend must be reachable at
`NEXT_PUBLIC_API_URL` (default `http://localhost:8000`).

## Build & container

```bash
pnpm build
pnpm start
```

Docker:

```bash
docker build -t tripper-diary-web .
docker run -e NEXT_PUBLIC_API_URL=http://your-api:8000 -p 3000:3000 tripper-diary-web
```

The `Dockerfile` is a multi-stage production build. `docker-entrypoint.sh` is a
no-op `exec "$@"` wrapper; runtime overrides work because the `RuntimeConfig`
server component reads `process.env.API_URL` / `NEXT_PUBLIC_API_URL` on each
request. Prefer passing `API_URL` for true runtime overrides on Docker/k8s —
`NEXT_PUBLIC_*` values are baked in at build time.

## Code layout conventions

- Pages live under `src/app/<route>/page.tsx` and are mostly `"use client"`
  because crypto and IndexedDB are browser-only.
- Backend access goes through `src/lib/api.ts`; the only direct `fetch` probes
  are `AuthProvider`'s cookie-session checks (`/me` and
  `/me/master-key/challenge`). Do not call `fetch` directly from new components.
- Crypto code lives in `src/lib/crypto/` and must stay browser-safe (no Node
  APIs). Call `await ready()` before any sodium operation.
- User-visible strings go through `src/lib/i18n.ts` (`t()` / `useTranslation()`);
  both `en` and `zh-TW` entries are required.
- Storage goes through `src/lib/storage.ts` (`secureStorage`), not raw IndexedDB.

## Browser support

The app requires Web Crypto, IndexedDB, and WebAssembly (libsodium):

| Browser | Minimum |
| ------- | ------- |
| Chrome / Edge (Chromium) | 111+ |
| Firefox | 111+ |
| Safari / iOS Safari | 16.4+ |
| Android Chrome | 111+ |

Passkeys additionally require a platform authenticator and a secure context
(HTTPS, or `localhost` for development). See
[deployment.md](deployment.md) for production CSP and S3 CORS requirements.

## Linting and type checks

```bash
pnpm lint
npx tsc --noEmit
```

Run these before committing. Tests are described in [testing.md](testing.md).

## Troubleshooting

| Symptom | Likely cause |
| ------- | ------------ |
| `API_OFFLINE` errors | Backend not running or wrong `NEXT_PUBLIC_API_URL` |
| Login redirects in a loop | Backend cookies rejected: check CORS origin, `Secure`/`SameSite`, and that you are not running `ENV=TEST` in production |
| Master-key page loops | Verifier missing on the server, or wrong master password |
| Playwright cannot start backend | `uv sync` not run, or port 8000 already in use |
| Crypto tests cannot resolve `@/` | `vitest.config.ts` alias missing (already configured) |

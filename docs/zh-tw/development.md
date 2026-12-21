# 開發指南

> English: [development.md](../development.md)

> 本機安裝、指令、環境變數與建置。功能總覽請見 [README](../../README.md)，內部
> 結構請見 [architecture.md](architecture.md)。

## 前置條件

- Node.js 22+
- pnpm 10
- 任何會用到 API 的功能都需要執行中的後端（`tripper-diary-server`）

## 安裝

```bash
cd tripper-diary-web
pnpm install
cp .env.example .env.local
```

`package.json` 固定 `next@16.2.7`、`react@19.2.4`、`tailwindcss@4`、`vitest@4`、
`@playwright/test@1.60`。

## 環境變數

| 變數 | 必填 | 預設 | 說明 |
| ---- | ---- | ---- | ---- |
| `NEXT_PUBLIC_API_URL` | 是（或 `API_URL`） | `http://localhost:8000` | 後端 base URL |
| `API_URL` | 否 | — | 由 `RuntimeConfig` server component 讀取的執行期覆寫；Docker/k8s 首選，因為不會在 build time 內嵌。建置時也會用來把 API origin 加進 CSP |
| `S3_PUBLIC_ORIGIN` | 否 | — | S3/MinIO endpoint 的建置時 origin，會加入 CSP `connect-src` |
| `NEXT_PUBLIC_APP_URL` | 否 | `http://localhost:3000` | Playwright 使用的 app base URL |
| `NEXT_PUBLIC_GIT_HASH` | 否 | git 短 hash | 顯示在 UI；build time 注入 |

API URL 的解析順序記錄在
[architecture.md](architecture.md#執行期設定)。簡言之：
`window.__RUNTIME_CONFIG__` → `process.env.API_URL` →
`process.env.NEXT_PUBLIC_API_URL` → `''`。

## 指令

| 指令 | 說明 |
| ---- | ---- |
| `pnpm dev` | 啟動開發伺服器 |
| `pnpm build` | 正式環境建置 |
| `pnpm start` | 啟動正式環境伺服器 |
| `pnpm lint` | 執行 ESLint |
| `pnpm test` | Vitest 單元測試（單次） |
| `pnpm test:watch` | Vitest watch 模式 |
| `pnpm test:e2e` | Playwright 瀏覽器 e2e（chromium） |
| `pnpm test:api` | Playwright API 整合（不開瀏覽器） |
| `pnpm test:rwd` | Playwright 響應式測試（4 種裝置） |
| `pnpm test:rwd:chrome` / `:safari` / `:small` / `:tablet` | 單一 RWD 設定檔 |
| `pnpm test:rwd:report` | 顯示上一次 Playwright 報告 |
| `pnpm lighthouse` | Lighthouse CI 稽核 |

## 本機執行完整堆疊

最簡單的方式是從專案根目錄使用 Docker Compose：

```bash
docker compose up -d
```

或手動分別執行：

```bash
# 後端（SQLite 開發：啟動時自動建表；Alembic 僅供 PostgreSQL）
cd ../tripper-diary-server
uv sync
uv run uvicorn app.main:app --host 0.0.0.0 --port 8000

# 前端（本目錄）
pnpm dev
```

若 `DATABASE_URL` 指向 PostgreSQL，請在 uvicorn 前執行 `alembic upgrade head`。
預設的 SQLite 開發資料庫依賴啟動時的 `create_all`，請勿對它執行 Alembic（見
server 的 `docs/deployment.md`）。

開啟 http://localhost:3000。後端必須可在 `NEXT_PUBLIC_API_URL`（預設
`http://localhost:8000`）連線。

## 建置與容器

```bash
pnpm build
pnpm start
```

Docker：

```bash
docker build -t tripper-diary-web .
docker run -e NEXT_PUBLIC_API_URL=http://your-api:8000 -p 3000:3000 tripper-diary-web
```

`Dockerfile` 是多階段正式建置。`docker-entrypoint.sh` 只是 `exec "$@"` 的
no-op wrapper；執行期覆寫之所以有效，是因為 `RuntimeConfig` server component
會在每次請求讀取 `process.env.API_URL` / `NEXT_PUBLIC_API_URL`。Docker/k8s
若要真正的執行期覆寫，建議傳 `API_URL`——`NEXT_PUBLIC_*` 會在 build time 內嵌。

## 瀏覽器支援

應用需要 Web Crypto、IndexedDB 與 WebAssembly（libsodium）：

| 瀏覽器 | 最低版本 |
| ------ | -------- |
| Chrome / Edge（Chromium） | 111+ |
| Firefox | 111+ |
| Safari / iOS Safari | 16.4+ |
| Android Chrome | 111+ |

Passkey 另需平台驗證器與 secure context（HTTPS，或開發時的 `localhost`）。
正式環境的 CSP 與 S3 CORS 需求見 [deployment.md](deployment.md)。

## 程式碼佈局慣例

- 頁面放在 `src/app/<route>/page.tsx`，且多為 `"use client"`，因為密碼學與
  IndexedDB 只能在瀏覽器執行。
- 後端存取透過 `src/lib/api.ts`；唯一的直接 `fetch` 探測是 `AuthProvider` 的
  cookie-session 檢查（`/me` 與 `/me/master-key/challenge`）。不要在新增元件中直接
  呼叫 `fetch`。
- 密碼學程式碼放在 `src/lib/crypto/`，必須保持瀏覽器安全（不可用 Node API）。
  任何 sodium 操作前先 `await ready()`。
- 使用者可見字串一律走 `src/lib/i18n.ts`（`t()` / `useTranslation()`）；`en` 與
  `zh-TW` 都必須有對應條目。
- 儲存一律走 `src/lib/storage.ts`（`secureStorage`），不要直接使用 raw IndexedDB。

## Lint 與型別檢查

```bash
pnpm lint
npx tsc --noEmit
```

提交前請執行。測試說明請見 [testing.md](testing.md)。

## 疑難排解

| 症狀 | 可能原因 |
| ---- | -------- |
| `API_OFFLINE` 錯誤 | 後端未執行或 `NEXT_PUBLIC_API_URL` 錯誤 |
| 登入無限重導 | 後端拒絕 cookie：檢查 CORS origin、`Secure`/`SameSite`，並確認正式環境沒有跑 `ENV=TEST` |
| Master-key 頁面循環 | 伺服器沒有 verifier，或 master password 錯誤 |
| Playwright 無法啟動後端 | 未執行 `uv sync`，或 8000 埠被占用 |
| 密碼學測試無法解析 `@/` | `vitest.config.ts` 別名缺失（已設定） |

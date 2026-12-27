# 前端架構

> English: [architecture.md](../architecture.md)

> Tripper Diary 前端的組成方式。安裝步驟請見 [README](../../README.md)，E2EE 設計
> 請見 [crypto.md](crypto.md)，測試分層請見 [testing.md](testing.md)。

## 總覽

前端是 **Next.js App Router** 應用程式（React 19、TypeScript、Tailwind CSS v4）。
實務上是偏向用戶端的 SPA：幾乎每個頁面都是 client component，因為所有密碼學運算
都在瀏覽器執行。多數後端呼叫走 `src/lib/api.ts`；`AuthProvider` 另外直接以
`fetch` 探測 cookie session（`/me` 與 `/me/master-key/challenge`）。

伺服器沒有任何明文日記資料。瀏覽器負責：

1. 衍生並持有 Master Key，
2. 產生並包裝身分密鑰，
3. 上傳到 S3 前先加密日記 payload，
4. 在本機解密下載內容。

中介資料（標題、標籤、日期、字數、可見性）維持明文，讓伺服器能列表、篩選與統計。

## 執行環境拓撲

```
Browser ── fetch (credentials: include) ──▶ FastAPI /api/v1
   │                                          │
   ├── libsodium (WASM) crypto                ├── PostgreSQL
   ├── IndexedDB (secureStorage)              └── S3 / MinIO (presigned URLs)
   └── httpOnly cookies: access_token, refresh_token
```

## 目錄對照

| 路徑 | 角色 |
| ---- | ---- |
| `src/app/` | App Router 頁面 |
| `src/app/layout.tsx` | 根 layout：字型、`<Providers>`、`<RuntimeConfig>` |
| `src/components/providers/` | Theme、Auth、RuntimeConfig、Providers 外殼 |
| `src/components/layout/` | Navbar、Footer |
| `src/components/ui/` | Button、Modal、DatePicker、迷幻視覺元件 |
| `src/components/diary/` | 標籤輸入與批次匯入 modal |
| `src/components/friends/` | 安全碼驗證 modal |
| `src/lib/api.ts` | 對後端端點的型別化 API client |
| `src/lib/crypto/` | 所有 E2EE 原語與流程 |
| `src/lib/storage.ts` | 以 IndexedDB 為底的 `secureStorage` 包裝 |
| `src/lib/searchIndex.ts` | 增量式的瀏覽器端搜尋索引（IndexedDB） |
| `src/lib/searchText.ts` | 本機搜尋計分與摘要 |
| `src/lib/i18n.ts` | `en` / `zh-TW` 翻譯與 `useTranslation()` |
| `src/lib/exportArchive.ts` | 將解密後的日記匯出為 ZIP |
| `src/lib/formatDate.ts` | 日期工具 |
| `e2e/` | Playwright API + 瀏覽器 + RWD 測試 |

### 路由

| 路由 | 用途 |
| ---- | ---- |
| `/` | 首頁 / 進入點 |
| `/auth/login` | OAuth（Google、GitHub、OIDC/Keycloak）與 passkey 登入 |
| `/auth/master-key` | Master Key 設定與驗證 |
| `/diary` | 日記索引 |
| `/diary/new` | 建立日記 |
| `/diary/[id]` | 檢視/編輯單篇日記 |
| `/diary/public` | 公開牆 |
| `/diary/wall` | 朋友牆 |
| `/friends` | 朋友、邀請、handshake UI |
| `/settings` | 個人資料、passkey、Telegram 連結、匯出 |
| `/admin` | 管理儀表板（使用者、審計日誌、S3 孤兒） |
| `/about`、`/help` | 靜態頁面 |

## Providers

`Providers` 組成：

1. `ThemeProvider` — `next-themes`，跟隨系統的深色模式。
2. `AuthProvider` — session 狀態機與所有密鑰/密碼學流程。
3. `AppShell` — 在 `/auth/*` 隱藏 Navbar/Footer，並渲染 `PsychedelicOrbs` 背景。

### AuthProvider

`AuthState` 為下列之一：

```ts
| { stage: "loading" }
| { stage: "unauthenticated" }
| { stage: "oauth_done"; jwt; needsMasterKeySetup; userId; displayName }
| { stage: "authenticated"; jwt; masterKey: Uint8Array | null; userId; displayName }
```

`jwt` 欄位只是代表已認證 session 的 `"cookie"` 佔位符；真正的 access/refresh token
存在 httpOnly cookie，JavaScript 無法讀取。

職責：

- 啟動 OAuth / passkey 登入並處理 OAuth callback。
- 對已啟用 PRF 解鎖的 passkey，登入時要求 PRF 評估、在本機解開該 credential 的
  Master Key envelope、用伺服器 challenge 驗證後跳過 `/auth/master-key`。PRF
  輸出絕不送到伺服器；不支援的認證器退回輸入主密碼。
- 設定或驗證 master password（Argon2id），將 Master Key 以 hex 存入 IndexedDB
  30 分鐘。
- 在設定頁啟用 passkey 解鎖：以 passkey 的 PRF 推導 KEK 包裝已解鎖的 Master Key，
  上傳 envelope（`PUT .../envelope`）。
- 首次認證載入時，產生身分金鑰（Ed25519 + X25519）、以 Master Key 包裝、上傳
  公鑰身分，並還原包裝後的朋友共享密鑰。
- `re-key`：變更 master password 時，以新的 Master Key 重新包裝身分金鑰與所有
  entry key 與朋友共享密鑰。已經沒有 prekey 需要重新包裝。伺服器會在 re-key 時
  刪除 passkey Master Key envelope，因此之後需為每把 passkey 重新啟用快速解鎖。

JWT 與 refresh token 存在 **httpOnly cookie**；應用程式不會把它們放進 JS 可讀的
儲存空間。`secureStorage` 存使用者摘要、以 hex 表示的 Master Key（含到期時間）、
本機朋友共享密鑰快取、pending handshake 狀態，以及舊版沒有 master key 時建立的
fallback key。伺服器上的朋友密鑰副本是以 Master Key 包裝的；本機 IndexedDB 資料
在裝置上為明文，屬於用戶端威脅面。本機搜尋索引會在登出與 401 時清除。

## 執行期設定

`NEXT_PUBLIC_*` 變數在 build time 被內嵌，因此無法被 Docker/Kubernetes 在執行期
覆寫。為了支援執行期覆寫，server component `RuntimeConfig` 會讀取
`process.env.API_URL`（不是 `NEXT_PUBLIC_`）並注入：

```html
<script>window.__RUNTIME_CONFIG__ = { NEXT_PUBLIC_API_URL, APP_VERSION, GIT_HASH };</script>
```

`getApiUrl()` 的解析順序：

1. `window.__RUNTIME_CONFIG__.NEXT_PUBLIC_API_URL`
2. `process.env.API_URL`
3. `process.env.NEXT_PUBLIC_API_URL`
4. `''`

Docker Compose 會把 `API_URL` 同時作為 build arg（讓 CSP 能包含 API origin）與
執行期環境變數傳入；`RuntimeConfig` 優先讀取 `API_URL`，再退回
`NEXT_PUBLIC_API_URL`。

## API client

`src/lib/api.ts` 提供：

- `request<T>()` — JSON fetch 包裝，帶 `credentials: "include"`。
- 將後端的 `{ error: { code, message } }` 正規化為 `ApiError`（`statusCode`、
  `errorCode`），網路失敗則為 `ApiOfflineError`。
- `api.*` — 每個端點一個方法（auth、passkey、me、identity、entries、objects、
  friends、admin）。
- 輔助函式：`getApiUrl()`、`computeSha256Base64()`、`uploadToS3()`。

401 會觸發 `redirectToLogin()`：清除 `secureStorage` 並強制導覽到 `/auth/login`，
重置所有 React 狀態。

## 資料流：建立日記

```
new entry page
  ├─ generateEntryKey()                     random 32-byte symmetric key
  ├─ encrypt payload (XChaCha20-Poly1305)   text + images
  ├─ compute SHA-256 per object
  ├─ api.presignUpload()  ────────────────▶ server creates object_meta, returns PUT URLs
  ├─ uploadToS3()         ────────────────▶ S3/MinIO
  ├─ api.commitObjects()  ────────────────▶ mark committed
  ├─ wrapEntryKey(masterKey, entryKey)      CipherEnvelope
  ├─ wrap payload manifest (object ids)     CipherEnvelope
  └─ api.createEntry()    ────────────────▶ metadata + wrapped key + manifest
                                            (+ plaintext object ids for authz)
```

日記列會以明文儲存 `text_object_id` / `image_object_ids`，讓伺服器能授權 presigned
下載；物件本身仍為密文。

讀取時反向操作：取得日記 → 用 Master Key（或朋友共享金鑰）解開 manifest/entry
key → presign 下載 → 取得物件 → 解密。

## 標籤與本機搜尋

標籤是明文、以使用者為範圍的中介資料（`tags` / `entry_tags` 資料表），由
`/api/v1/entries/tags` 與列表的 `?tag=` 篩選提供。編輯器使用 `TagInput`，列表顯示
可導向 `/diary?tag=...` 的標籤 chips。

由於日記內文仍加密，全文搜尋是瀏覽器端索引：`src/lib/searchIndex.ts` 以
`updated_at` 為鍵，將解密文字快取在 IndexedDB；`src/lib/searchText.ts` 對標題、
標籤與內文計分並產生摘要。索引會增量更新、不會上傳，並由 `AuthProvider` 在登出
（以及 401 重導路徑）時清除。

## 安全標頭

`next.config.ts` 加入 HSTS、`X-Frame-Options`、`X-Content-Type-Options`，以及 CSP：
允許 `connect-src` 連到 API origin 與 HTTPS（供 presigned S3 URL）、`img-src`
允許 `https:`/`blob:`/`data:`，並阻擋 framing/object/base-uri 變更。

正式環境的 script policy 為 `'self' 'unsafe-inline' 'wasm-unsafe-eval'`：
`unsafe-inline` 是 Next.js hydration 所需，`wasm-unsafe-eval` 是 libsodium
WebAssembly 所需；只有開發伺服器額外允許 `unsafe-eval`（HMR）。
`connect-src` 仍允許任意 HTTPS，因為 S3/MinIO origin 依部署而異；若 bucket
origin 固定可再收緊。正式環境也使用 `compress: true` 與 Next 的 hash 靜態資源。

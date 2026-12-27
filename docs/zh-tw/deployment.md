# 部署

> 前端正式建置、執行期設定與 release 檢查。本機設定見
> [development.md](development.md)，E2EE 設計見 [crypto.md](crypto.md)。

## 建置與啟動

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

預設監聽 3000 port。`next start` 需要 `.next` build 輸出與 production
dependencies；專案 `Dockerfile` 會以多階段建置產生相同結構。

## 執行期設定

`NEXT_PUBLIC_*` 會在 build time 內嵌。Docker/Kubernetes 請傳 `API_URL`，讓
`RuntimeConfig` server component 在請求時注入：

```bash
docker run -e API_URL=https://api.example.com -p 3000:3000 tripper-diary-web
```

API URL 解析順序：

1. `window.__RUNTIME_CONFIG__.NEXT_PUBLIC_API_URL`
2. `process.env.API_URL`
3. `process.env.NEXT_PUBLIC_API_URL`
4. `''`

`APP_VERSION` 來自 `package.json`；`GIT_HASH` 來自 `NEXT_PUBLIC_GIT_HASH`
或 build 時的 git checkout。兩者都顯示在 footer，可用來確認線上版本。

CSP `connect-src` 會在 `next build` 時計算，因此請把 `API_URL` 與
`S3_PUBLIC_ORIGIN` 作為 build args 傳入（`Dockerfile` 與 Compose stack 都已支援）。

## S3 bucket CORS

加密物件會用 presigned URL 直接上傳/下載。Bucket 必須允許前端 origin 的
`PUT`、`GET`、`HEAD`，並暴露 `ETag`：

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

沒有 CORS 時，即使 presigned URL 有效，瀏覽器上傳仍會失敗。完整範例見 backend
的 `docs/operations.md`。

## Content Security Policy

正式環境使用：

```
default-src 'self';
script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';
style-src 'self' 'unsafe-inline';
img-src 'self' data: blob: https:;
connect-src 'self' <API origin> https:;
frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self';
```

- `unsafe-inline` 是 Next.js hydration 所需。
- `wasm-unsafe-eval` 是 libsodium WebAssembly 所需。
- `unsafe-eval` 只在開發環境為 HMR 加入。
- `connect-src https:` 較寬，因為 S3/MinIO origin 依部署而異；固定時可收緊。

若在反向代理覆寫 CSP，必須保留 WebAssembly 允許項，否則密碼學初始化會失敗。
請用 production build 測試，不要只測 `pnpm dev`。

## 瀏覽器支援

| 瀏覽器 | 最低版本 |
| ------ | -------- |
| Chrome / Edge（Chromium） | 111+ |
| Firefox | 111+ |
| Safari / iOS Safari | 16.4+ |
| Android Chrome | 111+ |

應用需要 Web Crypto、IndexedDB 與 WebAssembly。Passkey 另需平台驗證器與
secure context（HTTPS，或開發時的 `localhost`）。若要使用 passkey 解鎖 Master
Key，還需要支援 WebAuthn **PRF** extension 的認證器／瀏覽器；支援度依平台與安全
金鑰而異。不支援的認證器仍可登入，只是會退回輸入主密碼（`/auth/master-key`），
因此 PRF 是加值功能而非硬性需求。

## Release 檢查清單

- [ ] `package.json` 版本與 release tag 一致（1.0.0 為 `1.0.0`）。
- [ ] `pnpm install --frozen-lockfile` 成功。
- [ ] `pnpm lint`、`pnpm exec tsc --noEmit`、`pnpm test` 通過。
- [ ] `NODE_ENV=production` 的 `pnpm build` 成功。
- [ ] `pnpm test:api`、`pnpm test:e2e` 對相符的 backend 通過。
- [ ] 正式 CSP 含 `wasm-unsafe-eval`，且沒有 `unsafe-eval`。
- [ ] `API_URL` 指向 HTTPS 的正式 API。
- [ ] S3 bucket CORS 允許正式 origin。
- [ ] backend 的 `PASSKEY_RP_ID` / `PASSKEY_RP_ORIGIN`、`CORS_ORIGINS` 相符。
- [ ] 在真實瀏覽器完成登入 + 新增/讀取/刪除日記。
- [ ] Passkey 登入正常；在支援 PRF 的認證器上可於設定頁啟用快速解鎖並免主密碼解鎖
      （否則確認主密碼 fallback 正常）。
- [ ] footer 顯示預期的 `APP_VERSION` 與 `GIT_HASH`。

## 回滾

重新部署上一個 image tag（或 checkout 前一版 tag 重建）。前端沒有伺服器狀態；
IndexedDB 在 0.1.0 與 1.0.0 間相容，因為 client 支援舊身分格式。若 release
改變 backend 契約，請一併回滾 backend。

## 已知限制

- 忘記 Master Password 時，只有在使用者曾設定復原通行碼（或有支援 PRF 且已包裝
  envelope 的 passkey）時才能復原；否則加密資料無法取回。
- ZIP 匯出是明文，已離開 E2EE 邊界。
- 友誼建立前建立、且沒有 `Share` 記錄的 friends 可見日記，朋友會得到 404。
- 解鎖期間 Master Key 可在瀏覽器讀取，XSS 或遭入侵的部署可繞過該 session 的 E2EE。

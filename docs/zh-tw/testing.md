# 測試

> English: [testing.md](../testing.md)

> 四種獨立的測試層：Vitest 密碼學單元測試、Playwright API 整合測試、Playwright
> 瀏覽器 e2e，以及 Playwright RWD 裝置設定檔。任何一層都可以單獨執行。

## 摘要

| 層級 | 執行器 | 指令 | 需要後端？ | 需要瀏覽器？ |
| ---- | ------ | ---- | ---------- | ------------ |
| 密碼學單元 | Vitest | `pnpm test` | 否 | 否 |
| API 整合 | Playwright | `pnpm test:api` | 是（自動啟動） | 否 |
| 瀏覽器 e2e | Playwright | `pnpm test:e2e` | 是（自動啟動） | Chromium |
| 響應式（RWD） | Playwright | `pnpm test:rwd` | 是（自動啟動） | 4 種裝置設定檔 |
| Lighthouse CI | `@lhci/cli` | `pnpm lighthouse` | 是 | Chromium |

## 密碼學單元測試（Vitest）

`src/lib/crypto/__tests__/` 隔離測試原語與流程：master key 衍生、身分包裝/解包與
遷移、entry key 包裝/解包、互動式交握、pending-handshake 狀態、re-key、AAD context
綁定（含跨 context 拒絕與 v1 相容）、驗證詞，以及 passkey PRF 包裝 Master Key
（KEK 推導、AAD 綁定、PRF 輸出擷取、舊版／竄改 envelope 拒絕）。

```bash
pnpm test          # 單次執行
pnpm test:watch    # watch 模式
```

Vitest 使用 `vitest.config.ts`，其中鏡射了 tsconfig 的 `@/* → ./src/*` 別名，因此
匯入 `@/lib/...` 的模組能正確解析。

## API 整合測試（Playwright）

`e2e/api-integration.spec.ts` 在 **Node 執行——不開瀏覽器**。它透過 Playwright 的
`APIRequestContext` 打到真實後端，並以測試專用登入端點認證；不涉及用戶端密碼學
模組。

```bash
pnpm test:api
```

`playwright.config.ts` 會自動啟動後端：

```bash
cd ../tripper-diary-server && ENV=TEST uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
```

`ENV=TEST` 會掛載 `/api/v1/testing/*`，其 `POST /api/v1/testing/login?email=...`
可簽發真實 session cookie 而不經過 OAuth provider。testing router 啟用時，伺服器
啟動會印出警告橫幅。

> 正式環境絕不可用 `ENV=TEST` 執行後端。它會繞過認證並放寬 cookie 旗標。

前置條件：後端環境已設定（`uv sync`）。在 `ENV=TEST` 下，伺服器啟動時會用
SQLite 自動建表，因此這次執行不需要 migration。請見
[伺服器 README](../../../tripper-diary-server/README.md)。

只跑單一 spec 或依測試名稱篩選：

```bash
npx playwright test --project=api api-integration
npx playwright test --project=api -g "entries"
```

### 整合測試涵蓋範圍

- 健康檢查與已設定的 OAuth provider 列表。
- 認證：未認證 `/me` 回 401；`/testing/login` 簽發可用 cookie、相同 email 具冪等
  性、登出會清除 session。
- 密碼身分來回存取與公開身分查詢。
- 日記 CRUD（建立/讀取/PATCH/刪除）與每位使用者資料隔離。
- 好友搜尋與初始好友列表。
- 404、422 與 `{ error: { code, message } }` 錯誤信封的形狀。

密碼學層級的不變量（handshake-v3 推導、安全碼、身分釘選、pending-handshake
金鑰、entry key 包裝、re-key）由 `src/lib/crypto/__tests__/` 的 Vitest 套件涵蓋。

### 已知限制（尚無 E2E 測試涵蓋）

沒有 `Share` 紀錄的 `friends` 可見日記會讓朋友得到 404（擁有者必須重新儲存日記
才能建立 share）。這仍是文件中記錄的產品限制，見
[deployment.md](deployment.md#已知限制)。

## 瀏覽器 e2e 測試

```bash
pnpm test:e2e
```

對 Next.js dev server 驅動 Chromium；Playwright 會同時啟動後端與前端。首次執行：

```bash
npx playwright install chromium
```

## 響應式（RWD）測試

```bash
pnpm test:rwd            # 四種裝置設定檔
pnpm test:rwd:chrome     # Pixel 7
pnpm test:rwd:safari     # iPhone 14
pnpm test:rwd:small      # Galaxy S5（320–360px 溢出）
pnpm test:rwd:tablet     # iPad Mini
```

這些測試以真實裝置設定檔（viewport、userAgent、`hasTouch`、deviceScaleFactor）執行
`e2e/responsive.spec.ts`。`hasTouch: true` 正是讓僅 hover 的 UI 失敗的關鍵。完整策略
與斷點掃描細節請見 [RWD_TESTING.md](../../RWD_TESTING.md)。

## Lighthouse CI

```bash
pnpm lighthouse
```

設定在 `lighthouserc.js`；稽核行動效能、無障礙與觸控目標大小。

## CI

`.github/workflows/lint.yml` 在每次 push/PR 執行 ESLint、`tsc --noEmit`、
Vitest 與正式 build。`release.yml` 在版本 tag 上執行相同檢查後建立 GitHub
release。Playwright API/e2e 仍需同層的 backend checkout，請在兩個 repo 都可取得
的環境中作為 release gate 執行。

## 設定注意事項

- `playwright.config.ts` 使用 `workers: 1` 與 `fullyParallel: false`，因為套件共用
  同一個後端資料庫。
- `reuseExistingServer: !process.env.CI` 在本機重複使用已啟動的服務。
- API URL 預設 `http://localhost:8000`、app URL 預設 `http://localhost:3000`；
  可用 `NEXT_PUBLIC_API_URL` / `NEXT_PUBLIC_APP_URL` 覆寫。

## 新增測試

- 純密碼學 → Vitest，放在 `src/lib/crypto/__tests__/`。
- 端點契約 → Playwright `--project=api`，透過 `/testing/login` 認證。
- UI 流程 → Playwright `chromium` project。
- 版面/溢出 → `responsive.spec.ts`（已接上 RWD projects）。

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
遷移、entry key 包裝/解包、prekey、handshake、分享/re-key，以及驗證詞。

```bash
pnpm test          # 單次執行
pnpm test:watch    # watch 模式
```

Vitest 使用 `vitest.config.ts`，其中鏡射了 tsconfig 的 `@/* → ./src/*` 別名，因此
匯入 `@/lib/...` 的模組能正確解析。

## API 整合測試（Playwright）

`e2e/api-integration.spec.ts` 與 `e2e/friends-integration.spec.ts` 在 **Node 執行
——不開瀏覽器**。它們打到**真實後端**，並使用**真實的用戶端密碼學模組**，不是 mock。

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

前置條件：後端環境已設定（`uv sync`）且資料庫已 migration。請見
[伺服器 README](../../../tripper-diary-server/README.md)。

只跑單一 spec 或依測試名稱篩選：

```bash
npx playwright test --project=api friends-integration
npx playwright test --project=api -g "safety code"
```

### 整合測試實際驗證什麼

好友/分享測試套件驗證的是安全性質，不只是 HTTP 狀態碼：

- **雙方安全碼一致** —— 兩邊推導出相同的六個詞。
- **竄改會被偵測** —— 伺服器替換身分金鑰時，推導出的詞不同（測試斷言它們*不*相等）。
- **錯誤簽章被拒絕** —— `Invalid handshake signature`。
- **密文原樣轉送** —— 包裝後的 entry key 在來回前後逐位元組相同。
- **收件者取得完全相同金鑰** —— 並用它解密真實 payload。
- **授權邊界成立** —— 非收件者得到 404、擁有者被提示使用 master key（400）、未認證
  呼叫得到 401。

### 已知限制（斷言目前行為）

`e2e/friends-integration.spec.ts` 包含 *"a friends-visible entry with no Share
record returns 404"*。它斷言的是**目前、不理想**的行為：若日記以
`visibility="friends"` 儲存但沒有 `Share` 紀錄（例如友誼在日記建立後才形成），朋友
無法取得金鑰，因為伺服器只有以 master key 包裝的副本，無法重新包裝。若實作
auto-share-on-accept，**此測試必須反轉**。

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

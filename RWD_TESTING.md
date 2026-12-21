# RWD 測試指南

本專案採用三層 RWD 測試策略：

| 方案  | 工具                     | 目的                           | 檔案                                               |
| ----- | ------------------------ | ------------------------------ | -------------------------------------------------- |
| **A** | Playwright 裝置模擬      | 真實觸控行為、斷點切換         | [`playwright.config.ts`](playwright.config.ts)     |
| **B** | Playwright viewport 掃描 | 抓斷點之間的溢出破洞           | [`e2e/responsive.spec.ts`](e2e/responsive.spec.ts) |
| **E** | Lighthouse CI            | 行動效能、無障礙、觸控目標稽核 | [`lighthouserc.js`](lighthouserc.js)               |

---

## 快速開始

### 前置：啟動服務

RWD 測試需要前後端都在跑：

```bash
# 終端 1 — 後端
cd tripper-diary-server
ENV=TEST uv run uvicorn app.main:app --host 0.0.0.0 --port 8000

# 終端 2 — 前端
cd tripper-diary-web
pnpm run dev
```

> Playwright 的 `webServer` 設定會自動啟動這兩個服務，但手動啟動可避免首次
> `uv sync` 造成的逾時。

### 執行測試

```bash
# 全部行動裝置（4 個 project）
pnpm run test:rwd

# 個別裝置
pnpm run test:rwd:chrome    # Pixel 7    412×915
pnpm run test:rwd:safari    # iPhone 14  390×844
pnpm run test:rwd:small     # Galaxy S5  360×640
pnpm run test:rwd:tablet    # iPad Mini  768×1024

# 檢視 HTML 報告
pnpm run test:rwd:report
```

### Lighthouse

```bash
pnpm run build
pnpm run lighthouse
```

`lighthouserc.js` 會自動解析 Playwright 下載的 Chromium 作為 `CHROME_PATH`，
不需要額外安裝 Chrome。

---

## 測試涵蓋範圍

### 1. 斷點行為（`RWD — breakpoint behaviour`）

- 768px 上下切換漢堡選單 / 桌面導航
- 行動選單展開、連結可點擊、選取後關閉
- 日記網格在手機 1 欄、平板 2 欄、桌面 3 欄

### 2. 版面完整性（`RWD — layout integrity`）

- 各頁面無水平溢出
- DatePicker 對話框不超出 viewport
- Modal 不超出 viewport

### 3. 觸控人因（`RWD — touch ergonomics`）

- 互動元件 ≥ 44px（WCAG 2.5.5 / Apple HIG）
- hover-only 元件在觸控裝置可觸及
- 卡片有 `active:` 觸控回饋

### 4. 斷點寬度掃描（`RWD — breakpoint width scan`）

掃描 `320 / 360 / 375 / 390 / 414 / 640 / 768 / 1024 / 1280` px，
每個寬度都檢查水平溢出。

### 5. 減少動態（`RWD — reduced motion`）

以 `page.emulateMedia({ reducedMotion: 'reduce' })` 驗證裝飾性動畫是否停用。

---

## 已知發現

測試以 `test.info().annotations` 與 `[RWD]` console log 回報問題。
**觸控人因相關的斷言已改為強制（enforced）**，回歸會讓 CI 變紅；
Lighthouse 效能項目仍以預算（budget）方式在 CI 中把關。

### 觸控目標（已修復 ✅）

以下元件原本低於 44px，現已修正，並由
[`responsive.spec.ts`](e2e/responsive.spec.ts:237) 的
`interactive controls meet the 44px minimum` 強制檢查：

| 元件               | 修正前  | 修正後              | 位置                                                     |
| ------------------ | ------- | ------------------- | -------------------------------------------------------- |
| 語言切換鈕         | 36×36   | 44×44 (`p-3`)       | [`Navbar.tsx:100`](src/components/layout/Navbar.tsx:100) |
| 主題切換鈕         | 36×36   | 44×44 (`p-3`)       | [`Navbar.tsx:109`](src/components/layout/Navbar.tsx:109) |
| 漢堡選單鈕         | 36×36   | 44×44 (`p-3`)       | [`Navbar.tsx:130`](src/components/layout/Navbar.tsx:130) |
| Footer 連結        | 20px 高 | 44px (`min-h-11`)   | [`Footer.tsx`](src/components/layout/Footer.tsx)         |
| Button `size="sm"` | 32px 高 | 44px (`min-h-11`)   | [`Button.tsx:36`](src/components/ui/Button.tsx:36)       |

測試會排除以下合理例外：行內文字連結、`sr-only` 視覺隱藏元素（如 skip link）、
品牌／Logo 連結，以及 Next.js dev-tools 覆蓋層。

### 減少動態（已修復 ✅）

[`globals.css:312`](src/app/globals.css:312) 的 `prefers-reduced-motion` 原本只關閉
`.psychedelic-bg` 與 `.psychedelic-text`，現已擴充涵蓋全部裝飾性動畫：

```css
@media (prefers-reduced-motion: reduce) {
  .psychedelic-bg,
  .psychedelic-text,
  .psychedelic-glow,
  .psychedelic-card,
  .orb-1,
  .orb-2,
  .orb-3,
  .orb-4 {
    animation: none;
  }
}
```

### Lighthouse 行動效能

以 `numberOfRuns: 3` 取中位數（throttled mobile）：

| 指標           | 實測      | 預算    | 狀態 |
| -------------- | --------- | ------- | ---- |
| Performance    | 0.59–0.65 | ≥ 0.70  | ⚠️   |
| Accessibility  | 0.98      | ≥ 0.90  | ✅   |
| Best Practices | 1.00      | ≥ 0.85  | ✅   |
| LCP            | 7.8s      | ≤ 4.0s  | ⚠️   |
| CLS            | 0.20      | ≤ 0.10  | ⚠️   |
| TBT            | 140ms     | ≤ 600ms | ✅   |

**LCP 7.8s** 與 **CLS 0.20** 是主要問題，可能來自：

- 無限迴圈動畫持續觸發 repaint
- sticky header 的 `backdrop-blur-md`
- 字型載入造成的版面位移

### hover-only 元件（已修復 ✅）

[`new/page.tsx:720`](src/app/diary/new/page.tsx:720) 的圖片刪除鈕原本用
`opacity-0 group-hover:opacity-100`，觸控裝置上永遠不可見（功能性缺陷）。

已改為 `opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100`，
並將點擊區從 `p-1`（24px）放大到 `p-2.5`（44px）。由
`hover-only controls are reachable on touch devices` 強制檢查。

### 卡片觸控回饋（已修復 ✅）

[`diary/page.tsx:347`](src/app/diary/page.tsx:347) 的日記卡片原本只有
`hover:scale-[1.02]`，觸控裝置點擊時無回饋。已加入 `active:scale-[0.98]`，
由 `cards give touch feedback via active: not hover:` 強制檢查。

---

## CI 整合

1.0.0 沒有獨立的 RWD workflow。`.github/workflows/lint.yml` 只跑 ESLint、
TypeScript、Vitest 與 production build；`.github/workflows/release.yml` 在版本
tag 上重跑同一組檢查。RWD 與 Lighthouse 目前是**發版前在本機或 release gate
環境手動執行**：

```bash
pnpm test:rwd
pnpm lighthouse
```

若要在 CI 恢復 RWD job，建議新增 workflow 並注意以下事項：

1. `responsive` — 矩陣策略跑 4 個裝置 project，上傳 Playwright 報告
2. `lighthouse` — 建置 production bundle 後跑 `lhci autorun`，上傳報告

觸發條件：push 到 main/master/develop/develope、PR、手動 dispatch。

### 重要：repo 佈局與路徑

`tripper-diary-web` 是**獨立的 git repo**（`git rev-parse --show-toplevel`
回傳 `.../tripper-diary-web`），workflow 位於該 repo 根目錄的
`.github/workflows/`。因此：

- workflow 內所有路徑**不加** `tripper-diary-web/` 前綴
- 不要設 `defaults.run.working-directory`（會與 repo 根目錄衝突）

### 重要：後端依賴

[`playwright.config.ts`](playwright.config.ts:56) 的 `webServer` 會嘗試啟動
後端：

```ts
command: 'cd ../tripper-diary-server && ENV=TEST uv run uvicorn ...'
```

`../tripper-diary-server` 只在**本地 monorepo 佈局**（兩個專案並排）下成立。
在 CI 上：

- 若只 checkout `tripper-diary-web`，該路徑不存在 → `webServer` 啟動失敗
- 但 `responsive.spec.ts` 會用 `page.route('**/api/v1/**')` **攔截所有 API
  呼叫**，不依賴真實後端，因此測試本身仍可執行

若要在 CI 完整跑 `api` project（執行 `e2e/api-integration.spec.ts`，**需要**真實
後端），必須在 workflow 加入 backend checkout 與 uv 安裝。`responsive.spec.ts`
則不需要後端。

### 瀏覽器需求

| Project        | 引擎     |
| -------------- | -------- |
| mobile-chrome  | Chromium |
| mobile-small   | Chromium |
| tablet         | Chromium |
| mobile-safari  | WebKit   |

因此 `playwright install --with-deps chromium webkit` 兩者都要裝。
Lighthouse job 只需 Chromium（`lighthouserc.js` 的 `resolveChromePath()`
會自動指向 Playwright 下載的 Chromium）。

---

## 撰寫新測試

新增 RWD 測試時，請遵循以下原則：

1. **需要登入的頁面** — 用 `gotoAuthed()`，並在找不到元素時 `test.skip()`
   而非硬失敗（E2E auth helper 用 localStorage，但 `AuthProvider` 走
   httpOnly cookie + IndexedDB，兩者不一定同步）。

2. **已知缺陷** — 用 `test.info().annotations.push({ type: 'rwd-finding', ... })`
   加 `console.log('[RWD] ...')`，不要用會失敗的斷言。

3. **真正的回歸** — 用一般 `expect()`，讓 CI 擋下來。

4. **動畫干擾** — 截圖比對前先注入 `* { animation: none !important; }`。

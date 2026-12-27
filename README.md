# Tripper Diary — 前端（Web）

> 端對端加密（E2EE）日記的前端，使用 [Next.js](https://nextjs.org)（App Router）打造。

所有加密、解密與金鑰管理都在瀏覽器內完成，伺服器只會看到密文。技術細節請見 [`docs/`](docs/)。

## 需求

- Node.js 22+
- [pnpm](https://pnpm.io/) 10

## 快速啟動

```bash
cd tripper-diary-web

# 安裝依賴
pnpm install

# 建立環境變數檔
cp .env.example .env.local
```

編輯 `.env.local`，至少設定後端網址：

```env
NEXT_PUBLIC_API_URL=http://localhost:8000
```

啟動開發伺服器：

```bash
pnpm dev
```

開啟 <http://localhost:3000>。

> 需要後端同時執行才能完整使用。請見 [`../tripper-diary-server/README.md`](../tripper-diary-server/README.md)。

## 常用指令

| 指令            | 說明                         |
| --------------- | ---------------------------- |
| `pnpm dev`      | 啟動開發伺服器               |
| `pnpm build`    | 生產建置                     |
| `pnpm start`    | 啟動生產伺服器               |
| `pnpm lint`     | 執行 ESLint                  |
| `pnpm test`     | 執行 Vitest 單元測試         |
| `pnpm test:e2e` | 執行 Playwright 瀏覽器測試   |
| `pnpm test:api` | 執行 Playwright API 整合測試 |

## 環境變數

| 變數                   | 必填 | 預設                    | 說明                              |
| ---------------------- | ---- | ----------------------- | --------------------------------- |
| `NEXT_PUBLIC_API_URL`  | 是   | `http://localhost:8000` | 後端 API 位址                     |
| `API_URL`              | 否   | —                       | 執行期覆寫（Docker/k8s 建議使用）；build 時也進入 CSP |
| `S3_PUBLIC_ORIGIN`     | 否   | —                       | build 時加入 CSP `connect-src` 的 S3/MinIO origin |
| `NEXT_PUBLIC_APP_URL`  | 否   | `http://localhost:3000` | 應用程式基底網址                  |
| `NEXT_PUBLIC_GIT_HASH` | 否   | git short hash          | 顯示於介面的版本標記              |

## 文件

| 文件                                         | 內容                                              |
| -------------------------------------------- | ------------------------------------------------- |
| [docs/development.md](docs/development.md)   | 本機開發、腳本、環境變數、Docker 建置             |
| [docs/architecture.md](docs/architecture.md) | App Router 結構、providers、API client、資料流    |
| [docs/crypto.md](docs/crypto.md)             | E2EE 原語、金鑰階層、互動式交握、安全碼、威脅模型 |
| [docs/testing.md](docs/testing.md)           | Vitest、Playwright、RWD、Lighthouse               |
| [docs/deployment.md](docs/deployment.md)     | 生產建置、S3 CORS、CSP、上線檢查                  |
| [docs/zh-tw/](docs/zh-tw/architecture.md)    | 繁體中文文件                                      |
| [SECURITY.md](SECURITY.md)                   | 安全邊界與漏洞回報                                |
| [CHANGELOG.md](CHANGELOG.md)                 | 版本紀錄                                          |

## 授權

Proprietary — 僅供內部使用。請見 [LICENSE](LICENSE)。

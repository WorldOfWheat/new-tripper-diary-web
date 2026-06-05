# 端對端加密日記 (E2EE Diary) - 前端實作規格書

這份文件旨在作為開發前端應用時的參考指南，詳細說明了後端 API 的架構、核心密碼學流程（E2EE）以及前端需要處理的資料流。

## 1. 系統架構與技術要求

*   **認證機制**：使用 OAuth (Google/GitHub) 進行初步認證，後端回傳 JWT Token 進行後續 API 請求。
*   **端對端加密 (E2EE)**：伺服器**不會**也**不能**知道使用者的明文日記內容。所有加密、解密、金鑰生成都必須在前端使用 **Web Crypto API** 完成。
*   **多媒體儲存**：圖片與文字檔透過 S3 Presigned URL 直接與雲端物件儲存溝通，減輕後端負擔。
*   **資料庫**：後端使用 PostgreSQL/SQLite，僅儲存加密後的資料包 (Ciphertext) 與中介資料。

---

## 2. 核心 E2EE 密碼學流程 (前端必作)

### 2.1 主密鑰 (Master Key) 與身分認證
1.  **設定主密鑰**：
    *   使用者在前端輸入自訂的「主密碼 (Master Password)」。
    *   前端使用 Key Derivation Function (如 Argon2id) 生成 **Master Key**。
    *   將 KDF 參數與驗證用的 Verifier 儲存到後端 (`POST /api/v1/me/master-key/verifier`)。
2.  **登入驗證**：
    *   從後端獲取隨機 Challenge (`GET /api/v1/me/master-key/challenge`)。
    *   前端用 Master Key 對其進行簽章/計算，並送回後端驗證 (`POST /api/v1/me/master-key/verify`)。
    *   **注意：Master Key 絕對不能上傳給後端！**

### 2.2 密碼學身分 (Crypto Identity) 與 Prekeys (Signal Protocol)
1.  **生成 Identity Keys**：
    *   前端生成兩對金鑰：**Signing Key Pair** (如 Ed25519) 與 **Key Agreement Key Pair** (如 X25519)。
    *   私鑰必須使用 **Master Key** 進行對稱加密 (Aead) 後才能上傳。
    *   將公鑰與加密後的私鑰上傳至後端 (`PUT /api/v1/me/crypto-identity`)。
2.  **生成 Prekeys**：
    *   為了支援非同步的好友邀請，前端需預先生成多把一次性的 Key Agreement Key Pairs (Prekeys)。
    *   將 Prekeys 的公鑰使用 Signing Key 簽名後，批量上傳給後端 (`POST /api/v1/me/prekeys`)。

### 2.3 日記加密與上傳 (Entries & S3 Objects)
1.  **產生隨機的 Entry Key**：
    *   每篇日記前端都要生成一把隨機的對稱金鑰 (`entry_key`)。
    *   將這把 `entry_key` 用 **Master Key** 加密，作為 `entry_key_wrapped_by_master`。
2.  **檔案加密與 S3 上傳**：
    *   前端將純文字內容打包成 JSON，圖片轉成 Blob。
    *   **使用 `entry_key` 在前端加密這些檔案**。
    *   向後端請求上傳 URL (`POST /api/v1/objects/presign-upload`)。
    *   前端使用 PUT 方法將「加密後的二進位檔案」直傳至 S3。
    *   通知後端上傳完成 (`POST /api/v1/objects/commit`)。
3.  **編譯 Manifest 與建立日記**：
    *   前端建立一個 `payload_manifest` JSON，記錄哪些 S3 Object 屬於文字，哪些是圖片的順序。
    *   **使用 `entry_key` 加密這個 Manifest** (`payload_manifest_cipher`)。
    *   將所有加密封包與 Metadata 送給後端 (`POST /api/v1/entries`)。

### 2.4 好友邀請與日記分享
1.  **發送好友邀請 (Diffie-Hellman Handshake)**：
    *   A 取得 B 的 Identity Key 與一把 Prekey (`POST /api/v1/prekeys/claim`)。
    *   A 生成 Ephemeral Key，與 B 的 Prekey 進行 Diffie-Hellman 金鑰交換，生成共享密鑰 (Shared Secret)。
    *   A 用 Shared Secret 加密問候訊息，發送給 B (`POST /api/v1/friends/requests`)。
2.  **接收與解密好友邀請**：
    *   B 從後端取得邀請訊息，使用自己的 Prekey 私鑰與 A 的 Ephemeral Public Key 計算出同樣的 Shared Secret，藉此解密訊息並建立連線。
3.  **分享日記**：
    *   A 決定將某篇日記分享給好友 B。
    *   A 拿出該日記的 `entry_key`，並使用 **A 與 B 之間的 Shared Secret** 對其重新加密（Wrapped Key）。
    *   上傳分享紀錄給後端 (`POST /api/v1/shares`)。
    *   B 收到後，用 Shared Secret 解出 `entry_key`，就能存取 S3 去下載並解密日記內容。

---

## 3. API Endpoints 總覽

所有 API 都位於 `/api/v1` 前綴下，並需要攜帶 `Authorization: Bearer <jwt_token>` 標頭。

### 認證 (Auth)
*   `GET /auth/oauth/providers`：獲取支援的 OAuth 供應商與登入連結。
*   `POST /auth/oauth/callback`：送出 OAuth code 交換 JWT Access & Refresh Token。
*   `POST /auth/refresh`：刷新 Token。
*   `POST /auth/logout`：登出。

### 使用者與身分 (Me)
*   `GET /me`：獲取自己的基本資料。
*   `GET /me/master-key/challenge`：取得 Master Key 挑戰。
*   `POST /me/master-key/verify`：驗證 Master Key 挑戰。
*   `POST /me/master-key/verifier`：初次設定 Master Key KDF 參數與 Verifier。
*   `PUT /me/crypto-identity`：上傳公鑰與被 Master Key 加密的私鑰。

### Prekeys 機制
*   `POST /me/prekeys`：批量上傳一次性 Prekeys。
*   `GET /me/prekeys/status`：檢查剩餘未被使用的 Prekeys 數量。
*   `POST /prekeys/claim`：(為了加好友) 領取指定用戶的一把 Prekey 與身分公鑰。

### S3 檔案直傳 (Objects)
*   `POST /objects/presign-upload`：告知後端要上傳幾個加密檔案，獲取對應數量的 PUT Presigned URLs。
*   `POST /objects/commit`：通知後端 S3 檔案已上傳完畢，可將狀態轉為 Committed。
*   `POST /objects/presign-download`：獲取 GET Presigned URLs 以便下載加密檔案。

### 日記操作 (Entries)
*   `POST /entries`：建立一篇新日記 (需包含加密後的 key、manifest 與 object ids)。
*   `GET /entries`：分頁列出自己的日記。
*   `GET /entries/{entry_id}`：獲取日記詳情。
*   `PATCH /entries/{entry_id}`：更新日記 Metadata (例如：是否標記星號、標題、日期)。
*   `PUT /entries/{entry_id}/payload`：更新日記實體內容 (覆蓋 manifest 與 S3 objects)。
*   `DELETE /entries/{entry_id}`：刪除日記。

### 好友與分享 (Friends & Shares)
*   `POST /friends/requests`：發送好友交握訊息 (Handshake)。
*   `GET /friends/requests/incoming`：查看收到的好友邀請。
*   `GET /friends/requests/{id}/handshake-messages`：獲取交握訊息內容以便解密。
*   `POST /friends/requests/{id}/accept`：同意好友邀請並建立 Friendship。
*   `GET /friends`：列出好友名單。
*   `POST /shares`：把指定的日記 `entry_key` 用好友的密鑰加密並分享給他。
*   `GET /shares/incoming`：獲取好友分享給自己的日記列表。

---

## 4. 前端資料結構重點

在呼叫 API 時，所有的加密資料包都遵循 `CipherEnvelope` 的結構，前端在加密時務必記錄好相關的演算法參數：

```json
{
  "ciphertext_b64": "Base64 編碼的密文",
  "alg": "使用的演算法 (例如: AES-GCM, XChaCha20-Poly1305)",
  "nonce_b64": "隨機產生的 Nonce / IV (Base64)",
  "aad_b64": "附加認證數據 (Optional, Base64)",
  "version": 1
}
```

> [!IMPORTANT]  
> 由於 Web Crypto API 原生不支援 Ed25519 / X25519 等較新的橢圓曲線，建議在前端引入成熟的密碼學函式庫，例如 **`libsodium.js`**，以完善處理 E2EE 中所需的 Sign、Key Agreement 與 Aead 加密。

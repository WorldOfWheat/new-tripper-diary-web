# 用戶端 E2EE 設計

> English: [crypto.md](../crypto.md)

> 所有密碼學都在瀏覽器執行。伺服器只儲存密文與公鑰。本文件說明
> `src/lib/crypto/` 實作的原語與流程。

## 原語

| 用途 | 原語 | 實作 |
| ---- | ---- | ---- |
| Password → Master Key | Argon2id13（`crypto_pwhash`，interactive 參數） | libsodium-wrappers-sumo |
| 認證加密 | XChaCha20-Poly1305 IETF | libsodium |
| 簽章 | Ed25519（`crypto_sign`） | libsodium |
| 金鑰協議 | X25519（`crypto_scalarmult`） | libsodium |
| 金鑰雜湊 / KDF 合併 | BLAKE2b（`crypto_generichash`） | libsodium |
| 物件 checksum | SHA-256 | Web Crypto（`crypto.subtle.digest`） |

> 注意：`verifyFriend.ts` 的驗證詞推導使用 `crypto_generichash`
> （BLAKE2b-256）。部分註解寫成 SHA-256，以程式碼為準。

## 金鑰階層

```
master password
   │ Argon2id (salt + opslimit + memlimit, stored as kdf_params)
   ▼
Master Key (32 bytes, never sent to server)
   ├── wraps Ed25519 signing private key      ┐
   ├── wraps X25519 agreement private key     ├ identity bundle
   ├── wraps each retained prekey private key ┘
   │
   ├── wraps per-entry entry keys
   └── wraps per-friend shared secrets

entry payload ── encrypted by ── entry key (random 32 bytes)
```

Master Key 在 session 期間留在記憶體，並以 hex 快取在 IndexedDB 30 分鐘
（`MASTER_KEY_EXPIRY_MS`）。JWT/refresh token **不**放在 JS 可讀的儲存空間——它們是
httpOnly cookie。

## Master Key 設定與驗證

`setupMasterKey(password)`：

1. 以 Argon2id 衍生 Master Key（`deriveMasterKey`），產生 `salt_b64`、
   `opslimit`、`memlimit`。
2. 以 Master Key 作為 seed，衍生決定性的 Ed25519 金鑰對。
3. **公鑰**即上傳到伺服器的 verifier，KDF 參數一併儲存。

之後要證明持有時，伺服器發出隨機 challenge；用戶端用 seed 衍生的 Ed25519 金鑰簽署
（`signChallenge`），伺服器再以儲存的 verifier 驗簽。Master Key 本身從不離開裝置。

變更 master password 會觸發 **re-key**：用戶端以新的 Master Key 重新包裝身分私鑰
bundle 與每個已儲存的 prekey 私鑰，並在一次 `/me/re-key` 請求中上傳。伺服器會原子性
地替換所有包裝後的 blob。

## 密碼身分

`generateIdentityKeys()` 產生：

- **Ed25519** 簽章金鑰對（身分認證），以及
- **X25519** 協議金鑰對（DH）。

`wrapIdentityPrivateKeys(masterKey, identity, prekeyPrivateKeys)` 序列化：

```json
{
  "signing_private_key_b64": "...",
  "agreement_private_key_b64": "...",
  "prekey_private_keys": [{ "prekey_id": 1, "private_key_b64": "..." }]
}
```

並包裝成 `CipherEnvelope`。伺服器明文儲存公鑰，加上這個包裝後的 bundle。

`resolveIdentityFromWrapped()` 同時支援目前的 bundle 格式與舊格式（身分金鑰直接由
Master Key 衍生），因此舊帳號仍可運作。

## Prekeys

- `generatePrekeys()` 產生一次性 X25519 金鑰對。
- **公鑰**由 Ed25519 身分金鑰簽署後上傳（`POST /me/prekeys`）；發送者原子地領取
  一個。
- **私鑰**留在本機，並**各自包裝**後上傳到 `/me/prekey-private-keys`
  （只追加：`INSERT ... ON CONFLICT DO NOTHING`）。這可避免兩台裝置同時補充時互相
  覆蓋。
- 接收者依 `prekey_id` 只取所需的那一個 prekey，用 Master Key 解開後完成 DH。

## 好友 handshake（X3DH 風格）

```mermaid
sequenceDiagram
    participant A as 發送者
    participant S as 伺服器
    participant B as 接收者
    A->>S: POST /prekeys/claim (B)
    S-->>A: IK_B + 一次性 OPK_B
    A->>A: 推導 sharedSecret、加密 greeting、簽署 ephemeral key
    A->>S: POST /friends/requests（含 handshake message）
    S-->>B: GET incoming request / handshake messages
    B->>B: 推導相同 secret、驗證 Ed25519 簽章
    B-->>A: 離線比對 6 字安全碼
```

`performSenderKeyAgreement()`（發起方）使用收件者的身分協議金鑰 `IK_B` 與已領取的
一次性 prekey `OPK_B`：

```
DH1 = DH(IK_A, OPK_B)      sender identity  × recipient prekey
DH2 = DH(EK_A, IK_B)       sender ephemeral × recipient identity
DH3 = DH(EK_A, OPK_B)      sender ephemeral × recipient prekey
DH4 = DH(EK_A, OPK_B)      (implementation uses the prekey for both slots)
sharedSecret = BLAKE2b(DH1 || DH2 || DH3 || DH4)
```

若沒有可用的 prekey，會退化為單一 DH `DH(EK_A, IK_B)` 以維持向後相容。

發送者接著：

1. 用共享密鑰加密 `handshake-v1` 問候訊息（證明持有金鑰），
2. 用 Ed25519 身分金鑰簽署 ephemeral 公鑰，
3. 將 `{ ephemeral public key, wrapped payload, signature, recipient_prekey_id }`
   張貼到 `/friends/requests/{id}/handshake-messages`。

接收者執行 `performReceiverKeyAgreement()` 推導相同密鑰並驗簽（簽章錯誤會拋出
`Invalid handshake signature`）。

推導出的共享密鑰會存在本機，**並且**以 Master Key 包裝後上傳到 `/friend-secrets`，
因此 IndexedDB 被清除或換裝置後仍可復原。

## 安全碼

`computeVerificationWords(mySigningPk, theirSigningPk, sharedSecret)`：

```
input = sorted(Ed25519_pk_A, Ed25519_pk_B) || sharedSecret
hash  = BLAKE2b-256(input)
words = [ WORD_LIST[hash[0..5]] ]        // 6 words from a 256-word list
```

雙方在線外（口頭朗讀 / 比對）推導出相同的六個詞。若伺服器在 handshake 期間替換
身分金鑰，推導出的詞會不同——這就是對抗惡意伺服器換鑰的防線。

## 日記加密

- `generateEntryKey()` — 32 個隨機位元組。
- `wrapEntryKey(masterKey, entryKey)` / `unwrapEntryKey(...)` — 以 Master Key 包裝的
  XChaCha20-Poly1305 信封。
- payload（文字與圖片）以 entry key 加密。包裝後的 **payload manifest** 將物件 id
  綁定到 entry key；日記列同時以明文儲存文字/圖片物件 id，讓伺服器能授權並 presign
  下載。物件*內容*仍是密文。
- 每個信封都帶 `alg`、`nonce_b64`、選用 `aad_b64` 與 `version`；解密會拒絕不支援的
  演算法與驗證失敗。

## 標籤與本機全文搜尋

- `title` 與 `tags` 是**明文中介資料**，與日期、字數、可見性一起存在 PostgreSQL。
  標籤會做 NFKC 正規化、casefold 比對、去重，並以使用者為範圍。伺服器因此可以
  篩選與統計標籤；代價是標籤名稱和標題一樣對營運者可見。
- 日記內文仍為密文，所以全文搜尋在瀏覽器執行。`searchIndex.ts` 會增量抓取使用者
  可解密的日記、解密文字（Master Key 或本機 fallback key），並快取到
  `tripper_diary_search` IndexedDB。`searchText.ts` 在本機計分與產生摘要，
  不會上傳任何查詢或內文。
- 索引以 `entry_id` 為鍵，當 `updated_at`、標題或標籤變更時重建。只有標籤的
  PATCH 會明確更新 `updated_at`，讓 client 能偵測到。
- 索引在裝置上以明文存在。登出、401、切換使用者時會清除，但單純關閉分頁不會。
  這是 `SECURITY.md` 所述本機威脅面的一部分。

## 與朋友分享日記

`encryptEntryKeyForFriend(sharedSecret, entryKey)` 以朋友的共享密鑰包裝 entry key；
結果張貼到 `/shares` 並存為 `Share`。收件者透過 `/entries/share-key/{id}` 取得，並
用相同的共享密鑰解開。收件者接著可透過 `/objects/presign-download` 下載並解密物件。

限制：若 `friends` 可見性的日記**沒有** `Share` 紀錄，伺服器只有擁有者以 Master Key
包裝的副本，無法為朋友重新包裝。接收者會得到 404。這由
`e2e/friends-integration.spec.ts` 涵蓋，且刻意斷言為目前（不理想）的行為。

## 資料救援、匯出與刪除

- **Master Password 無法復原。** Master Key 由密碼衍生且從未存到伺服器；若密碼與
  所有已解鎖裝置都遺失，加密日記將無法取回。
- **匯出為明文。** `exportArchive.ts` 產生的 ZIP 是在裝置上解密後的內容，已離開
  E2EE 邊界；請視為敏感資料，不要上傳到共享儲存。
- **刪除。** 刪除日記會移除伺服器上的中介資料與物件，但本機匯出、瀏覽器下載或
  營運備份中的副本不會自動消失。
- **換裝置。** 輸入 Master Password 後，包裝後的身分 bundle、prekey 私鑰與朋友
  共享密鑰可從伺服器還原，不依賴原本的 IndexedDB。

## 威脅模型

| 攻擊者能力 | 緩解方式 |
| ---------- | -------- |
| 讀取資料庫 | 所有密鑰皆為密文；Master Key 從未儲存 |
| 讀取 S3 | 物件以 entry key 加密 |
| 在 handshake 期間替換身分金鑰 | 安全碼比對失敗 |
| 重放/竄改 handshake | 簽章驗證 + AEAD 認證 |
| 清除本機儲存 / 換裝置 | 包裝後的身分 bundle 與朋友密鑰可從伺服器還原 |
| 竊取已登入的瀏覽器 | 僅限於記憶體中的 Master Key 生命週期；此情境未防禦——請依賴裝置安全與登出 |
| 對應用注入腳本（XSS） | 正式環境 CSP 移除 `unsafe-eval`，但解鎖期間 Master Key 仍可被讀取；需注意依賴與輸出安全 |
| 入侵前端部署 | 可提供惡意 JS；E2EE 無法防禦惡意 client。請固定 image、審查變更並使用 release 完整性控制 |

伺服器仍可觀察中介資料（誰與誰通訊、日記大小與日期）、丟棄訊息與阻斷服務，但無法
讀取日記內容或 entry key。

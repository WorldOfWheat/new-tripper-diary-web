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
- **公鑰**由 Ed25519 身分金鑰簽署後上傳（`POST /me/prekeys`）。發送者會原子地
  領取 prekey；`handshake-v2` 會領取兩把（signed-prekey 槽位與可選的
  one-time-prekey 槽位）。伺服器會：
  - 以 `(user_id, prekey_id)` 唯一約束拒絕重複的 prekey id；
  - 拒絕 `identity_version` 與目前身分不符的上傳；
  - 以 `INSERT ... ON CONFLICT DO NOTHING` 冪等寫入。
- **私鑰**留在本機，並**各自包裝**後上傳到 `/me/prekey-private-keys`
  （只追加：`INSERT ... ON CONFLICT DO NOTHING`）。這可避免兩台裝置同時補充時互相
  覆蓋。
- `POST /prekeys/claim` 以條件式
  `UPDATE ... WHERE claimed_by IS NULL` 原子領取，因此兩個並行請求不會拿到同一把
  prekey。已領取的 prekey 會記錄 `claimed_at`。
- 領取有 `(claimer, target)` 與 target 的速率上限，避免單一帳號把別人的 prekey
  pool 耗乾、迫使對方降級到較弱的 handshake。
- 接收者依 `prekey_id` 只取所需的那一個 prekey，用 Master Key 解開後完成 DH。
- 清理會依 `PREKEY_CLAIMED_RETENTION_DAYS` 刪除已領取的 prekey，並依
  `PREKEY_UNCLAIMED_EXPIRY_DAYS` 刪除從未使用的 prekey。

## 好友 handshake（handshake-v2）

> 舊用戶端與既有 handshake 仍使用 `handshake-v1`。新的 handshake 一律使用
> `handshake-v2`；接收端依 `type` 分流。v2 失敗時**不會**靜默降級成 v1。

```mermaid
sequenceDiagram
    participant A as 發送者
    participant S as 伺服器
    participant B as 接收者
    A->>S: POST /prekeys/claim (B) ×2
    S-->>A: IK_B + SPK_B + 可選的 OPK_B
    A->>A: 驗證每個 prekey 的 Ed25519 簽章
    A->>A: 推導 sharedSecret、簽署完整 transcript
    A->>S: POST /friends/requests（含 handshake-v2）
    S-->>B: GET incoming request / handshake messages
    B->>B: 驗證 transcript 簽章、推導相同 secret
    B-->>A: 離線比對 6 字安全碼
```

### 兩個 prekey 槽位

`handshake-v2` 會向收件者領取**兩把不同**的 prekey：

- **signed-prekey 槽位**（`recipient_prekey_id`），以及
- 可選的 **one-time-prekey 槽位**（`recipient_one_time_prekey_id`）。

用戶端在用之前，必須以收件者的 Ed25519 身分簽章金鑰驗證**兩把** prekey 的簽章。
主流程中 `verifyPrekeySignature()` 是強制的；驗簽失敗會中止 handshake。

### DH 輸入

`performSenderKeyAgreement()`（發起方）使用收件者的身分協議金鑰 `IK_B`、
signed prekey `SPK_B`，以及可選的 one-time prekey `OPK_B`：

```
DH1 = DH(IK_A, SPK_B)      sender identity  × recipient signed prekey
DH2 = DH(EK_A, IK_B)       sender ephemeral × recipient identity
DH3 = DH(EK_A, SPK_B)      sender ephemeral × recipient signed prekey
DH4 = DH(EK_A, OPK_B)      sender ephemeral × recipient one-time prekey（可選）
```

沒有 one-time prekey 時會省略 DH4（3-DH 變體）。實作不會再把 DH3 複製成 DH4。

### KDF 與 transcript 綁定

```
F       = 32 bytes 的 0xFF（X25519 domain separator）
context = "tripper-x3dh-v2" || initiator_signing_pk || recipient_signing_pk
          || u32(signed_prekey_id) || u32(one_time_prekey_id)
sharedSecret = BLAKE2b-256(F || DH1 || DH2 || DH3 [|| DH4] || context)
```

發送者用 Ed25519 身分金鑰簽署**完整 transcript**：

```
transcript = context || ephemeral_public_key || canonical(payload_cipher)
signature  = Ed25519_sign(transcript)
```

`canonical(payload_cipher)` 會對 `alg`、`version`、`nonce_b64`、
`ciphertext_b64`、`aad_b64` 做長度前綴編碼。這把雙方身分、兩個 prekey 槽位、
ephemeral key 與實際密文全部綁在一起。接收者在做任何 DH 之前先驗簽（簽章錯誤會
拋出 `Invalid handshake signature`）。

伺服器也會檢查兩個 prekey id 都屬於收件者、且由發送者領取，並確認
`using_prekey.prekey_id` 與 `recipient_prekey_id` 一致。這不取代用戶端驗簽，
只是拒絕格式錯誤或任意的 id。

### 不靜默降級

- 發送者若領不到 signed prekey，會直接中止好友請求，**不會**退回 legacy
  單一 DH。
- 接收者若無法解開 handshake 指定的 prekey 私鑰，會直接中止，不會默默推導出
  不同的密鑰。
- `handshake-v1` 僅為既有 handshake 保留。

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

檢視既有好友安全碼時，必須要有已儲存的 shared secret。**沒有**只靠公鑰的備援
算法，因為那會與 handshake 當下顯示的詞不一致。

## 本機 TOFU 身分釘選

用戶端第一次看到好友的長期身分金鑰時，會把它們釘選起來（Trust On First Use）。
釘選資料存在**獨立的 IndexedDB database**（`tripper_diary_identity_pins`），而不是
`secureStorage`，因為 401 會清除 `secureStorage`，把信任歷史一起洗掉。釘選會依登入
的 owner user id 隔離，同一台瀏覽器的不同帳號不會共用。

每筆釘選包含：

```
ownerUserId, friendUserId,
signingPublicKeyB64, agreementPublicKeyB64, identityVersion,
firstSeenAt, lastSeenAt, verifiedAt
```

每次取得好友身分金鑰時都會檢查：

| 流程 | 行為 |
| ---- | ---- |
| 發送邀請（`handleAddFriend`） | 第一次看到就釘選；相同就繼續；不同就顯示金鑰變更警告與新的安全碼 |
| 接受邀請（`handleAccept`） | 對發送者做同樣檢查，通過後才推導 shared secret |
| 檢視安全碼（`handleShowSecurityCode`） | 金鑰不同就阻擋，並說明舊安全碼已失效；需重新加好友或線外驗證新金鑰 |

第一次釘選時 `verifiedAt` 是空的；使用者確認 6 字安全碼後才會設為現在時間。金鑰
不同時是**硬失敗**，pin 不會被自動覆寫。Handshake 仍會推導新的安全碼讓使用者線外
比對，但只有使用者明確確認後才會呼叫 `trustChangedIdentity` 更新 pin。檢視既有好友
安全碼時，按「完成」也會把 pin 標記為已驗證。

本機 TOFU 的限制：

- **不保護第一次接觸**。惡意伺服器可以在任何 pin 存在之前給假身分；第一次仍要靠
  6 字安全碼。
- **釘選是 per-device**。換裝置或清除網站資料後會重新 TOFU。
- **不偵測 equivocation**。伺服器對不同裝置展示不同金鑰歷史時，需要 key
  transparency log 才能發現。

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

## 已知限制

- **沒有 Double Ratchet。** handshake 推導出的 per-friend 共享密鑰會長期重複使用，
  用來包裝每一次分享的 entry key。若該密鑰（或 Master Key）外洩，與該好友的過去與
  未來分享都會曝險。X3DH 只保護初始協議，不保護後續分享串流的前向保密。
- **signed-prekey 槽位仍是一把一次性 prekey。** handshake-v2 用兩把不同的 one-time
  prekey，讓 DH3 與 DH4 互相獨立；但還沒有獨立於一次性 pool 之外、可定期輪替的
  中期 signed prekey。
- **第一次接觸仍需安全碼。** 本機 TOFU 可以抓到第一次之後的金鑰變更，但惡意伺服器
  仍可在任何 pin 存在前給假身分。目前沒有 key transparency log，因此第一次接觸與
  跨裝置的 equivocation 無法自動偵測。
- **沒有 post-compromise security。** 裝置解鎖時被入侵，攻擊者可讀取 Master Key 與
  後續明文；沒有 ratchet 可恢復。
- **Legacy handshake。** `handshake-v1` 仍為既有 handshake 保留；它的 DH3 與 DH4
  共用同一把 prekey，因此仍有上述歷史限制。

## 威脅模型

| 攻擊者能力 | 緩解方式 |
| ---------- | -------- |
| 讀取資料庫 | 所有密鑰皆為密文；Master Key 從未儲存 |
| 讀取 S3 | 物件以 entry key 加密 |
| 在 handshake 期間替換身分金鑰 | 安全碼比對失敗；prekey 簽章可抓到只換 prekey 的情況 |
| 更換先前已釘選的身分金鑰 | 本機 TOFU pin 會阻擋 handshake，直到使用者確認新的安全碼 |
| 只替換 prekey、保留身分金鑰 | 用戶端 Ed25519 prekey 驗簽失敗 |
| 重放/竄改 handshake | 完整 transcript 簽章（身分 + prekey id + ephemeral + payload）+ AEAD 認證 |
| 耗盡受害者的 prekey pool | 原子領取、prekey id 唯一、target 速率上限、不靜默降級 |
| 清除本機儲存 / 換裝置 | 包裝後的身分 bundle 與朋友密鑰可從伺服器還原 |
| 竊取已登入的瀏覽器 | 僅限於記憶體中的 Master Key 生命週期；此情境未防禦——請依賴裝置安全與登出 |
| 對應用注入腳本（XSS） | 正式環境 CSP 移除 `unsafe-eval`，但解鎖期間 Master Key 仍可被讀取；需注意依賴與輸出安全 |
| 入侵前端部署 | 可提供惡意 JS；E2EE 無法防禦惡意 client。請固定 image、審查變更並使用 release 完整性控制 |

伺服器仍可觀察中介資料（誰與誰通訊、日記大小與日期）、丟棄訊息與阻斷服務，但無法
讀取日記內容或 entry key。

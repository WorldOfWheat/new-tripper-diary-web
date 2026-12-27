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
   ├── 由 Argon2id(password) KEK 解鎖（原本的密碼路徑）
   ├── 由 Passkey PRF → KEK 解鎖（每把 passkey 各自一份 envelope，選用）
   ├── wraps Ed25519 signing private key      ┐
   ├── wraps X25519 agreement private key     ┘ identity bundle
   │
   ├── wraps per-entry entry keys
   └── wraps per-friend shared secrets
```

**沒有 prekey。** 好友交握是互動式的兩趟流程（見下），只需要雙方的長期身分金鑰，
不需要任何事先發布、領取或儲存的一次性金鑰池。

Master Key 在 session 期間留在記憶體，並以 hex 快取在 IndexedDB 30 分鐘
（`MASTER_KEY_EXPIRY_MS`）。JWT/refresh token **不**放在 JS 可讀的儲存空間——它們是
httpOnly cookie。

## AAD 綁定

新信封使用 `version: 2` 並攜帶 `aad_b64`；舊的 `version: 1` 信封仍可在無 AAD 下
解密。AAD 由 `src/lib/crypto/aad.ts` 以
`"tripper-aad-v1" || lengthPrefixed(purpose) || lengthPrefixed(field)...` 建構，
只包含不可變的公開識別資料（不放標題、標籤等可變中介資料）。

| Purpose | 綁定欄位 | 防止 |
| ---- | ---- | ---- |
| `entry-key` | owner、text object id、依序的 image object ids | 把包裝後的 entry key 搬到別的日記/物件集合 |
| `entry-manifest` | owner、text object id、依序的 image object ids | manifest 指向不同的物件集合 |
| `entry-payload` | owner、object id、kind（`text_json` / `image`） | 交換文字/圖片密文或重排圖片 |
| `identity-bundle` | owner、identity version、兩把公鑰 | 混搭不同版本的身分 bundle 或公鑰 |
| `friend-secret` | owner、friend user id | 把包裝後的共享密鑰搬到另一位好友 |
| `pending-handshake-key` | owner、friend request id、recipient | 把 pending 臨時金鑰搬到另一個邀請 |
| `share-entry-key` | sender、recipient、entry id | 把分享金鑰複製到別的日記或收件者 |
| `handshake-v3-greeting` | 交握 context、雙方的臨時金鑰 | greeting 的 context 綁定（transcript 簽章已涵蓋） |
| `passkey-kek` | 擁有者 user id、credential id | 由 PRF 輸出推導 passkey KEK 的領域分隔 |
| `passkey-master-key` | 擁有者 user id、credential id、envelope version | 把 passkey 包裝的 Master Key 搬到其他使用者／憑證／版本 |

解密端一律以可信上下文重建**預期** AAD 傳給 libsodium，不把 `envelope.aad_b64`
當作信任來源。v2 身分信封的 AAD 驗證失敗會直接拋錯，不會默默退回 legacy 衍生金鑰。

## Master Key 設定與驗證

`setupMasterKey(password)`：

1. 以 Argon2id 衍生 Master Key（`deriveMasterKey`），產生 `salt_b64`、
   `opslimit`、`memlimit`。
2. 以 Master Key 作為 seed，衍生決定性的 Ed25519 金鑰對。
3. **公鑰**即上傳到伺服器的 verifier，KDF 參數一併儲存。

之後要證明持有時，伺服器發出隨機 challenge；用戶端用 seed 衍生的 Ed25519 金鑰簽署
（`signChallenge`），伺服器再以儲存的 verifier 驗簽。Master Key 本身從不離開裝置。

變更 master password 會觸發 **re-key**：用戶端以新的 Master Key 重新包裝身分私鑰
bundle、日記 entry key、每位好友的共享密鑰，以及尚未完成的 pending-handshake 金鑰，
並保留各自的 context AAD，於一次 `/me/re-key` 請求中上傳。伺服器會原子性地替換所有
包裝後的 blob。由於 passkey envelope 包裝的是**舊** Master Key，伺服器會在 re-key
時刪除所有 passkey envelope；之後需在設定頁為每把 passkey 重新啟用快速解鎖。

## Passkey PRF 解鎖

Passkey 認證本身只取代 OAuth 作為「登入」因素，不會產生金鑰。若要讓 passkey 解鎖
Master Key，用戶端使用 WebAuthn 的 **PRF extension**（`prf`，CTAP2 `hmac-secret`）。

- 註冊時 options 會宣告 `extensions: { prf: {} }`；登入與啟用解鎖的 assertion 會帶
  `prf.eval.first = SHA-256("tripper-passkey-mk-wrap-v1")`（`getPasskeyPrfSalt()`）。
- 當認證器支援 PRF 且 Master Key 已解鎖時，用戶端取得 32 bytes PRF 輸出（create
  回應若已含結果就直接使用，否則再進行一次 assertion），推導 KEK：
  `BLAKE2b-256(prfOutput || canonicalAad("passkey-kek", ownerUserId, credentialId))`。
- 以 XChaCha20-Poly1305 包裝 Master Key，產生 `version: 2` envelope，AAD 為
  `("passkey-master-key", ownerUserId, credentialId, version)`，上傳到
  `PUT /auth/passkey/credentials/{credential_id}/envelope`。
- Passkey 登入時 assertion 會回傳 PRF 輸出；`/auth/passkey/login/complete` 會回傳
  該 credential 的 envelope；用戶端推導 KEK、解開 Master Key，並用一般的
  challenge/verify 端點向 verifier 確認後才進入 `authenticated`。若 PRF 不支援、
  沒有 envelope 或解開失敗，則退回 `/auth/master-key` 輸入主密碼。

安全性質與限制：

- PRF 輸出與 KEK 永遠不離開瀏覽器，也不會送到 API；用戶端在序列化 credential 前
  會清空 `clientExtensionResults`。
- 每個 passkey credential 各存一份 envelope；新增或刪除 passkey 只影響自己那份。
  既有 passkey 可在 Master Key 解鎖時從設定頁啟用快速解鎖。
- 不支援 PRF 的 passkey 仍可登入，只是無法跳過主密碼。同步的平台 passkey 可能在
  其他裝置產生相同 PRF 輸出，但支援度依瀏覽器與認證器而異，需實測。
- 伺服器無法驗證 PRF 輸出的真實性（它是 client extension result）。這符合既有 E2EE
  模型（本來就信任前端提供的 JS）；envelope 的 AAD 仍把密文綁定到 user + credential。
- 若遺失所有 passkey 且忘記 Master Password，日記仍無法復原；請保留密碼或設定
  多把 passkey 作為復原路徑。

## 復原通行碼

可選的復原通行碼會包裝**同一把** Master Key，讓忘記主密碼時仍可取回日記；它不會
取代或衍生 Master Key。

- 設定頁會產生 140-bit 通行碼
  （`XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`，類 Crockford 字母表）並只顯示一次。
  用戶端以獨立 salt + 參數的 Argon2id 推導 KEK，再用 XChaCha20-Poly1305 包裝
  Master Key，產生 `version: 2` envelope，AAD 為
  `("recovery-master-key", ownerUserId, version)`。
- 伺服器只在 `recovery_key_envelopes` 儲存 envelope 與 KDF 參數，透過
  `PUT /me/recovery-key` 更新。因 envelope 等同密碼，通行碼採高熵產生而非自選；
  `PUT`/`DELETE` 需附上新的 master-key challenge proof，避免只有登入 session
  就能覆寫復原路徑。
- 在主密鑰畫面點「忘記主密碼？使用復原通行碼」後，會呼叫
  `GET /me/recovery-key`、推導 KEK、解開 Master Key，並以既有 verifier 驗證；
  接著在一次 `/me/re-key` 中改成新的主密碼，同時以同一組復原通行碼重新包裝新
  Master Key（`new_recovery_key`）。
- 一般更改主密碼不會帶 `new_recovery_key`，伺服器會在 re-key 時刪除舊的復原
  envelope；之後需重新設定復原通行碼。

## 密碼身分

`generateIdentityKeys()` 產生：

- **Ed25519** 簽章金鑰對（身分認證），以及
- **X25519** 協議金鑰對（DH）。

`wrapIdentityPrivateKeys(masterKey, identity, aad)` 序列化：

```json
{
  "signing_private_key_b64": "...",
  "agreement_private_key_b64": "..."
}
```

並包裝成 `CipherEnvelope`。伺服器明文儲存公鑰，加上這個包裝後的 bundle。

`resolveIdentityFromWrapped()` 同時支援目前的 bundle 格式與舊格式（身分金鑰直接由
Master Key 衍生），因此舊帳號仍可運作。舊 bundle 若帶有 `prekey_private_keys` 欄位，
會被忽略。

## 好友交握（handshake-v3）

`handshake-v3` 是**互動式**的三重 DH，不再使用 X3DH 的 prekey bundle：

```mermaid
sequenceDiagram
    participant A as 發起方 A
    participant S as 伺服器
    participant B as 回覆方 B

    A->>S: 取得 B 的身分公鑰
    A->>A: 產生 EK_A，簽署 initial transcript
    A->>S: 送出好友邀請（EK_A + 簽章）
    S-->>B: 轉交邀請與交握訊息

    B->>S: 取得 A 的身分公鑰
    B->>B: 驗證 A 的簽章（失敗即中止）
    B->>B: 產生 EK_B、推導 shared secret
    B->>B: 產生回覆密文與簽章
    B->>S: 回覆交握 + 接受邀請

    A->>S: 取得 B 的回覆
    A->>A: 驗證 B 的簽章、推導相同 secret
    Note over A,B: 線外比對 6 字安全碼
```

### DH 輸入

回覆方（B）用 `acceptResponderHandshake()`、發起方（A）用
`completeInitiatorHandshake()`，兩邊各自用自己的私鑰算出同一組三重 DH：

```
DH1 = DH(IK_A, EK_B)   A 的身分金鑰 × B 的臨時金鑰
DH2 = DH(EK_A, IK_B)   A 的臨時金鑰 × B 的身分金鑰
DH3 = DH(EK_A, EK_B)   雙方的臨時金鑰
```

- `IK_A` / `IK_B`：長期的 X25519 身分協議金鑰。
- `EK_A` / `EK_B`：每次交握臨時產生的 X25519 金鑰。

`DH1` 讓 B 能認證 A（只有 A 持有 `IK_A` 私鑰），`DH2` 讓 A 能認證 B，`DH3` 把雙方的
臨時金鑰綁在一起。兩把臨時金鑰都可以在用完後丟棄，提供交握層級的前向保密。

### KDF 與 transcript 綁定

```
context = "tripper-dh-v3" || lengthPrefixed(IK_A_signing_pk)
          || lengthPrefixed(IK_B_signing_pk)
material = "tripper-dh-v3-kdf" || context || DH1 || DH2 || DH3
sharedSecret = BLAKE2b-256(material)
```

所有可變長度欄位都做長度前綴編碼，避免拼接歧義。

- **發起方**簽署 `initial transcript`：`context || "initiator" || EK_A`。
- **回覆方**簽署 `responder transcript`：
  `context || "responder" || EK_A || EK_B || canonical(payload_cipher)`。

回覆方在做任何 DH 之前先驗發起方簽章；發起方在推導 secret 之前先驗回覆方簽章。
簽章錯誤會拋出 `Invalid handshake signature`。回覆訊息中的 `payload_cipher` 是以
shared secret 加密的 greeting，發起方解密成功才代表雙方推導出同一把密鑰。

伺服器不驗證密碼學簽章，只負責轉交訊息與儲存密文；它會檢查邀請的收件者存在、
沒有重複邀請等格式條件。

### 沒有降級路徑

`handshake-v3` 沒有「沒有 prekey 就退回較弱握手」這種分支。舊的 `handshake-v1` /
`handshake-v2` 已移除；既有好友的 shared secret 仍保存在本機與 `/friend-secrets`，
不受影響。

推導出的共享密鑰會存在本機，**並且**以 Master Key 包裝後上傳到 `/friend-secrets`，
因此 IndexedDB 被清除或換裝置後仍可復原。

### Pending 交握恢復

發起方會先建立好友邀請，接著以 Master Key 包裝臨時私鑰 `EK_A`（AAD 綁定 request id
與收件者），再透過 `PUT /friends/requests/{id}/ephemeral-key` 上傳同一份包裝信封，並
寫入本機。伺服器在 `pending_handshake_keys` 保留 30 天，新裝置可透過
`GET /friends/requests/outgoing` 找到未完成的邀請、取得包裝金鑰、用 Master Key 解開
後完成交握。舊版留下的本機 pending 列會在下次載入時以相同的 request 綁定 AAD 重新
包裝並上傳，成功後才移除本機明文。完成交握、對方拒絕、移除朋友或 TTL 到期時會
刪除；伺服器從未取得明文 `EK_A`。

推導出的 shared secret 也遵循同一原則：`storeSharedSecret()` 會先上傳 Master Key
包裝版，成功後才寫入本機 cache。若上傳失敗，不會建立本機副本，也不會把交握標記為
完成，避免 shared secret 只存在單一瀏覽器。

## 安全碼

`computeVerificationWords(mySigningPk, theirSigningPk, sharedSecret)`：

```
input = sorted(Ed25519_pk_A, Ed25519_pk_B) || sharedSecret
hash  = BLAKE2b-256(input)
words = [ WORD_LIST[hash[0..5]] ]        // 6 words from a 256-word list
```

雙方在線外（口頭朗讀 / 比對）推導出相同的六個詞。若伺服器在交握期間替換身分金鑰，
推導出的詞會不同——這就是對抗惡意伺服器換鑰的防線。

檢視既有好友安全碼時，必須要有已儲存的 shared secret。**沒有**只靠公鑰的備援
算法，因為那會與交握當下顯示的詞不一致。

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
| 發送邀請（`handleAddFriend`） | 第一次看到就釘選；相同就繼續；**不同就中止**（此時還沒有 shared secret，無法顯示新安全碼） |
| 接受邀請（`handleAccept`） | 對發送者做同樣檢查；不同時仍顯示新安全碼，但 pin 只在使用者確認後才覆寫 |
| 完成待處理邀請（`completePendingHandshakes`） | 發起方在收到回覆後才推導 secret；若身分已變更，顯示新安全碼供確認 |
| 檢視安全碼（`handleShowSecurityCode`） | 金鑰不同就阻擋，並說明舊安全碼已失效；需重新加好友或線外驗證新金鑰 |

第一次釘選時 `verifiedAt` 是空的；使用者確認 6 字安全碼後才會設為現在時間。金鑰
不同時 pin 不會被自動覆寫；只有使用者明確確認後才會呼叫 `trustChangedIdentity`
更新 pin。檢視既有好友安全碼時，按「完成」也會把 pin 標記為已驗證。

本機 TOFU 的限制：

- **不保護第一次接觸**。惡意伺服器可以在任何 pin 存在之前給假身分；第一次仍要靠
  6 字安全碼。
- **釘選是 per-device**。換裝置或清除網站資料後會重新 TOFU。
- **不偵測 equivocation**。伺服器對不同裝置展示不同金鑰歷史時，需要 key
  transparency log 才能發現。

## 日記加密

- `generateEntryKey()` — 32 個隨機位元組。
- `wrapEntryKey(masterKey, entryKey, aad)` / `unwrapEntryKey(...)` — 以 Master Key
  包裝的 XChaCha20-Poly1305 信封，AAD 綁定 owner 與依序的物件 id。
- payload（文字與圖片）以 entry key 加密，AAD 綁定 `(owner, object_id, kind)`。
  包裝後的 **payload manifest** 將物件 id 綁定到 entry key；日記列同時以明文儲存
  文字/圖片物件 id，讓伺服器能授權並 presign 下載。物件*內容*仍是密文。
- 每個信封都帶 `alg`、`nonce_b64`、`aad_b64` 與 `version`；新信封使用 `version: 2`
  （AAD 綁定），舊 `version: 1` 信封以無 AAD 解密。解密會拒絕不支援的演算法與驗證
  失敗。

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

`encryptEntryKeyForFriend(fromUserId, toUserId, entryId, entryKey, masterKey?)` 會載入
好友的共享密鑰，並以綁定 sender、recipient、entry id 的 `share-entry-key` AAD 包裝
entry key；結果張貼到 `/shares` 並存為 `Share`。收件者透過 `/entries/share-key/{id}`
取得，並用相同的共享密鑰與預期 AAD 解開，接著可透過 `/objects/presign-download` 下載
並解密物件。

限制：若 `friends` 可見性的日記**沒有** `Share` 紀錄，伺服器只有擁有者以 Master Key
包裝的副本，無法為朋友重新包裝。接收者會得到 404。

## 資料救援、匯出與刪除

- **沒有復原路徑時 Master Password 無法復原。** Master Key 由密碼衍生且從未存到
  伺服器；若忘記密碼且未設定復原通行碼、也沒有支援 PRF 的 passkey，加密日記將
  無法取回。
- **匯出為明文。** `exportArchive.ts` 產生的 ZIP 是在裝置上解密後的內容，已離開
  E2EE 邊界；請視為敏感資料，不要上傳到共享儲存。
- **刪除。** 刪除日記會移除伺服器上的中介資料與物件，但本機匯出、瀏覽器下載或
  營運備份中的副本不會自動消失。
- **換裝置。** 輸入 Master Password 後，包裝後的身分 bundle 與朋友共享密鑰可從
  伺服器還原，不依賴原本的 IndexedDB。若 passkey 支援 PRF 且已有包裝的 Master Key
  envelope，也可用 passkey 登入直接解鎖 Master Key，不必輸入主密碼。

## 已知限制

- **沒有 Double Ratchet。** 交握推導出的 per-friend 共享密鑰會長期重複使用，用來
  包裝每一次分享的 entry key。若該密鑰（或 Master Key）外洩，與該好友的過去與未來
  分享都會曝險。三重 DH 只保護初始協議，不保護後續分享串流的前向保密。
- **發起方不能提前顯示安全碼。** 互動式交握需要等回覆方提供 `EK_B` 才能推導 secret，
  所以發起方是在「對方接受後」才看到六字碼；這是移除 prekey 的取捨。
- **第一次接觸仍需安全碼。** 本機 TOFU 可以抓到第一次之後的金鑰變更，但惡意伺服器
  仍可在任何 pin 存在前給假身分。目前沒有 key transparency log，因此第一次接觸與
  跨裝置的 equivocation 無法自動偵測。
- **上傳包裝後的 `EK_A` 會擴大曝險窗口。** 把包裝金鑰留在伺服器可換取跨裝置恢復；
  但若 Master Key 與伺服器資料同時外洩，攻擊者可以推導 **pending** 交握的 shared
  secret。已完成的好友本來就在 `/friend-secrets` 有包裝 shared secret，曝險不變。
  資料列會在完成、拒絕、移除朋友與 TTL 到期時刪除。
- **沒有 post-compromise security。** 裝置解鎖時被入侵，攻擊者可讀取 Master Key 與
  後續明文；沒有 ratchet 可恢復。
- **既有交握不再相容。** `handshake-v1` / `handshake-v2` 已移除；升級前建立的
  pending 邀請需要重新送出。
- **Passkey PRF 解鎖是選用且取決於認證器。** 只有實作 WebAuthn PRF extension 的
  認證器能推導解鎖金鑰。變更 Master Password（re-key）會更換 Master Key 並清除
  passkey envelope，之後需為每把 passkey 重新啟用快速解鎖。

## 威脅模型

| 攻擊者能力 | 緩解方式 |
| ---------- | -------- |
| 讀取資料庫 | 所有密鑰皆為密文；Master Key 從未儲存 |
| 讀取 S3 | 物件以 entry key 加密 |
| 在交握期間替換身分金鑰 | 簽章驗證失敗；安全碼比對也會失敗 |
| 更換先前已釘選的身分金鑰 | 本機 TOFU pin 會阻擋，直到使用者確認新的安全碼 |
| 重放/竄改交握 | 完整 transcript 簽章（身分 + 雙方臨時金鑰 + payload）+ AEAD 認證 |
| 清除本機儲存 / 換裝置 | 包裝後的身分 bundle 與朋友密鑰可從伺服器還原 |
| 竊取已登入的瀏覽器 | 僅限於記憶體中的 Master Key 生命週期；此情境未防禦——請依賴裝置安全與登出 |
| 同時竊取 passkey envelope 與伺服器資料 | envelope 以 PRF 推導的 KEK 做 AEAD 加密；沒有認證器產生的 PRF 輸出無法解開 Master Key |
| 對應用注入腳本（XSS） | 正式環境 CSP 移除 `unsafe-eval`，但解鎖期間 Master Key 仍可被讀取；需注意依賴與輸出安全 |
| 入侵前端部署 | 可提供惡意 JS；E2EE 無法防禦惡意 client。請固定 image、審查變更並使用 release 完整性控制 |

伺服器仍可觀察中介資料（誰與誰通訊、日記大小與日期）、丟棄訊息與阻斷服務，但無法
讀取日記內容或 entry key。

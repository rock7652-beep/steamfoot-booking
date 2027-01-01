# 部署與環境變數

本文件定義 Vercel 三環境（Production / Preview / Development）的 env var 設定規則，避免登入 / 登出 / Email 連結在不同環境混亂。

相關：
- `src/lib/runtime-env.ts` — 環境判斷集中邏輯
- `src/lib/base-url.ts` — 對外 URL 生成
- `docs/preview-smoke-test.md` — Preview 驗收步驟

---

## Environment Matrix

| Key | Production | Preview | Development |
|---|---|---|---|
| `NEXTAUTH_URL` | ✅ 必填（正式網域，如 `https://www.steamfoot.com`） | ❌ **不可設**（讓 `VERCEL_URL` 生效） | `http://localhost:3000` |
| `NEXTAUTH_SECRET` | 一組隨機 32+ 字元（固定值） | **與 Production 相同** | 任意（建議與 Prod 不同） |
| `DATABASE_URL` | Production DB（Supabase pooler） | Demo / Preview DB（**不可指向 Production**） | Local Docker 或 Demo DB |
| `DIRECT_URL` | Production direct | Demo DB direct | 同上 |
| `GOOGLE_CLIENT_ID` | 正式 OAuth app | 同 Prod（Preview 不驗 OAuth） | 開發用 |
| `GOOGLE_CLIENT_SECRET` | 對應 | 對應 | 對應 |
| `LINE_LOGIN_CHANNEL_ID` | 正式 | 同 Prod（Preview 不驗 OAuth） | 開發用 |
| `LINE_LOGIN_CHANNEL_SECRET` | 對應 | 對應 | 對應 |
| `RESEND_API_KEY` | 正式 | 可設或留空（留空 = console.log） | 留空 |
| `RESEND_FROM` | `noreply@steamfoot.tw` | Preview 寄件人 或留空 | 留空 |
| `CRON_SECRET` | 隨機字串 | 隨機字串（可不同） | 任意 |
| `HEALTH_API_URL` | 正式 | 正式或測試 | 開發用 |
| `HEALTH_API_KEY` | 對應 | 對應 | 對應 |
| `PRODUCTION_MIGRATION_TARGET` | 預設不設定；僅單次、明確核准的 migration target | ❌ 不可設 | ❌ 不可設 |

---

## Critical Rules

- Preview **MUST NOT** set `NEXTAUTH_URL`
- Preview **MUST NOT** point to production database
- Production **MUST** set `NEXTAUTH_URL`（fixed value，例：`https://www.steamfoot.com`）
- All environments **MUST** share a compatible `NEXTAUTH_SECRET`（否則 JWT 跨環境不相容 → cookie 失效）
- 程式碼層 **絕不硬編碼** `https://www.steamfoot.com` 作為 fallback
- Production build **預設不連線資料庫**。未設定 `PRODUCTION_MIGRATION_TARGET` 時，migration guard 會直接跳過，不會讀取 schema、migration ledger 或執行 Prisma migration 指令。

### Production migration guard

一般沒有 schema 變更的 PR 不需要、也不得設定 `PRODUCTION_MIGRATION_TARGET`；因此合併後的 Production build 不會連線 Production DB。

只有已由程式碼固定 allowlist 的**單一精確 migration ID 或固定 release target**才能作為 target。target 不接受多筆值、glob 或任意 migration 名稱；任何不符、連線驗證、status 或 deploy 失敗都會 fail closed。設定 target 前須由維運人員獨立審核並在 migration 成功後移除，避免後續一般部署再次連線資料庫。

每個 target 必須各自固定 migration SQL checksum、唯一允許的 pending migration，以及套用前後的 schema fingerprint。`20260802090000_add_digital_butler_human_support_summary` 只允許在 7 個摘要欄位與店別索引完全不存在、且沒有其他 pending migration 時執行；完成後必須核對欄位型別、nullable、索引欄位及 migration ledger。部分 schema、額外 pending migration 或 checksum 不符均會中止部署。

`spa_member_staff_release_20260914` 是唯一例外的固定 release target：它只接受依時間排序的 `20260826143000_add_recurring_confirmation_notification` 與 `20260913090000_add_staff_member_link`，或前者已精確套用後只剩後者。兩份 SQL checksum、前置空白結構、完成後欄位／索引／外鍵／RLS／browser-role grants、migration ledger 與最終無 pending 狀態都必須相符；執行期間另取得 transaction-level advisory lock。任何其他 pending migration、部分結構或非正式 Supabase project ref 都會中止。

提醒診斷的 migration 由 **Apply only reminder diagnostic migration** 工作手動逐筆執行。專用工作只接受正式 Supabase 專案的加密 5432 直連或工作階段連線池，台北時間 18:00–18:59 中止。

執行前，由維運人員確認 GitHub 的 `steamfoot-reminder-migration` Environment 有至少一位 Required reviewer 和唯一允許的 `main` 分支規則，再把直連憑證存為該 Environment 的 `REMINDER_MIGRATION_DIRECT_URL` Secret。從 `main` 手動啟動工作，輸入已複核的完整 `source_sha` 和該筆 migration 的確認值，再依 Environment 流程確認執行。確認成功後移除該次使用的 Secret。

| 確認值 | 單一目標 | 成功日誌 |
| --- | --- | --- |
| `APPLY_1730_ONLY` | `20261209090000_add_reminder_diagnostic_read_policy` | `reminder_diagnostic_final_schema_and_ledger_verified` 或 `reminder_diagnostic_already_applied_verified` |
| `APPLY_1737_ONLY` | `20261209100000_add_reminder_retry_diagnostic_links` | `reminder_diagnostic_retry_links_final_schema_and_ledger_verified` 或 `reminder_diagnostic_retry_links_already_applied_verified` |

工作將選定目標的固定 checksum SQL 放入獨立 Prisma 目錄。它保留其他待套用 migration，並核對前後無關帳本內容相同、原表 RLS 仍啟用、診斷檢視及專用角色符合審查範圍。`APPLY_1737_ONLY` 還會核對 #1730 的帳本和權限，以及新檢視的定義、擁有者與唯讀授權。未結的 migration 失敗紀錄會阻擋套用。登入帳號依另外授權配置。

---

## Auth Behavior

- NextAuth 設定為 `trustHost: true`（見 `src/lib/auth.ts`）
- Base URL 取得順序（見 `src/lib/base-url.ts`）：
  1. `NEXTAUTH_URL`（若有）
  2. `VERCEL_URL`（Vercel 自動注入）
  3. `http://localhost:3000`（本機保底）
- Cross-origin redirect 被阻擋（PR1 加入 `redirect` callback 守門）
- Login / logout 均使用相對路徑；redirect 以當前 request host 為基準
- `src/lib/base-url.ts` 在 Preview 環境偵測到 `NEXTAUTH_URL` 時會 `console.warn` 提示

---

## OAuth Support Policy

**Preview environments do NOT support OAuth login.**

- **Credential login**（`/hq/login` email + 密碼、顧客手機 + 密碼）— Preview / Production 皆可驗
- **OAuth login**（LINE、Google）— **僅 Production 驗收**，Preview 不測
- 理由：Preview URL 每次部署可能變動，Google / LINE callback allowlist 無法逐一跟隨；目前無固定 preview URL 機制
- 若未來需要 Preview OAuth，另開任務評估「固定 branch-based preview URL」方案

---

## Email 連結 base URL

所有 email 連結（開通、密碼重設、提醒）都透過 `deriveBaseUrl()` 取得：

- Production → `NEXTAUTH_URL`（正式網域）
- Preview → `VERCEL_URL`（當前 preview deploy）
- Development → `http://localhost:3000`

**絕不硬編碼 production domain** — 否則 Preview 送出的 email 會指回 Prod，造成環境污染。

---

## Common Issues

### 1. Login redirects to production (from Preview)

**Cause:** `NEXTAUTH_URL` incorrectly set in Preview env → NextAuth 以它做 callback base

**Symptoms:**
- Preview 登入成功後頁面跳到 `www.steamfoot.com`
- Preview cookie 不見、refresh 變未登入
- Logout 後到正式站

**Fix:** 到 Vercel 面板 → Project Settings → Environment Variables → Preview → 刪除 `NEXTAUTH_URL`。然後 redeploy。

### 2. "Cookie not accepted" / JWT invalid after env change

**Cause:** `NEXTAUTH_SECRET` 三環境不一致，或被重新生成

**Fix:** 確認 `NEXTAUTH_SECRET` 在 Production 和 Preview 設成同一組。改後所有使用者 session 會失效，需重新登入。

### 3. Preview 資料污染到 Production

**Cause:** Preview `DATABASE_URL` 意外指到正式 DB

**Fix:** 確認 Preview `DATABASE_URL` / `DIRECT_URL` 為 demo DB。本機 `.env` 同理。

### 4. Email links 指回錯誤網域

**Cause:** 程式碼有硬編碼 fallback，或 Preview 設了 `NEXTAUTH_URL`

**Fix:**
- 檢查 `deriveBaseUrl()` 所有使用者是否都走 helper（PR1 已完成）
- 檢查 Preview 是否誤設 `NEXTAUTH_URL`

### 5. OAuth 在 Preview 失敗

**這是預期行為** — 見上方「OAuth Support Policy」。僅驗 credential login。

---

## 本機開發 `.env`

本機 `.env` 不進 git。需設：

```bash
# 本機 DB（Docker 或 demo DB）
DATABASE_URL="..."
DIRECT_URL="..."

# NextAuth
NEXTAUTH_SECRET="任何 32+ 字元字串"
NEXTAUTH_URL="http://localhost:3000"

# OAuth（可選，本機通常不跑 OAuth）
GOOGLE_CLIENT_ID="..."
GOOGLE_CLIENT_SECRET="..."
```

**禁止在本機 `.env` 填正式 Supabase URL** — 本機改任何東西都會進 prod。若不小心設了，立刻改成無效值或切到 demo DB。

---

## 資料庫連線方式（`DATABASE_DRIVER_ADAPTER`，預設關閉）

- 未設定或不是 `1`：沿用 Prisma 內建引擎與 `pgbouncer=true`，每次查詢約 5 趟往返。
- 設為 `1`：改用 node-postgres（`src/lib/database-driver-adapter.ts`），每次查詢 1 趟往返。變更後須重新部署才生效；移除變數並重新部署即還原。
- **禁止**單獨移除 `pgbouncer=true`：交易模式連線池會出現 `prepared statement does not exist`。
- 只支援 Supabase（驗證憑證）與本機；其他 URL 會記錄警告並沿用內建引擎，不會中斷服務。
- 資料庫時區必須是 UTC，否則拒絕連線，避免時間偏移。
- 已知差異：`$transaction` 的 `maxWait` 不生效，連線忙碌時最多等到 `pool_timeout`（10 秒）；查詢紀錄不會出現 `BEGIN`。
- 正式環境啟用前，先在隔離 Preview 驗證加密連線、主要頁面與寫入流程，並取得使用者授權。

---

## 部署流程

```
branch
  → PR
  → Vercel Preview 自動部署
  → 驗收（credential login only；見 preview-smoke-test.md）
  → merge main
  → Production 自動部署
  → 正式驗收（含 OAuth）
```

規範：

- 未驗收的 PR 不可宣稱「網站已更新」
- Preview 驗收必須附 Preview URL
- Production 驗收看正式網域
- Preview 與 Production 截圖不可混用

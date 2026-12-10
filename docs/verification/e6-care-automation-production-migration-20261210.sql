-- E6 自主顧客關懷：正式資料庫 Migration（12/10 使用者授權；唯一核准：20261210090000_care_automation）
-- 來源：main 9bb4798e4 的 prisma/migrations/20261210090000_care_automation/migration.sql
-- checksum（sha256）：aaa25ba84893d32e3dba2803e355cafa4851a32258bb1181ac4e4a68e85d49ab
-- 前置核對（12/10 唯讀，已通過）：無未完成 migration；新表、新欄位、紀錄皆不存在；Customer(id,storeId) 唯一鍵存在；archive_mode=on；
--   TrialCarePreference 9 筆（原欄位雜湊 332513e83aea2d9d9d4c255dfa03c000）、Customer 921、Store 10、_prisma_migrations 178 筆。
-- 執行方式：沿用既有做法，DDL 與 _prisma_migrations 登記同一交易；任一步失敗整筆回復。需可寫入的正式連線。
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL) THEN RAISE EXCEPTION 'Unresolved migration failure'; END IF;
  IF EXISTS (SELECT 1 FROM public._prisma_migrations WHERE migration_name = '20261210090000_care_automation') THEN RAISE EXCEPTION 'E6 migration already recorded'; END IF;
  IF to_regclass('public."CareAutomationSetting"') IS NOT NULL OR to_regclass('public."CareAutomationLog"') IS NOT NULL THEN RAISE EXCEPTION 'E6 tables already exist'; END IF;
END $$;
-- E6 自主顧客關懷（第一階段）：共用設定與紀錄，加上顧客同意與分類停收欄位。
-- 僅新增欄位與資料表，不改寫既有資料；同意欄位預設 null（未同意，不發送）。

ALTER TABLE "TrialCarePreference" ADD COLUMN "careConsentAt" TIMESTAMP(3),
ADD COLUMN "careStoppedKinds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "careKindEventAt" JSONB NOT NULL DEFAULT '{}';

CREATE TABLE "CareAutomationSetting" (
  "storeId" TEXT NOT NULL,
  "module" TEXT NOT NULL DEFAULT 'STEAMFOOT',
  "kind" TEXT NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'OFF',
  "body" TEXT,
  "updatedById" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CareAutomationSetting_pkey" PRIMARY KEY ("storeId","kind")
);

CREATE TABLE "CareAutomationLog" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "module" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "episodeKey" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "reason" TEXT,
  "body" TEXT,
  "actorUserId" TEXT,
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CareAutomationLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "CareAutomationLog_storeId_customerId_createdAt_idx" ON "CareAutomationLog"("storeId", "customerId", "createdAt");
CREATE INDEX "CareAutomationLog_storeId_createdAt_idx" ON "CareAutomationLog"("storeId", "createdAt");
CREATE UNIQUE INDEX "CareAutomationLog_storeId_kind_customerId_episodeKey_key" ON "CareAutomationLog"("storeId", "kind", "customerId", "episodeKey");

ALTER TABLE "CareAutomationSetting" ADD CONSTRAINT "CareAutomationSetting_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CareAutomationLog" ADD CONSTRAINT "CareAutomationLog_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CareAutomationLog" ADD CONSTRAINT "CareAutomationLog_customerId_storeId_fkey" FOREIGN KEY ("customerId", "storeId") REFERENCES "Customer"("id", "storeId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CareAutomationSetting" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "CareAutomationSetting" FROM PUBLIC;
ALTER TABLE "CareAutomationLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "CareAutomationLog" FROM PUBLIC;
INSERT INTO public._prisma_migrations (id, checksum, finished_at, migration_name, logs, started_at, applied_steps_count)
VALUES (gen_random_uuid()::text, 'aaa25ba84893d32e3dba2803e355cafa4851a32258bb1181ac4e4a68e85d49ab', clock_timestamp(), '20261210090000_care_automation', NULL, clock_timestamp(), 1);
COMMIT;

-- 執行後唯讀驗收（預期：2 表、3 欄、3 索引＋2 主鍵、3 外鍵、RLS 皆啟用、無 policy、紀錄 1 筆完成、共 179 筆；
--   既有資料雜湊不變；同意 0、停收 0、設定 0 筆、紀錄 0 筆）：
-- SELECT (SELECT count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('CareAutomationSetting','CareAutomationLog')) tables,
--   (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='TrialCarePreference' AND column_name IN ('careConsentAt','careStoppedKinds','careKindEventAt')) cols,
--   (SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename IN ('CareAutomationSetting','CareAutomationLog')) indexes,
--   (SELECT count(*) FROM pg_constraint WHERE contype='f' AND conrelid IN ('public."CareAutomationSetting"'::regclass,'public."CareAutomationLog"'::regclass)) fks,
--   (SELECT bool_and(relrowsecurity) FROM pg_class WHERE oid IN ('public."CareAutomationSetting"'::regclass,'public."CareAutomationLog"'::regclass)) rls,
--   (SELECT count(*) FROM pg_policies WHERE tablename IN ('CareAutomationSetting','CareAutomationLog')) policies,
--   (SELECT count(*) FROM _prisma_migrations WHERE migration_name='20261210090000_care_automation' AND finished_at IS NOT NULL AND checksum='aaa25ba84893d32e3dba2803e355cafa4851a32258bb1181ac4e4a68e85d49ab') ledger_row,
--   (SELECT count(*) FROM _prisma_migrations) ledger_total,
--   (SELECT md5(string_agg(concat_ws('~',id,"storeId","customerId",token,"stoppedAt","lastEventAt","createdAt"), '|' ORDER BY id)) FROM "TrialCarePreference") tcp_hash,
--   (SELECT count(*) FILTER (WHERE "careConsentAt" IS NOT NULL) FROM "TrialCarePreference") consented,
--   (SELECT count(*) FILTER (WHERE cardinality("careStoppedKinds")>0) FROM "TrialCarePreference") stopped,
--   (SELECT count(*) FROM "CareAutomationSetting") settings, (SELECT count(*) FROM "CareAutomationLog") logs;

-- 回退（僅在新程式未部署或已先回退程式時；同一交易）：
-- BEGIN;
-- DROP TABLE "CareAutomationLog"; DROP TABLE "CareAutomationSetting";
-- ALTER TABLE "TrialCarePreference" DROP COLUMN "careKindEventAt", DROP COLUMN "careStoppedKinds", DROP COLUMN "careConsentAt";
-- DELETE FROM public._prisma_migrations WHERE migration_name='20261210090000_care_automation';
-- COMMIT;

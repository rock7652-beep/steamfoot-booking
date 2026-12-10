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

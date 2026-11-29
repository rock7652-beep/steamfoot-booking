BEGIN;
-- Additive only. Usage of store AI trial chats; no conversation text is stored.
CREATE TABLE "StoreAiTrialLog" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "actorUserId" TEXT NOT NULL,
  "outcome" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  "model" VARCHAR(40),
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN 0 AND 2),
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "latencyMs" INTEGER,
  "diagnostics" JSONB CHECK ("diagnostics" IS NULL OR (jsonb_typeof("diagnostics") = 'object' AND pg_column_size("diagnostics") <= 4096)),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "StoreAiTrialLog_storeId_createdAt_idx" ON "StoreAiTrialLog"("storeId", "createdAt");
ALTER TABLE "StoreAiTrialLog" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "StoreAiTrialLog" FROM PUBLIC, anon, authenticated, service_role;
COMMIT;

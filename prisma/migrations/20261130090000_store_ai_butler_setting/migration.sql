BEGIN;
-- Additive only. No rows: a store without a row uses the defaults (AI off).
CREATE TABLE "StoreAiButlerSetting" (
  "storeId" TEXT NOT NULL PRIMARY KEY REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "assistantName" VARCHAR(20),
  "styleNote" VARCHAR(500),
  "serviceHours" JSONB NOT NULL CHECK (jsonb_typeof("serviceHours") = 'object'),
  "capabilities" JSONB NOT NULL CHECK (jsonb_typeof("capabilities") = 'object'),
  "knowledge" JSONB NOT NULL CHECK (jsonb_typeof("knowledge") = 'object' AND pg_column_size("knowledge") <= 16384),
  "updatedByUserId" TEXT,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "StoreAiButlerSetting" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "StoreAiButlerSetting" FROM PUBLIC, anon, authenticated, service_role;
COMMIT;

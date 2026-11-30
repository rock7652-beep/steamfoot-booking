BEGIN;
-- Additive only. Store AI on the official LINE: per-event dedupe on the usage log
-- and a short-lived conversation state keyed by an HMAC (no LINE userId stored).
ALTER TABLE "StoreAiTrialLog"
  ADD COLUMN "channel" VARCHAR(8) NOT NULL DEFAULT 'TRIAL' CHECK ("channel" IN ('TRIAL', 'LINE')),
  ADD COLUMN "webhookEventId" TEXT;
CREATE UNIQUE INDEX "StoreAiTrialLog_webhookEventId_key" ON "StoreAiTrialLog"("webhookEventId");
CREATE TABLE "StoreAiConversation" (
  "scopeKey" VARCHAR(64) NOT NULL PRIMARY KEY CHECK ("scopeKey" ~ '^[a-f0-9]{64}$'),
  "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "revision" INTEGER NOT NULL DEFAULT 0 CHECK ("revision" >= 0),
  "state" JSONB NOT NULL CHECK (jsonb_typeof("state") = 'object' AND pg_column_size("state") <= 16384),
  "expiresAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "StoreAiConversation_expiresAt_idx" ON "StoreAiConversation"("expiresAt");
CREATE INDEX "StoreAiConversation_storeId_idx" ON "StoreAiConversation"("storeId");
ALTER TABLE "StoreAiConversation" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "StoreAiConversation" FROM PUBLIC, anon, authenticated, service_role;
COMMIT;

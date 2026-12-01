BEGIN;
-- Additive only. Customer needs the store AI relays to the store (event sign-up, promotion
-- question, special request, refund or complaint, other). The reminder-center item lives in the
-- existing DigitalManagerNotice (eventType CUSTOMER_REQUEST); this row holds what the store needs
-- to act. Requesters are a store-scoped HMAC of the LINE user, never the raw LINE userId.
-- Lifecycle is the request's own status (PENDING 待處理 / IN_PROGRESS 處理中 / DONE 已完成); the reminder
-- item's read state only says someone saw the notice and never completes the request.
CREATE TABLE "StoreCustomerRequest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "requesterKey" VARCHAR(64) NOT NULL CHECK ("requesterKey" ~ '^[a-f0-9]{64}$'),
  "customerId" TEXT REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "displayName" VARCHAR(60),
  "category" VARCHAR(24) NOT NULL CHECK ("category" IN ('EVENT_SIGNUP','PROMOTION','SPECIAL_REQUEST','REFUND_OR_COMPLAINT','OTHER')),
  "summary" VARCHAR(200) NOT NULL CHECK (length(btrim("summary")) > 0),
  "preferredDate" VARCHAR(10) CHECK ("preferredDate" IS NULL OR "preferredDate" ~ '^\d{4}-\d{2}-\d{2}$'),
  "people" INTEGER CHECK ("people" IS NULL OR "people" BETWEEN 1 AND 50),
  "needKey" VARCHAR(64) NOT NULL CHECK ("needKey" ~ '^[a-f0-9]{64}$'),
  "revision" INTEGER NOT NULL DEFAULT 0 CHECK ("revision" >= 0),
  "status" VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','IN_PROGRESS','DONE')),
  "statusChangedAt" TIMESTAMPTZ(3),
  "statusById" TEXT,
  "statusByName" VARCHAR(60),
  "history" JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof("history") = 'array' AND pg_column_size("history") <= 16384),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "StoreCustomerRequest_storeId_requesterKey_createdAt_idx" ON "StoreCustomerRequest"("storeId", "requesterKey", "createdAt");
CREATE INDEX "StoreCustomerRequest_storeId_createdAt_idx" ON "StoreCustomerRequest"("storeId", "createdAt");
CREATE INDEX "StoreCustomerRequest_storeId_status_idx" ON "StoreCustomerRequest"("storeId", "status");
ALTER TABLE "StoreCustomerRequest" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "StoreCustomerRequest" FROM PUBLIC, anon, authenticated, service_role;
COMMIT;

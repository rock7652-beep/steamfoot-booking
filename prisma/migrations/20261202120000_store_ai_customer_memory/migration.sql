BEGIN;
-- Additive only. AI Native Framework D: stable preferences a LINE-linked member agreed the
-- store AI may remember. One row per store, member and key; removed with the member or store.
CREATE TABLE "StoreAiCustomerMemory" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "customerId" TEXT NOT NULL,
  "key" VARCHAR(32) NOT NULL CHECK ("key" IN ('preferred_time', 'party_size', 'preferred_name', 'communication')),
  "status" VARCHAR(8) NOT NULL DEFAULT 'ACTIVE' CHECK ("status" IN ('ACTIVE', 'DECLINED')),
  "value" VARCHAR(100),
  "sourceTurnAt" TIMESTAMPTZ(3) NOT NULL,
  "lastUsedAt" TIMESTAMPTZ(3) NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0 CHECK ("revision" >= 0),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "StoreAiCustomerMemory_value_check" CHECK (("status" = 'ACTIVE') = ("value" IS NOT NULL)),
  CONSTRAINT "StoreAiCustomerMemory_customerId_storeId_fkey" FOREIGN KEY ("customerId", "storeId")
    REFERENCES "Customer"("id", "storeId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "StoreAiCustomerMemory_storeId_customerId_key_key" ON "StoreAiCustomerMemory"("storeId", "customerId", "key");
CREATE INDEX "StoreAiCustomerMemory_expiresAt_idx" ON "StoreAiCustomerMemory"("expiresAt");
ALTER TABLE "StoreAiCustomerMemory" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "StoreAiCustomerMemory" FROM PUBLIC, anon, authenticated, service_role;
COMMIT;

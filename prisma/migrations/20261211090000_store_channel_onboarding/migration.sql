CREATE TABLE "StoreChannelConnection" (
  "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE,
  "provider" TEXT NOT NULL CHECK ("provider" IN ('MESSENGER', 'INSTAGRAM')),
  "accountId" TEXT NOT NULL,
  "accountName" TEXT NOT NULL,
  "credential" JSONB NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "verifiedAt" TIMESTAMPTZ(3),
  "testHash" TEXT,
  "testExpiresAt" TIMESTAMPTZ(3),
  "revision" TEXT NOT NULL,
  PRIMARY KEY ("storeId", "provider"),
  UNIQUE ("provider", "accountId")
);
CREATE TABLE "StoreChannelAuthorization" (
  "id" TEXT PRIMARY KEY,
  "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE,
  "userId" TEXT NOT NULL,
  "expiresAt" TIMESTAMPTZ(3) NOT NULL,
  "payload" JSONB
);
ALTER TABLE "StoreChannelConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "StoreChannelAuthorization" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "StoreChannelConnection" FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE "StoreChannelAuthorization" FROM PUBLIC, anon, authenticated;
CREATE INDEX "StoreChannelAuthorization_expiresAt_idx" ON "StoreChannelAuthorization"("expiresAt");

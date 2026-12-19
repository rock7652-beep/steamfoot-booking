-- Remember every self-service Page so replacing a store connection cannot revive legacy tokens.
CREATE TABLE "MessengerManagedPage" ("accountId" TEXT PRIMARY KEY);
INSERT INTO "MessengerManagedPage" ("accountId") SELECT "accountId" FROM "StoreChannelConnection" WHERE "provider"='MESSENGER' ON CONFLICT DO NOTHING;
ALTER TABLE "MessengerManagedPage" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "MessengerManagedPage" FROM PUBLIC, anon, authenticated;

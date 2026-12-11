-- Pseudonymous revocation barrier; never store Facebook user IDs or access tokens here.
CREATE TABLE "MetaAuthorizationRevocation" (
  "subjectKey" TEXT PRIMARY KEY,
  "revokedBefore" BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE "MetaDataDeletionReceipt" (
  "id" TEXT PRIMARY KEY,
  "completedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW()
);
ALTER TABLE "MetaAuthorizationRevocation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MetaDataDeletionReceipt" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "MetaAuthorizationRevocation", "MetaDataDeletionReceipt" FROM PUBLIC, anon, authenticated;
CREATE INDEX "StoreChannelConnection_meta_subject_idx" ON "StoreChannelConnection" (("credential"->>'subjectKey')) WHERE "provider"='MESSENGER';
CREATE INDEX "StoreChannelAuthorization_meta_subject_idx" ON "StoreChannelAuthorization" (("payload"->>'subjectKey'));

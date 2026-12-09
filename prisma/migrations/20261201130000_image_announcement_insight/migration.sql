BEGIN;
-- Additive only. What the store AI read from each existing image announcement (Part B). One row per
-- image; replacing an image creates a new image id, deleting one removes its row (cascade). Whether
-- it is used is decided per turn from the announcement list (enabled, dates) and the event dates.
CREATE TABLE "ImageAnnouncementInsight" (
  "assetId" TEXT NOT NULL PRIMARY KEY REFERENCES "ImageAnnouncementAsset"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "storeId" TEXT NOT NULL REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING','READY','NO_EVENT','FAILED')),
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" BETWEEN 0 AND 20),
  "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "content" JSONB CHECK ("content" IS NULL OR (jsonb_typeof("content") = 'object' AND pg_column_size("content") <= 16384)),
  "excluded" BOOLEAN NOT NULL DEFAULT false,
  "excludedById" TEXT,
  "model" VARCHAR(40),
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "latencyMs" INTEGER,
  "errorCode" VARCHAR(40),
  "recognizedAt" TIMESTAMPTZ(3),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL
);
CREATE INDEX "ImageAnnouncementInsight_storeId_idx" ON "ImageAnnouncementInsight"("storeId");
CREATE INDEX "ImageAnnouncementInsight_status_nextAttemptAt_idx" ON "ImageAnnouncementInsight"("status", "nextAttemptAt");
ALTER TABLE "ImageAnnouncementInsight" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "ImageAnnouncementInsight" FROM PUBLIC, anon, authenticated, service_role;
COMMIT;

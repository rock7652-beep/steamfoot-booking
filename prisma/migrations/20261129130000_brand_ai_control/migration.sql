BEGIN;
-- Additive only. No row is inserted: a missing row means "HQ has not stopped
-- the service", so the live brand AI keeps its current behaviour after apply.
CREATE TABLE "BrandAiControl" (
  "id" VARCHAR(16) NOT NULL DEFAULT 'brand' PRIMARY KEY CHECK ("id" = 'brand'),
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "updatedByUserId" TEXT,
  "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "BrandAiControl" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON "BrandAiControl" FROM PUBLIC, anon, authenticated, service_role;
COMMIT;

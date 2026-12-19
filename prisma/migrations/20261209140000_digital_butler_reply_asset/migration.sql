CREATE TABLE "DigitalButlerReplyAsset" (
  "id" TEXT NOT NULL,
  "storeId" TEXT NOT NULL,
  "content" BYTEA NOT NULL,
  "mimeType" TEXT NOT NULL,
  "description" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DigitalButlerReplyAsset_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DigitalButlerReplyAsset_storeId_idx" ON "DigitalButlerReplyAsset"("storeId");
ALTER TABLE "DigitalButlerReplyAsset" ADD CONSTRAINT "DigitalButlerReplyAsset_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DigitalButlerReplyAsset" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "DigitalButlerReplyAsset" FROM PUBLIC;

BEGIN;
-- Additive only. Records how the current Customer.lineUserId (store notification
-- recipient) was established, so a phone-only binding is never treated as proof
-- of identity. NULL = established before this column existed (source unknown).
CREATE TYPE "LineLinkSource" AS ENUM ('PHONE', 'CODE', 'TRIAL', 'STAFF', 'LOGIN', 'BRIDGE');
ALTER TABLE "Customer" ADD COLUMN "lineLinkSource" "LineLinkSource";

-- Any write that changes lineUserId without stating a source resets the source
-- to unknown, so an older trusted source can never be inherited by a new LINE.
CREATE OR REPLACE FUNCTION customer_line_link_source_guard() RETURNS trigger AS $$
BEGIN
  IF NEW."lineUserId" IS DISTINCT FROM OLD."lineUserId"
     AND NEW."lineLinkSource" IS NOT DISTINCT FROM OLD."lineLinkSource" THEN
    NEW."lineLinkSource" := NULL;
  END IF;
  IF NEW."lineUserId" IS NULL THEN
    NEW."lineLinkSource" := NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER customer_line_link_source_guard
  BEFORE UPDATE OF "lineUserId", "lineLinkSource" ON "Customer"
  FOR EACH ROW EXECUTE FUNCTION customer_line_link_source_guard();
COMMIT;

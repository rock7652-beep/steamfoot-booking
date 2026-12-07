BEGIN;
-- AI Native M3: what the customer asked, as structured operations (written by the relay tool; checked against the
-- store's records by the system). Additive and nullable: no default, no backfill, no new table; older requests and
-- older code keep working (they never read it). Only validated business fields are stored (intent, date, time,
-- people, item and the customer's words for it, quantity, amount, choice), never the conversation; at most 8 items.
-- The table keeps its RLS and revoked API-role privileges (20261201120000_store_customer_request).
-- Rollback: ALTER TABLE "StoreCustomerRequest" DROP COLUMN IF EXISTS "operations"; (requests fall back to the
-- store-action evidence path, as for requests recorded before this column).
ALTER TABLE "StoreCustomerRequest" ADD COLUMN IF NOT EXISTS "operations" JSONB
  CHECK ("operations" IS NULL OR (jsonb_typeof("operations") = 'array' AND jsonb_array_length("operations") <= 8 AND pg_column_size("operations") <= 8192));
COMMIT;

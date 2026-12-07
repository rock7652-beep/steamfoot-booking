-- AI Native M3: structured operations of a customer request (written by the relay tool; null for older requests).
-- Additive and nullable: no default, no backfill, no lock beyond the catalog change; older code ignores it.
ALTER TABLE "StoreCustomerRequest" ADD COLUMN IF NOT EXISTS "operations" JSONB;

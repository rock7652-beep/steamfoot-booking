-- Rollback for PR #1636 (AI 數位管家第二階段：顧客需求、圖片公告辨識).
-- Order: 1) redeploy the previous production build (main before #1636) so no code reads these tables;
--        2) run this script. Purely additive migrations: no existing table, column, trigger or policy
--        is changed, so nothing else needs restoring.
-- Data impact: customer requests recorded by the AI (StoreCustomerRequest) and image readings
-- (ImageAnnouncementInsight, re-creatable by re-reading) are removed. Their reminder items stay in
-- DigitalManagerNotice as CUSTOMER_REQUEST rows, which the previous build neither lists nor sends;
-- they are left in place (no deletion of existing-table rows during a rollback).
-- Export the request rows first if the store still needs them:
--   COPY (SELECT * FROM public."StoreCustomerRequest") TO STDOUT WITH CSV HEADER;
BEGIN;
DROP TABLE IF EXISTS public."ImageAnnouncementInsight";
DROP TABLE IF EXISTS public."StoreCustomerRequest";
DELETE FROM public."_prisma_migrations"
 WHERE migration_name IN ('20261201120000_store_customer_request', '20261201130000_image_announcement_insight');
COMMIT;

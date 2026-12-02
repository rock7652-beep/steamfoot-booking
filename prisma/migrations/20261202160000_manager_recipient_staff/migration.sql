BEGIN;
-- Additive only. AI 數位店長日報: which back-office staff member a notification LINE belongs to,
-- confirmed when that staff member's own binding code is sent from the LINE. Nullable; existing rows unchanged.
ALTER TABLE "StoreLineNotificationRecipient"
  ADD COLUMN "staffId" TEXT,
  ADD COLUMN "bindingStaffId" TEXT;
COMMIT;

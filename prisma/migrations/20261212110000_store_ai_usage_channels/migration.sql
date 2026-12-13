BEGIN;
-- Preserve the existing usage ledger, RLS, grants, dedupe and all other checks.
-- CARE is the existing automated-care writer; MSGR is the Messenger adapter.
ALTER TABLE "StoreAiTrialLog"
  DROP CONSTRAINT "StoreAiTrialLog_channel_check",
  ADD CONSTRAINT "StoreAiTrialLog_channel_check"
    CHECK ("channel" IN ('TRIAL', 'LINE', 'CARE', 'MSGR'));
COMMIT;

-- Additive beauty adapter for the shared trial commission setting.
-- Historical appointments remain NULL and keep their original calculations.
ALTER TABLE "BeautySetting" ADD COLUMN "trialFeeBasis" TEXT NOT NULL DEFAULT 'TRIAL_PRICE'
  CHECK ("trialFeeBasis" IN ('TRIAL_PRICE','REGULAR_PRICE'));
ALTER TABLE "BeautyService" ADD COLUMN "trialFeeBasis" TEXT
  CHECK ("trialFeeBasis" IN ('TRIAL_PRICE','REGULAR_PRICE'));
ALTER TABLE "BeautyAppointment" ADD COLUMN "trialFeeBase" INTEGER
  CHECK ("trialFeeBase" >= 0);

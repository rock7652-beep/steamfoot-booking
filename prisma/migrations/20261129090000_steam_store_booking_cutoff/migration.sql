ALTER TABLE "ShopConfig" ADD COLUMN "customerBookingLeadMinutes" INTEGER NOT NULL DEFAULT 30;
ALTER TABLE "ShopConfig" ADD CONSTRAINT "ShopConfig_customerBookingLeadMinutes_check" CHECK ("customerBookingLeadMinutes" BETWEEN 0 AND 43200);

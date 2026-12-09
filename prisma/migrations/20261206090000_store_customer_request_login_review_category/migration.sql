BEGIN;
-- Allow the system-only login confirmation category (#1687). Additive: existing rows and values are unchanged.
ALTER TABLE "StoreCustomerRequest" DROP CONSTRAINT "StoreCustomerRequest_category_check";
ALTER TABLE "StoreCustomerRequest" ADD CONSTRAINT "StoreCustomerRequest_category_check"
  CHECK ("category" IN ('EVENT_SIGNUP','PROMOTION','SPECIAL_REQUEST','REFUND_OR_COMPLAINT','OTHER','MEMBER_LOGIN_REVIEW'));
COMMIT;

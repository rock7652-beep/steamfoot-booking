import { expect, it } from "vitest";
import { careRecipientSkipReason } from "@/server/services/care-delivery-diagnostics";

it("permits only a verified recipient", () => {
  expect(careRecipientSkipReason({ status: "COMPATIBLE" })).toBeNull();
  expect(careRecipientSkipReason({ status: "INCOMPATIBLE" })).toBe("本店 LINE 查不到收件人（404）");
  expect(careRecipientSkipReason({ status: "UNAVAILABLE", httpStatus: null })).toContain("無法完成");
});
it.each([400, 401, 403, 429, 500, 503])("retains the profile HTTP status %i", httpStatus => {
  const reason = careRecipientSkipReason({ status: "UNAVAILABLE", httpStatus });
  expect(reason).toContain(String(httpStatus));
  expect(reason).not.toMatch(/封鎖|重新綁定/);
});
it("distinguishes account checks, missing credentials and transport failures", () => {
  const reasons = (["BOT_CHECK", "NO_TOKEN", "FETCH"] as const).map(cause =>
    careRecipientSkipReason({ status: "UNAVAILABLE", httpStatus: null, cause }));
  expect(new Set(reasons).size).toBe(3);
  expect(reasons.every(Boolean)).toBe(true);
});

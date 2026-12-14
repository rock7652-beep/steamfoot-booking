import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { availableGuides, findOperationGuides, operationGuides } from "../lib/operation-guide";
import { managerNotificationPreviewSamples } from "../lib/manager-notification-preview";
import { courseSetupSteps } from "../lib/course-setup-progress";
import { MANAGER_EVENT_PREFERENCE } from "../lib/manager-notification-preferences";
import type { GuideAccess } from "../lib/operation-guide-types";

const guide = (id: string) => operationGuides.find(item => item.id === id)!;
const steam: GuideAccess = {
  module: "steamfoot",
  permissions: ["business_hours.manage", "booking.read"],
  features: { line_reminder: true },
};
const course: GuideAccess = { ...steam, module: "course" };
const contents = (id: string) => JSON.stringify(guide(id));

describe("merged notification and HQ audit guide corrections", () => {
  it("documents the eleven (steamfoot) and seven (course) manager notification event types", () => {
    const standardSamples = managerNotificationPreviewSamples();
    const courseSamples = managerNotificationPreviewSamples(true);
    expect(standardSamples).toHaveLength(11);
    expect(courseSamples).toHaveLength(7);
    for (const sample of standardSamples) expect(contents("F01")).toContain(sample.label);
    for (const sample of courseSamples) expect(contents("C123")).toContain(sample.label);
    expect(contents("F01")).toContain("11 種");
    expect(contents("C123")).toContain("7 種");
    expect(contents("C123")).toContain("不含蒸足新體驗預約與 VIP 續購需求");
    expect(contents("F01")).toContain("共用「真人客服與顧客需求」開關，不另設開關");
  });

  it("keeps manager switches, sending and real LINE acceptance separate without the removed preview", () => {
    for (const id of ["F01", "F03", "C123"]) {
      expect(contents(id)).not.toContain("查看訊息預覽");
      expect(contents(id)).not.toContain("示範資料");
      expect(contents(id)).not.toMatch(/展開[^。]{0,12}預覽/);
      expect([...guide(id).steps,...guide(id).details].join(" ")).toContain("通知收件人");
      expect([...guide(id).steps,...guide(id).details].join(" ")).not.toContain("用通知分類下拉選單");
      expect(contents(id)).toMatch(/不發 LINE|不發送通知/);
      expect(contents(id)).toContain("真實預約");
      for (const source of guide(id).sources) expect(source).not.toContain("manager-notification-preview.tsx");
    }
    expect(guide("F01").details.join(" ")).toContain("送達以發送紀錄為準");
    expect(guide("F03").details.join(" ")).toContain("共用的店長通知設定不代表各模組都會發送");
    expect(guide("F04").important).toContain("不代表本人已在 LINE 看見或點過連結");
    expect(findOperationGuides("店長通知 通知收件人", steam).map(item => item.id)).toEqual(expect.arrayContaining(["F01", "F03"]));
    expect(findOperationGuides("店長通知 7種", course).map(item => item.id)).toContain("C123");
    expect(availableGuides({ ...steam, features: {} }).some(item => item.id === "F01" || item.id === "F03")).toBe(false);
    expect(availableGuides(course).some(item => item.id === "F01" || item.id === "F03")).toBe(false);
  });

  it("explains saved Flex versus legacy text retries without widening the scope", () => {
    // 9 existing types + AI_BUTLER_BOOKING_CHANGE (store AI work) + CUSTOMER_REQUEST (needs the AI relays),
    // both on the same recipients and preference as human support. STORE_MANAGER_REPORT has no preference: the AI
    // 數位管家 sends it to every linked recipient.
    expect(Object.keys(MANAGER_EVENT_PREFERENCE)).toHaveLength(11);
    expect(MANAGER_EVENT_PREFERENCE).not.toHaveProperty("STORE_MANAGER_REPORT");
    expect(guide("F04").details.join(" ")).toContain("重試沿用該次已保存的卡片內容");
    expect(guide("F04").details.join(" ")).toContain("仍以原文字重試");
    expect(guide("F04").details.join(" ")).toContain("週報、LINE 綁定回覆與顧客手動訊息不在此範圍");
    expect(guide("F04").details.join(" ")).toContain("原觸發規則不因卡片樣式改變");
    expect(findOperationGuides("Flex 文字 重試", course).map(item => item.id)).toContain("F04");
    for (const id of ["F04", "C123"]) expect(contents(id)).toContain("C167");
    expect(guide("C167").title).toContain("確認會到與續購");
    expect(guide("C167").important).toContain("確認會到不等於已報到");
  });

  it("keeps current HQ-only guidance permission-gated with no new feature flag", () => {
    for (const moduleId of ["steamfoot", "course"] as const) {
      const hq: GuideAccess = { module: moduleId, permissions: ["audit.read"], features: {} };
      expect(availableGuides(hq).map(item => item.id)).toEqual(expect.arrayContaining(["I11", "I12"]));
      expect(availableGuides({ ...hq, permissions: [] }).some(item => item.id === "I11" || item.id === "I12")).toBe(false);
      expect(findOperationGuides("操作與登入紀錄 查看當次登入", hq).map(item => item.id)).toContain("I12");
    }
    for (const id of ["I11", "I12"]) {
      expect(guide(id).feature).toBeNull();
      expect(contents(id)).toContain("HQ ADMIN");
      expect(contents(id)).not.toMatch(/passkey|Passkey|通行金鑰|店家稽核開關/);
      expect(contents(id)).toContain("未記錄");
    }
  });

  it("cross-references inventory correction rather than editing linked cash entries", () => {
    expect(guide("E08").details.join(" ")).toContain("現金帳不可獨立修改或刪除");
    for (const id of ["O09", "O10"]) {
      expect(guide("E08").details.join(" ")).toContain(id);
      expect(guide(id)).toBeDefined();
    }
    expect(guide("E08").details.join(" ")).toContain("收款更正本身不會退款給顧客");
  });

  it("matches the six current course setup milestones", () => {
    const steps = courseSetupSteps({ coaches: 0, rooms: 0, templates: 0, plans: 0, sessions: 0, qualifiedCoaches: 0 });
    expect(steps).toHaveLength(6);
    expect(contents("C123")).toContain("六步引導");
    for (const label of ["設定營業時間與公休", "建立課程", "授課課程", "新增空間", "建立方案", "排第一堂課"]) expect(contents("C123")).toContain(label);
  });

  it("keeps all seven revised articles source-reviewed and traceable", () => {
    for (const id of ["E08", "F01", "F03", "F04", "C123", "I11", "I12"]) {
      expect(guide(id).verification).toBe("source-reviewed");
      for (const source of guide(id).sources) expect(existsSync(source), `${id}: ${source}`).toBe(true);
    }
  });
});

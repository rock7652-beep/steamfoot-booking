import { expect, it } from "vitest";
import { defaultAiButlerSettings } from "@/lib/ai-butler-settings";
import { STEAMFOOT_ADMISSION, steamfootTrialFaq } from "@/lib/steamfoot-trial-faq";
import { storeDialogueInstructions } from "@/server/services/store-ai-dialogue";

it("keeps public FAQ and admission policy aligned", () => {
  expect(steamfootTrialFaq().find(item => item.question.includes("健康"))?.answer).toBe(STEAMFOOT_ADMISSION);
  expect(STEAMFOOT_ADMISSION).toContain("懷孕中、大腿以下有開放性傷口、手術後仍在療養");
  expect(STEAMFOOT_ADMISSION).toContain("足部有香港腳、灰指甲等黴菌感染症狀，暫不安排蒸足");
  expect(STEAMFOOT_ADMISSION).toContain("經期可以預約");
});

for (const channel of ["LINE", "MSGR", "TRIAL"] as const) {
  it(channel + " applies steamfoot admission regardless of care context, without leaking to other modules", () => {
    const settings = defaultAiButlerSettings();
    for (const care of [false, true]) {
      const rules = storeDialogueInstructions(settings, "測試店", channel, true, care);
      for (const part of ["蒸足接待資格", "已癒合或已康復不列入", "優先於舊對話", "不要求事先告知", "只答本輪各題", "帶替換衣物", "勿提活動", "未提醫囑勿提醫療", "不保證安全或功效", "醫囑禁熱"]) {
        expect(rules).toContain(part);
      }
    }
    expect(storeDialogueInstructions(settings, "測試店", channel, false)).not.toContain("蒸足接待資格");
  });
}

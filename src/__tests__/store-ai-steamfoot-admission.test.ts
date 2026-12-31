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
      expect(rules).not.toContain("勿提活動");
      for (const part of [
        "蒸足接待資格依 booking-rules", "辨否定、代問、康復", "優先於舊筆記與對話", "經期可約免告知核准",
        "依品牌、情緒與需求調整詳略", "帶替換衣物", "問活動查本店有效公告", "未查到勿斷言沒有",
        "勿診斷、假設症狀醫囑或保證安全療效", "已述禁熱遵醫囑", "明確急症優先打119，不邀約、不查名額", "答完附本店首次體驗價與完整首次體驗預約網址",
      ]) {
        expect(rules).toContain(part);
      }
    }
    expect(storeDialogueInstructions(settings, "測試店", channel, false)).not.toContain("蒸足接待資格");
  });
}

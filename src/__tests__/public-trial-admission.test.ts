import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { STEAMFOOT_ADMISSION, steamfootTrialFaq } from "@/lib/steamfoot-trial-faq";

const source = (file: string) => readFileSync(join(process.cwd(), "src/app/pricing/experience", file), "utf8");

it.each(["zhubei", "[storeSlug]"])("uses the shared customer FAQ in %s", route => {
  const page = source(route + "/book/page.tsx");
  expect(page).toContain("steamfootTrialFaq(");
  expect(page).not.toContain("如有懷孕、慢性病");
  const health = steamfootTrialFaq().filter(item => item.answer === STEAMFOOT_ADMISSION);
  expect(health).toHaveLength(1);
});

it("keeps one admission policy and acknowledgement for solo and group trials", () => {
  const form = source("zhubei/book/zhubei-trial-booking-form.tsx");
  expect(form).toContain("{STEAMFOOT_ADMISSION}");
  expect(form).toContain("checked={noticeAccepted}");
  expect(form).toContain("轉告同行者");
  expect(form).toContain("立即停止並告知現場人員");
  expect(form).not.toMatch(/都需事先告知|主動告知門市|請於預約前先聯繫|近期接受手術|腳部有傷口、破皮/);
});

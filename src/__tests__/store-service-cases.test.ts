import { expect, it } from "vitest";
import cases from "./fixtures/store-service-cases.json";
import { storeDialogueInstructions } from "@/server/services/store-ai-dialogue";

it("keeps unique reviewable cases with stable IDs", () => {
  expect(cases.length).toBeGreaterThanOrEqual(100);
  expect(new Set(cases.map(row => row.id)).size).toBe(cases.length);
  expect(new Set(cases.map(row => row.group)).size).toBeGreaterThanOrEqual(10);
  expect(cases.every(row => row.message.trim() && row.criterion.trim())).toBe(true);
});

it.each(["LINE", "MSGR", "TRIAL"] as const)("keeps announcement queries independent of trial preparation in %s", channel => {
  const settings = { assistantName: "test" } as Parameters<typeof storeDialogueInstructions>[0];
  for (const steam of [true, false]) {
    const prompt = storeDialogueInstructions(settings, "test", channel, steam);
    expect(prompt).toContain("問活動查本店有效公告");
    expect(prompt).not.toContain("勿提活動");
    expect(prompt.includes("付款方式依 booking-rules")).toBe(steam);
  }
});

it("keeps all visible poster titles within budget without splitting detail rows", async () => {
  const { activeAnnouncementKnowledge } = await import("@/server/services/announcement-knowledge");
  const items = Array.from({ length: 5 }, (_, i) => ({
    id: "80000000-0000-4000-8000-00000000000" + i, enabled: true, startsOn: "", endsOn: "",
  }));
  const rows = items.map(({ id }, i) => ({
    assetId: id, content: { hasEvent: true, otherText: "", events: Array.from({ length: 6 }, (_, k) => ({
      title: "測試場" + i + k, dates: ["2027-01-01"], timeText: "14:30", location: "二樓",
      signup: "私訊", priceText: "", notes: "甲".repeat(195) + "完整",
    })) },
  }));
  const db = {
    imageAnnouncementSet: { findUnique: async () => ({ items }) },
    imageAnnouncementInsight: { findMany: async ({ where }: { where: unknown }) => {
      expect(where).toEqual({ storeId: "test", assetId: { in: items.map(x => x.id) }, status: "READY", excluded: false });
      return rows;
    } },
  } as unknown as Parameters<typeof activeAnnouncementKnowledge>[1];
  const result = await activeAnnouncementKnowledge("test", db, "2026-12-19");
  expect(result?.length).toBeLessThanOrEqual(3000);
  for (const row of rows) for (const event of row.content.events) expect(result).toContain(event.title);
  for (const line of result?.split("\n") ?? []) if (line.includes("甲")) expect(line.endsWith("完整")).toBe(true);
  expect(await activeAnnouncementKnowledge("test", db, "2027-01-02")).toBeNull();
});

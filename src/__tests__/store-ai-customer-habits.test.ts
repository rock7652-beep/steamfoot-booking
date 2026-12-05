import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
const { storeAiHabitText, storeAiCustomerHabits, storeAiHabitBookingGuard, storeAiClockTimes } = await import("@/server/services/store-ai-customer-habits");

describe("M2 habits from the store's own booking records", () => {
  it("summarises repeated slots and party sizes as counted facts, newest visit first", () => {
    const text = storeAiHabitText([
      { date: "2026-11-28", time: "10:00", people: 2 }, { date: "2026-11-21", time: "10:00", people: 2 },
      { date: "2026-11-18", time: "14:00", people: 1 }, { date: "2026-11-14", time: "10:00", people: 2 },
    ]);
    expect(text).toBe("近 180 天到店 4 次，最近一次 11/28（週六）10:00；常見時段：週六 10:00 ×3；人數：2 位 ×3。");
  });

  it("shows nothing for fewer than two visits, and nothing that happened only once", () => {
    expect(storeAiHabitText([])).toBeNull();
    expect(storeAiHabitText([{ date: "2026-11-28", time: "10:00", people: 2 }])).toBeNull();
    const text = storeAiHabitText([{ date: "2026-11-28", time: "10:00", item: "臉部" }, { date: "2026-11-20", time: "15:00", item: "肩頸" }]);
    expect(text).toBe("近 180 天到店 2 次，最近一次 11/28（週六）10:00。");
  });

  it("names the module's own item and staff labels", () => {
    const visits = [1, 2, 3].map((n) => ({ date: `2026-11-0${n}`, time: "11:00", item: "深層保濕臉部", staff: "Amy", people: 1 }));
    expect(storeAiHabitText(visits, { item: "項目", staff: "技師" })).toContain("項目：深層保濕臉部 ×3；技師：Amy ×3");
  });

  it("a failed read leaves this turn without habits (fail closed, never blocks the answer)", async () => {
    const database = { booking: { findMany: async () => { throw new Error("db down"); } } } as never;
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await storeAiCustomerHabits("s1", "steamfoot", "c1", database)).toBeNull();
    error.mockRestore();
  });

  it("reads only the member's own past, non-cancelled visits within 180 days", async () => {
    const findMany = vi.fn(async () => [{ bookingDate: new Date("2026-11-28T00:00:00Z"), slotTime: "10:00", people: 2 },
      { bookingDate: new Date("2026-11-21T00:00:00Z"), slotTime: "10:00", people: 2 }]);
    const text = await storeAiCustomerHabits("s1", "steamfoot", "c1", { booking: { findMany } } as never, Date.parse("2026-12-06T04:00:00Z"));
    expect(text).toContain("本店預約紀錄（過去事實）");
    expect(text).toContain("不能據此直接預約");
    expect(text).toContain("常見時段：週六 10:00 ×2；人數：2 位 ×2");
    const where = (findMany.mock.calls[0] as unknown as [{ where: Record<string, unknown>; take: number }])[0];
    expect(where.where).toMatchObject({ storeId: "s1", customerId: "c1", bookingStatus: { in: ["PENDING", "CONFIRMED", "COMPLETED"] } });
    expect((where.where.bookingDate as { gte: Date; lt: Date }).lt.toISOString().slice(0, 10)).toBe("2026-12-06");
    expect((where.where.bookingDate as { gte: Date }).gte.toISOString().slice(0, 10)).toBe("2026-06-09");
    expect(where.take).toBe(20);
  });
});

describe("M2 habit booking guard: a habit is never the instruction for a booking", () => {
  const booked = { executed: true, date: "2026-12-13", time: "11:00" };
  const tool = () => {
    const run = vi.fn(async (args: unknown) => ({ text: JSON.stringify((args as { confirm: boolean }).confirm ? booked : { executed: false, date: "2026-12-13", time: "11:00", available: true }) }));
    return { name: "book_appointment", description: "", parameters: {}, sourceId: "tool-booking-change", run };
  };
  const args = { date: "2026-12-13", time: "11:00", confirm: true };

  it("previews (writes nothing) when the time came only from the member's history", async () => {
    const t = tool();
    const out = JSON.parse((await storeAiHabitBookingGuard(t, { customerTexts: ["幫我約老時間"], previousReply: "" }).run(args)).text);
    expect(t.run).toHaveBeenCalledWith({ ...args, confirm: false });
    expect(out).toMatchObject({ executed: false, needsCustomerConfirmation: true, time: "11:00" });
    expect(out.reason).toContain("預約紀錄推測");
  });

  it("books when the member said a time, or agreed to the time the AI just offered", async () => {
    for (const [customerTexts, previousReply] of [[["下週日 11:00 幫我約"], ""], [["週日十一點老樣子"], ""], [["上午十一點"], ""], [["好"], "12/13（日）11:00 可以預約，要幫您訂嗎？"],
      [["好"], "週日上午 11 點還有空位，要約嗎？"]] as [string[], string][]) {
      const t = tool();
      expect(JSON.parse((await storeAiHabitBookingGuard(t, { customerTexts, previousReply }).run(args)).text)).toEqual(booked);
      expect(t.run).toHaveBeenCalledWith(args);
    }
  });

  it("a different offered time, a preview and other tools pass through unchanged", async () => {
    const t = tool();
    expect(JSON.parse((await storeAiHabitBookingGuard(t, { customerTexts: ["好"], previousReply: "12/13 14:00 可以嗎？" }).run(args)).text))
      .toMatchObject({ needsCustomerConfirmation: true });
    const preview = tool();
    await storeAiHabitBookingGuard(preview, { customerTexts: ["老時間"], previousReply: "" }).run({ ...args, confirm: false });
    expect(preview.run).toHaveBeenCalledTimes(1);
    const other = { ...tool(), name: "reschedule_booking" };
    expect(storeAiHabitBookingGuard(other, { customerTexts: [], previousReply: "" })).toBe(other);
  });
});

describe("M2 habit booking guard: the authorising time is this booking's own (Codex P1/P2)", () => {
  const run = vi.fn(async (args: unknown) => ({ text: JSON.stringify({ executed: (args as { confirm: boolean }).confirm }) }));
  const guarded = (customerTexts: string[], previousReply = "") =>
    storeAiHabitBookingGuard({ name: "book_appointment", run }, { customerTexts, previousReply });
  const executes = async (time: string, customerTexts: string[], previousReply = "") =>
    JSON.parse((await guarded(customerTexts, previousReply).run({ date: "2026-12-13", time, confirm: true })).text).executed as boolean;

  it("reads each clock time with its period, minutes and Chinese numerals", () => {
    expect([...storeAiClockTimes("明天下午三點有空")]).toEqual(["15:00"]);
    expect([...storeAiClockTimes("上午 11 點半可以嗎？")]).toEqual(["11:30"]);
    expect([...storeAiClockTimes("上午 11 點可以嗎？")]).toEqual(["11:00"]);
    expect([...storeAiClockTimes("晚上七點十五分")]).toEqual(["19:15"]);
    expect([...storeAiClockTimes("12/13（日）14:30")]).toEqual(["14:30"]);
    expect([...storeAiClockTimes("兩點")].sort()).toEqual(["02:00", "14:00"]);
    expect([...storeAiClockTimes("中午十二點、中午一點")]).toEqual(["12:00", "13:00"]);
  });

  it("another time the member mentioned does not authorise a habitual booking", async () => {
    expect(await executes("19:00", ["我昨天 11 點去過", "幫我約老時間"])).toBe(false);
    expect(await executes("11:00", ["我昨天 11 點去過", "幫我約老時間"])).toBe(true);
  });

  it("an offered time authorises only that complete time", async () => {
    expect(await executes("15:00", ["好"], "明天下午三點有空，要幫您預約嗎？")).toBe(true);
    expect(await executes("11:00", ["好"], "上午 11 點半可以嗎？")).toBe(false);
    expect(await executes("23:00", ["好"], "上午 11 點可以嗎？")).toBe(false);
    expect(await executes("11:00", ["好"], "上午 11 點可以嗎？")).toBe(true);
  });
});


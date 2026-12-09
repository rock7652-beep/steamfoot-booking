import { expect, it, vi } from "vitest";
vi.mock("@/server/queries/customer-care-activity", () => ({ getCareNotices: vi.fn() }));
import { careNoticeContext } from "@/server/services/store-ai-care-context";
import type { CareNoticeState } from "@/lib/customer-care-lifecycle";

const notice = (i: number, extra: object = {}) => ({ label: `通知${i}`, date: `12/0${i} 10:00`, at: `2026-12-0${i}T02:00:00.000Z`, reason: "low", text: `內容${i}`, ...extra });
const reader = (state: CareNoticeState | null) => vi.fn(async () => new Map(state ? [["c1", state]] : []));
const base = { storeId: "s1", module: "steamfoot" as const, customerId: "c1", plans: true, now: new Date("2026-12-09T00:00:00Z") };

it("reads only this member in this store and module, last 7 days with text, newest 3 notices as low-priority background", async () => {
  const read = reader({ notices: [5, 4, 3, 2].map((i) => notice(i)) as never, stopped: [] });
  const out = await careNoticeContext({ ...base, read: read as never });
  expect(read).toHaveBeenCalledWith("s1", "steamfoot", ["c1"], base.now, { days: 7, withText: true });
  expect(out.sources).toHaveLength(1);
  const text = out.sources[0].text;
  expect(text).toContain("內容5"); expect(text).toContain("內容3"); expect(text).not.toContain("內容2");
  expect(out.sources[0].title).toContain("低優先");
  expect(text).toContain("無法判斷是哪一則時，簡短詢問，不猜測");
  expect(text).toContain("以即時查詢為準");
  expect(out.evidence).toEqual({ notices: 3, reasons: ["low"], stopped: 0 });
});

it("adds nothing at all when there is no notice, no record or the read fails", async () => {
  for (const read of [reader(null), reader({ notices: [], stopped: ["體驗後關懷"] }), vi.fn(async () => { throw new Error("x"); })])
    expect(await careNoticeContext({ ...base, read: read as never })).toEqual({ sources: [], evidence: null });
});

it("keeps only the label of a type the customer stopped, so it is not promoted again, and keeps button replies", async () => {
  const read = reader({ notices: [notice(3, { reason: "trial", stopLabel: "體驗後關懷", text: "歡迎再來體驗" }),
    notice(2, { response: "顧客點選：想了解方案" })] as never, stopped: ["體驗後關懷"] });
  const out = await careNoticeContext({ ...base, read: read as never });
  expect(out.sources[0].text).not.toContain("歡迎再來體驗");
  expect(out.sources[0].text).toContain("已停收");
  expect(out.sources[0].text).toContain("顧客主動詢問時照常服務");
  expect(out.sources[0].text).toContain("顧客點選：想了解方案");
  expect(out.evidence?.stopped).toBe(1);
});

it("follows the store's own-plan setting: plan notices are left out when the butler may not read plans", async () => {
  const read = reader({ notices: [notice(3), notice(2, { reason: "trial", text: "體驗關懷" })] as never, stopped: [] });
  const out = await careNoticeContext({ ...base, plans: false, read: read as never });
  expect(out.sources[0].text).toContain("體驗關懷"); expect(out.sources[0].text).not.toContain("內容3");
  expect(await careNoticeContext({ ...base, plans: false, read: reader({ notices: [notice(3)] as never, stopped: [] }) as never }))
    .toEqual({ sources: [], evidence: null });
});

it("bounds each notice to 120 characters of the sent text", async () => {
  const out = await careNoticeContext({ ...base, read: reader({ notices: [notice(3, { text: "長".repeat(300) })] as never, stopped: [] }) as never });
  expect(out.sources[0].text).toContain("長".repeat(120)); expect(out.sources[0].text).not.toContain("長".repeat(121));
});

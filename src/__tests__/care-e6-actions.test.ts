/**
 * E6 正式站驗收修正：
 * - AI 自動關懷開關即時儲存：回覆資料庫實際狀態（畫面只顯示伺服器確認後的結果），值沒變不寫入，權限與店別照舊檢查。
 * - 會員「關懷訊息」開關：只有本人；本店有提供開關時才接受開啟，關閉隨時可以；只寫本店、本人；先前停收體驗關懷者不重新開啟。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  user: null as null | Record<string, unknown>,
  storeCtx: null as null | { storeId: string; storeSlug: string },
  resolved: null as null | { id: string; storeId: string },
  view: { show: true, on: false },
  setConsent: vi.fn(async (_s: string, _c: string, on: boolean) => ({ on, blocked: false })),
  rows: [] as { kind: string; mode: string }[],
  upserts: [] as unknown[],
  writeError: null as null | Error,
  industry: "STEAMFOOT",
  lockedFeatures: [] as string[],
}));

const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/session", () => ({ getCurrentUser: async () => m.user }));
vi.mock("@/lib/store-context", () => ({ getStoreContext: async () => m.storeCtx }));
vi.mock("@/server/queries/customer-completion", () => ({ resolveCustomerForUser: async () => ({ customer: m.resolved }) }));
vi.mock("@/server/services/care-automation", () => ({
  readMemberCareConsentView: async () => m.view,
  setMemberCareMessage: m.setConsent,
}));
vi.mock("@/lib/permissions", () => ({
  requireWritablePermission: async () => { if (m.writeError) throw m.writeError; return { id: "u-owner", role: "OWNER", storeId: "s1" }; },
}));
vi.mock("@/lib/store", () => ({ resolveWriteStoreId: async () => "s1" }));
vi.mock("@/lib/feature-gate", () => ({ requireStoreFeature: async (_storeId: string, key: string) => { if (m.lockedFeatures.includes(key)) throw Object.assign(new Error("此功能尚未開通，請聯絡總部加購或升級方案"), { code: "FORBIDDEN" }); } }));
vi.mock("@/lib/db", () => {
  const setting = {
    findMany: async () => m.rows.map(r => ({ ...r })),
    upsert: (args: { update: { mode: string }; where: { storeId_kind: { kind: string } } }) => {
      m.upserts.push(args);
      const row = m.rows.find(r => r.kind === args.where.storeId_kind.kind);
      if (row) row.mode = args.update.mode; else m.rows.push({ kind: args.where.storeId_kind.kind, mode: args.update.mode });
      return Promise.resolve();
    },
  };
  return { prisma: {
    store: { findUnique: async () => ({ industryModule: m.industry }) },
    careAutomationSetting: setting,
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  } };
});

const { setMyCareConsentAction } = await import("@/server/actions/care-consent");
const { saveCareAutomationSwitch } = await import("@/server/actions/care-automation");

beforeEach(() => {
  m.user = { id: "u1", role: "CUSTOMER", storeId: "s1", customerId: "c1", email: null };
  m.storeCtx = { storeId: "s1", storeSlug: "s1" };
  m.resolved = { id: "c1", storeId: "s1" };
  m.view = { show: true, on: false };
  m.setConsent.mockClear();
  m.rows = [];
  m.upserts = [];
  m.writeError = null;
  m.industry = "STEAMFOOT";
  m.lockedFeatures = [];
});

describe("會員本人同意／取消同意", () => {
  it("本店有提供同意卡：本人可同意，只寫本店、本人", async () => {
    expect(await setMyCareConsentAction({ consent: true })).toEqual({ success: true, consent: true });
    expect(m.setConsent).toHaveBeenCalledWith("s1", "c1", true);
  });

  it("本店未開放（沒有同意卡）：不接受同意，也不寫入", async () => {
    m.view = { show: false, on: false };
    expect(await setMyCareConsentAction({ consent: true })).toEqual({ success: false, error: "本店目前未開放關懷訊息" });
    expect(m.setConsent).not.toHaveBeenCalled();
  });

  it("取消同意隨時可以（即使門市已關閉）", async () => {
    m.view = { show: false, on: false };
    expect(await setMyCareConsentAction({ consent: false })).toEqual({ success: true, consent: false });
    expect(m.setConsent).toHaveBeenCalledWith("s1", "c1", false);
  });

  it("合併前的舊會員資料已停收：開啟不生效，回覆原狀", async () => {
    m.setConsent.mockResolvedValueOnce({ on: false, blocked: true });
    expect(await setMyCareConsentAction({ consent: true })).toEqual({ success: false, error: "您先前的會員資料中已停止接收本店關懷，如需恢復請聯絡門市" });
  });

  it("寫入失敗：回覆失敗，畫面維持原狀", async () => {
    m.setConsent.mockRejectedValueOnce(new Error("db"));
    expect(await setMyCareConsentAction({ consent: true })).toEqual({ success: false, error: "儲存失敗，請稍後再試" });
  });

  it("非顧客（店家、員工）不能代為同意", async () => {
    m.user = { id: "staff", role: "OWNER", storeId: "s1" };
    expect(await setMyCareConsentAction({ consent: true })).toEqual({ success: false, error: "請先登入會員" });
    expect(m.setConsent).not.toHaveBeenCalled();
  });

  it("跨店：解析到別店的會員資料時拒絕", async () => {
    m.resolved = { id: "c9", storeId: "s2" };
    expect(await setMyCareConsentAction({ consent: true })).toEqual({ success: false, error: "找不到本店會員資料，請聯絡門市" });
    expect(m.setConsent).not.toHaveBeenCalled();
  });
});

describe("AI 自動關懷開關（即時儲存）", () => {
  it("開啟：寫入 AUTO，回覆資料庫實際狀態", async () => {
    expect(await saveCareAutomationSwitch({ storeId: "s1", on: true })).toEqual({ success: true, on: true });
    expect(m.rows).toEqual([{ kind: "inactive", mode: "AUTO" }]);
  });

  it("儲存不觸發整頁重新渲染（不呼叫 revalidatePath，2026-12-11 效能修正）", async () => {
    revalidatePath.mockClear();
    expect(await saveCareAutomationSwitch({ storeId: "s1", on: true })).toEqual({ success: true, on: true });
    expect(await saveCareAutomationSwitch({ storeId: "s1", on: false })).toEqual({ success: true, on: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("關閉：寫入 OFF，回覆關閉", async () => {
    m.rows = [{ kind: "inactive", mode: "AUTO" }];
    expect(await saveCareAutomationSwitch({ storeId: "s1", on: false })).toEqual({ success: true, on: false });
    expect(m.rows).toEqual([{ kind: "inactive", mode: "OFF" }]);
  });

  it("快速連按同一個值：不重複寫入（不重設觀察期）", async () => {
    m.rows = [{ kind: "inactive", mode: "AUTO" }];
    expect(await saveCareAutomationSwitch({ storeId: "s1", on: true })).toEqual({ success: true, on: true });
    expect(m.upserts).toHaveLength(0);
  });

  it("舊的 CONFIRM 視為關閉：開啟時改寫為 AUTO", async () => {
    m.rows = [{ kind: "inactive", mode: "CONFIRM" }];
    expect(await saveCareAutomationSwitch({ storeId: "s1", on: true })).toEqual({ success: true, on: true });
  });

  it("沒有權限：失敗且不寫入", async () => {
    m.writeError = Object.assign(new Error("FORBIDDEN"), { code: "FORBIDDEN" });
    const result = await saveCareAutomationSwitch({ storeId: "s1", on: true });
    expect(result.success).toBe(false);
    expect(m.upserts).toHaveLength(0);
  });

  it("店別不符（已切換店家）：失敗且不寫入", async () => {
    const result = await saveCareAutomationSwitch({ storeId: "s2", on: true });
    expect(result.success).toBe(false);
    expect(m.upserts).toHaveLength(0);
  });

  it("總部未開通顧客經營：與發送條件一致，不可設定、不寫入", async () => {
    m.lockedFeatures = ["customer_care"];
    const result = await saveCareAutomationSwitch({ storeId: "s1", on: true });
    expect(result.success).toBe(false);
    expect(m.upserts).toHaveLength(0);
  });

  it("非蒸足門市：不開放", async () => {
    m.industry = "COURSE";
    const result = await saveCareAutomationSwitch({ storeId: "s1", on: true });
    expect(result.success).toBe(false);
    expect(m.upserts).toHaveLength(0);
  });
});

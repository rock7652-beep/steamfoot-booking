import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/beauty-db", () => ({ beautyPrisma: {} }));
vi.mock("@/lib/feature-gate", () => ({ requireStoreFeature: vi.fn() }));
vi.mock("@/server/beauty/access", () => ({ requireBeauty: vi.fn() }));
vi.mock("@/server/beauty/booking", () => ({ settings: vi.fn() }));
vi.mock("@/server/beauty/availability", () => ({ beautySlotsForActor: vi.fn() }));
vi.mock("@/server/services/add-on-access", () => ({ isBeautyServiceAddOnsEnabled: vi.fn() }));

import { beautyAddOnChoice, beautyPolicyText, beautyTechnicianFor } from "@/server/services/store-ai-beauty-tools";

// Two required single-choice groups that both offer「基本」: option ids are unique, names only within a group.
const groups = [
  { id: "g-mask", title: "面膜", required: true, multiple: false, options: [{ id: "m-basic", name: "基本", price: 0, duration: 0, active: true },
    { id: "m-gold", name: "金箔", price: 300, duration: 15, active: true }] },
  { id: "g-oil", title: "精油", required: true, multiple: false, options: [{ id: "o-basic", name: "基本", price: 0, duration: 0, active: true },
    { id: "o-lav", name: "薰衣草", price: 200, duration: 0, active: true }] },
];

describe("美業 AI 加購選擇 (P4-1)", () => {
  it("a name repeated across groups selects it in each group", () => {
    expect(beautyAddOnChoice(groups, ["基本", "基本"])).toMatchObject({ ok: true, ids: ["m-basic", "o-basic"] });
  });

  it("「群組：選項」 names one group's option", () => {
    expect(beautyAddOnChoice(groups, ["面膜：金箔", "精油：基本"])).toMatchObject({ ok: true, ids: ["m-gold", "o-basic"], price: 300 });
    expect(beautyAddOnChoice(groups, ["精油：基本", "金箔"])).toMatchObject({ ok: true, ids: ["o-basic", "m-gold"] });
  });

  it("a bare name given once leaves the other required group to be asked about; an unknown group is not found", () => {
    expect(beautyAddOnChoice(groups, ["基本"])).toMatchObject({ ok: false, result: { error: "ADD_ON_CHOICE_NEEDED" } });
    expect(beautyAddOnChoice(groups, ["身體：基本"])).toMatchObject({ ok: false, result: { error: "ADD_ON_NOT_FOUND", addOn: "身體：基本" } });
  });
});

describe("美業 AI 技師指定 (P4-1)", () => {
  const techs = [{ id: "t1", name: "Amy", serviceIds: ["face"] }, { id: "t2", name: "Amy", serviceIds: ["face", "back"] }, { id: "t3", name: "Ben", serviceIds: ["back"] }];
  it("no name is no technician; among namesakes only those offering the service count", () => {
    expect(beautyTechnicianFor(techs, null, "face")).toEqual({ ok: true, tech: null });
    expect(beautyTechnicianFor(techs, "Amy", "back")).toMatchObject({ ok: true, tech: { id: "t2" } });
  });
  it("several namesakes offering it are not guessed; unknown and non-offering names say so", () => {
    expect(beautyTechnicianFor(techs, "Amy", "face")).toMatchObject({ ok: false, result: { error: "TECHNICIAN_AMBIGUOUS" } });
    expect(beautyTechnicianFor(techs, "Cat", "face")).toMatchObject({ ok: false, result: { error: "TECHNICIAN_NOT_FOUND", technicians: ["Amy", "Ben"] } });
    expect(beautyTechnicianFor(techs, "Ben", "face")).toMatchObject({ ok: false, result: { error: "TECHNICIAN_DOES_NOT_OFFER_SERVICE", technicians: ["Amy"] } });
  });
});

describe("beautyPolicyText deduction rule (M5 K1)", () => {
  const base = { selfBooking: true, selfCancel: true, selfReschedule: true, cancelLeadMinutes: 240, leadMinutes: 0, bookableDays: 30, bookableUntilDate: null };
  it("states the booking page's deduction rule when the settings carry it", () => {
    expect(beautyPolicyText({ ...base, cancelDeduct: false, noShowDeduct: false })).toContain("取消不扣次；未到不扣次。");
    expect(beautyPolicyText({ ...base, cancelDeduct: false, noShowDeduct: true })).toContain("取消不扣次；未到扣 1 次。");
  });
  it("says nothing about deductions when the settings do not carry them", () => {
    expect(beautyPolicyText(base)).not.toMatch(/扣/);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ feature: true as boolean | Error, hash: true as boolean, snapshot: { held: false } as { held: boolean } | Error }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/digital-butler-entitlement", () => ({ requireDigitalButlerConversationActivation: vi.fn() }));
vi.mock("@/lib/feature-gate", () => ({ hasStoreFeature: async () => { if (m.feature instanceof Error) throw m.feature; return m.feature; } }));
vi.mock("@/lib/digital-butler-crypto", () => ({ hashDigitalButlerSensitiveValue: (v: string) => { if (!m.hash) throw new Error("DIGITAL_BUTLER_ENCRYPTION_UNAVAILABLE"); return `h:${v}`; } }));
vi.mock("@/server/services/ai-butler-settings", () => ({ readAiButlerSettings: async () => { if (m.snapshot instanceof Error) throw m.snapshot; return { settings: { humanHandoff: {} } }; } }));
vi.mock("@/server/services/store-ai-line", () => ({ readHumanSupportHold: async () => (m.snapshot as { held: boolean }).held, storeAiScopeKey: () => "k" }));
vi.mock("@/server/services/ai-conversation-ownership", () => ({ latestStoreAiTakeover: async () => null }));
vi.mock("@/server/services/human-support-handoff", () => ({ lockStoreAiConversation: vi.fn() }));

describe("conversationHeldByPerson（體驗後關懷與 AI 回店關懷共用的人工接手判斷）", () => {
  beforeEach(() => { m.feature = true; m.hash = true; m.snapshot = { held: false }; });
  const load = async () => {
    const { prisma } = await import("@/lib/db");
    Object.assign(prisma, { storeAiConversation: { findUnique: async () => null } });
    return (await import("@/server/services/digital-butler-fixed-reply-ownership")).conversationHeldByPerson;
  };

  it("真人處理中時擋下，否則放行", async () => {
    const held = await load();
    expect(await held("s", "U1")).toBe(false);
    m.snapshot = { held: true };
    expect(await held("s", "U1")).toBe(true);
  });

  it("未開通數位管家或未設定加密金鑰：不可能有真人接手，不擋一般關懷", async () => {
    const held = await load();
    m.snapshot = { held: true };
    m.feature = false;
    expect(await held("s", "U1")).toBe(false);
    m.feature = true;
    m.hash = false;
    expect(await held("s", "U1")).toBe(false);
  });

  it("其他無法確認的情況視為處理中（不送）", async () => {
    const held = await load();
    m.snapshot = new Error("db down");
    expect(await held("s", "U1")).toBe(true);
    m.feature = new Error("gate down");
    expect(await held("s", "U1")).toBe(true);
  });
});

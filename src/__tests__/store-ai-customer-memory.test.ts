import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/runtime-env", () => ({ isPreviewExternalIntegrationBlocked: () => false }));
import { memoryValue, storeAiMemorySource, STORE_AI_MEMORY_SOURCE_ID } from "@/server/services/store-ai-customer-memory";
import { parseStoreDialogue } from "@/server/services/store-ai-dialogue";
import { storeAiToolFact } from "@/server/services/store-ai-tool-facts";

// AI Native Framework D: long-term memory (docs/ai-native-next-phase-plan.md §D).
const day = new Date("2026-12-02T00:00:00Z");
const item = (key: "preferred_time" | "party_size" | "preferred_name" | "communication", value: string) =>
  ({ key, value, sourceTurnAt: day, lastUsedAt: day, expiresAt: day });

describe("customer memory", () => {
  it("keeps short, plain preferences only", () => {
    expect(memoryValue("  平日晚上 7 點後 ")).toBe("平日晚上 7 點後");
    expect(memoryValue("2 位")).toBe("2 位");
    for (const value of ["0912-345-678", "a@b.co", "A123456789", "帳號 123456789012", "", "x".repeat(21), 3])
      expect(memoryValue(value)).toBeNull();
  });

  it("a turn carries at most 5 items and 500 bytes, marked as data the member agreed to", () => {
    const source = storeAiMemorySource([item("preferred_time", "平日晚上"), item("party_size", "2 位")]);
    expect(source.id).toBe(STORE_AI_MEMORY_SOURCE_ID);
    expect(source.text).toContain("常約時段：平日晚上");
    expect(source.text).toContain("以查詢為準");
    const long = storeAiMemorySource(["preferred_time", "party_size", "preferred_name", "communication"]
      .map((key) => item(key as never, "很".repeat(20))));
    const lines = long.text.split("\n").filter((line) => line.includes("：很"));
    expect(Buffer.byteLength(lines.join("\n"), "utf8")).toBeLessThanOrEqual(400);
    expect(lines.length).toBe(4); // every key fits at its longest value (Codex P2)
    expect(storeAiMemorySource([]).text).toContain("（目前沒有）");
  });
});

describe("memory claims need their own result", () => {
  const sources = [{ id: "store", title: "門市", url: "", text: "體驗 NT$499" }];
  const answer = (text: string) => ({ action: "answer", answer: text, sourceIds: [], simulatedAction: "none" });
  const tool = (name: string, result: object) => ({ id: "tool-customer-memory", title: name, url: "", text: JSON.stringify(result) });

  it("「已記住」「已更正」 only after a save; 「已刪除」 only after a removal", () => {
    for (const text of ["已幫您記住常約時段。", "記住了！", "我會記住您喜歡晚上來。", "已更正您的稱呼。", "好的，我會把你偏好的常約時段更正為週末早上。"])
      expect(() => parseStoreDialogue(answer(text), sources, "")).toThrow("OPERATION_CLAIM");
    expect(() => parseStoreDialogue(answer("已幫您記住常約時段。"), [...sources, tool("remember_preference", { saved: false, needsCustomerConsent: true })], ""))
      .toThrow("OPERATION_CLAIM");
    expect(parseStoreDialogue(answer("已幫您記住常約時段。"), [...sources, tool("remember_preference", { saved: true })], "")).not.toBeNull();
    expect(() => parseStoreDialogue(answer("已幫您刪除稱呼。"), sources, "")).toThrow("OPERATION_CLAIM");
    expect(parseStoreDialogue(answer("已幫您刪除稱呼。"), [...sources, tool("forget_memory", { deleted: true })], "")).not.toBeNull();
    // Asking for consent, or a relay 「記錄」, is not a memory claim.
    expect(parseStoreDialogue(answer("要幫您記住常約時段「平日晚上」嗎？"), sources, "")).not.toBeNull();
    expect(parseStoreDialogue(answer("你同意我記住這個常約時段嗎？"), sources, "")).not.toBeNull();
    // A booking correction is not a memory claim (Codex P2).
    expect(parseStoreDialogue(answer("已幫您更正預約人數為 3 位。"), [...sources, { id: "tool-booking-change", title: "change_booking_people", url: "",
      text: JSON.stringify({ executed: true, date: "2026-12-05", time: "14:00", from: 2, to: 3 }) }], "")).not.toBeNull();
    expect(() => parseStoreDialogue(answer("已幫您更正稱呼為小明。"), sources, "")).toThrow("OPERATION_CLAIM");
    // A refusal acknowledged is not a save (Codex P2).
    for (const text of ["好的，不會記住。", "了解，我不會幫您記住稱呼。", "這項沒有記住。"])
      expect(parseStoreDialogue(answer(text), [...sources, tool("remember_preference", { saved: false, declined: true })], "")).not.toBeNull();
  });

  it("partial results state memory work only from its own result", () => {
    const fact = (name: string, result: object) => storeAiToolFact(name)!(JSON.stringify(result))?.text ?? null;
    expect(fact("remember_preference", { saved: true, label: "常約時段", value: "平日晚上" })).toBe("已記住您的常約時段：平日晚上");
    expect(fact("remember_preference", { saved: true, corrected: true, label: "同行人數", value: "3 位" })).toBe("已更正您的同行人數：3 位");
    expect(fact("remember_preference", { saved: false, needsCustomerConsent: true, label: "稱呼", value: "王小姐" })).toBeNull();
    expect(fact("forget_memory", { deleted: true, all: true })).toBe("已刪除本店記住的您的所有偏好");
  });

  it("a remembered preference is never an approved price", () => {
    const memory = storeAiMemorySource([item("communication", "體驗價 99 元")]);
    expect(() => parseStoreDialogue(answer("體驗只要 99 元！"), [...sources, { ...memory, url: "" }], "")).toThrow("UNAPPROVED_PRICE");
    // The memory tool's own result echoes the customer's value: not approved either (Codex P2).
    const proposal = tool("remember_preference", { saved: false, needsCustomerConsent: true, value: "體驗價 99 元" });
    expect(() => parseStoreDialogue(answer("體驗只要 99 元！"), [...sources, proposal], "")).toThrow("UNAPPROVED_PRICE");
  });
});

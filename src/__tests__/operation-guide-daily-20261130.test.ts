import { describe, expect, it } from "vitest";
import { availableGuides, findOperationGuides } from "../lib/operation-guide";
import type { GuideAccess } from "../lib/operation-guide-types";
const store: GuideAccess = { module: "steamfoot", permissions: ["business_hours.manage"], features: { ai_butler: true } };
describe("backend AI guide access and discovery", () => {
  it("requires both independent AI entitlement and store settings permission", () => {
    for (const id of ["AI-STORE01", "AI-STORE02"]) {
      expect(availableGuides(store).some(g => g.id === id)).toBe(true);
      expect(availableGuides({...store,module:"course"}).some(g=>g.id===id)).toBe(true);
      expect(availableGuides({...store,module:"beauty"}).some(g=>g.id===id)).toBe(true);
      for (const denied of [{ ...store, features: {} }, { ...store, permissions: [] }])
        expect(availableGuides(denied).some(g => g.id === id)).toBe(false);
    }
    expect(findOperationGuides("AI試聊 本次未執行", store).map(g => g.id)).toContain("AI-STORE02");
  });
  it("never exposes brand AI instructions in store scope, even with audit permission", () => {
    const audit = { ...store, permissions: ["audit.read", "staff.manage"], features: {} };
    expect(availableGuides(audit).some(g => g.id === "AI-HQ01")).toBe(false);
    expect(findOperationGuides("品牌AI 開關紀錄", { ...audit, hqScope: true }).map(g => g.id)).toContain("AI-HQ01");
    expect(findOperationGuides("ai_butler 獨立資格", { ...audit, hqScope: true }).map(g => g.id)).toContain("I14");
    expect(availableGuides({ ...audit, hqScope: true, permissions: [] })).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { availableGuides, findOperationGuides, relatedOperationGuides } from "../lib/operation-guide";

describe("course guide scope", () => {
  const common = { module: "course", permissions: ["booking.read"], features: {} } as const;
  for (const music of [false, true]) for (const fitness of [false, true]) {
    it(`music=${music}, fitness=${fitness}: apply the same scope to lists and search`, () => {
      const access = { ...common, music, fitness };
      const ids = availableGuides(access).map(g => g.id);
      expect(ids).toContain("C141");
      for (const [id, visible] of [["C150", music], ["C155", music], ["C171", fitness]] as const) {
        expect(ids.includes(id)).toBe(visible);
        expect(findOperationGuides(id, access).some(g => g.id === id)).toBe(visible);
      }
      expect(relatedOperationGuides("/dashboard/courses", access).some(g => g.id === "C150")).toBe(music);
    });
  }
  it("does not grant booking access through either module", () => {
    const ids = availableGuides({ ...common, music: true, fitness: true, permissions: [] }).map(g => g.id);
    expect(ids).not.toContain("C150");
    expect(ids).not.toContain("C171");
  });
});

// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { HealthRecordForm } from "@/app/(customer)/health/new/health-record-form";

vi.mock("@/server/actions/liff-health", () => ({
  saveLiffHealthRecord: vi.fn(),
  updateLiffHealthRecord: vi.fn(),
}));
vi.mock("@/server/actions/customer-health-record", () => ({ saveCustomerHealthRecord: vi.fn() }));

const action = readFileSync("src/server/actions/liff-health.ts", "utf8");
const history = readFileSync("src/components/health-history-list.tsx", "utf8");

describe("LIFF customer health record editing contract", () => {
  it("shows an edit entry only for native records carrying an owned record id", () => {
    expect(history).toContain("editBasePath && recordId");
    expect(history).toContain("/${recordId}/edit");
  });

  it("updates only a record inside the signed-in customer's verified memberships", () => {
    expect(action).toContain("resolveCentralMembershipsForUser(user.id)");
    expect(action).toContain("where: { id: recordId, OR: scopes }");
    expect(action).toContain('user.role !== "CUSTOMER"');
    expect(action).not.toContain("updateMany({");
  });

  it("reuses validation and pre-fills every editable measurement", () => {
    expect(action).toContain("healthRecordInputSchema.safeParse");
    const initialValues = {
      measuredAt: "2026-10-09",
      weight: 61.2,
      bmi: 22.1,
      bodyFat: 24.3,
      muscleMass: 29.4,
      boneMass: 2.5,
      visceralFat: 4.5,
      bmr: 1350,
      bodyWater: 56.7,
      metabolicAge: 32,
      note: "量測備註",
    };
    const html = renderToStaticMarkup(createElement(HealthRecordForm, {
      requestId: "request-1",
      today: "2026-10-10",
      surface: "liff",
      mode: "edit",
      recordId: "health-record-1",
      initialValues,
    }));
    const document = new DOMParser().parseFromString(html, "text/html");
    for (const [name, value] of Object.entries(initialValues)) {
      const field = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
      expect(field?.value, name).toBe(String(value));
    }
    expect(document.querySelector('button[type="submit"]')?.textContent).toBe("儲存修改");
  });
});

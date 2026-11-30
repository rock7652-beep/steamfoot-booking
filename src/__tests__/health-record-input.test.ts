import { describe, expect, it } from "vitest";
import { healthRecordInputSchema } from "@/lib/health-record-input";

const valid = {
  requestId: "2fd4317a-8f50-4cdd-9c37-4e92fa019ab8",
  measuredAt: "2026-08-24",
  weight: "60.5",
  bmi: "",
  bodyFat: "",
  muscleMass: "",
  boneMass: "",
  visceralFat: "",
  bmr: "",
  bodyWater: "",
  metabolicAge: "",
  note: null,
};

describe("healthRecordInputSchema", () => {
  it("normalizes empty metrics to null", () => {
    const parsed = healthRecordInputSchema.parse(valid);
    expect(parsed.weight).toBe(60.5);
    expect(parsed.bmi).toBeNull();
    expect(parsed.bodyFat).toBeNull();
  });

  it("preserves a BMI value reported by the measuring device", () => {
    const parsed = healthRecordInputSchema.parse({ ...valid, bmi: "22.4" });
    expect(parsed.bmi).toBe(22.4);
  });

  it("accepts a half-step visceral fat value reported by the measuring device", () => {
    const parsed = healthRecordInputSchema.parse({
      ...valid,
      weight: "",
      visceralFat: "4.5",
    });
    expect(parsed.visceralFat).toBe(4.5);
  });

  it("requires at least one metric", () => {
    const result = healthRecordInputSchema.safeParse({ ...valid, weight: "" });
    expect(result.success).toBe(false);
  });

  it.each([87.3, 100])("accepts muscle mass of %s kg", (muscleMass) => {
    const parsed = healthRecordInputSchema.parse({
      ...valid,
      muscleMass: String(muscleMass),
    });
    expect(parsed.muscleMass).toBe(muscleMass);
  });

  it("rejects muscle mass above 100 kg with a field error", () => {
    const result = healthRecordInputSchema.safeParse({ ...valid, muscleMass: "100.1" });
    expect(result.success ? null : result.error.flatten().fieldErrors.muscleMass)
      .toEqual(["肌肉量不可高於 100"]);
  });

  it("rejects impossible physical values", () => {
    const result = healthRecordInputSchema.safeParse({ ...valid, weight: "500" });
    expect(result.success).toBe(false);
  });
});

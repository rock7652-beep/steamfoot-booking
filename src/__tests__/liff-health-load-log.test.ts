import { expect, it, vi } from "vitest";
import { POST } from "@/app/api/liff/health-load/route";

it("logs only bounded diagnostic values from the same origin", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const send = (stage: string, origin = "https://test.local") => POST(new Request("https://test.local/api/liff/health-load", {
      method: "POST", body: "ignored", headers: {
        origin, "x-health-stage": stage, "x-health-reason": "timeout", "x-health-reference": "abcd1234",
      },
    }));
    expect(send("summary").status).toBe(204);
    expect(send("private-data").status).toBe(400);
    expect(send("init", "https://elsewhere.local").status).toBe(400);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("[liff-health-load]", { stage: "summary", reason: "timeout", reference: "abcd1234" });
  } finally {
    warn.mockRestore();
  }
});

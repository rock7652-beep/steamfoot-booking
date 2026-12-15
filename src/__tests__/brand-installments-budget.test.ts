import { expect, it, vi } from "vitest";
import { brandKnowledge } from "@/server/services/brand-ai-knowledge";
import { emptyBrandProfile, parseBrandDialogue } from "@/server/services/brand-ai-dialogue";
import { reserveRealModelRequest, unusedReservation } from "../../scripts/qa/brand-ai-quality/evaluation-cost";
import { runRelease } from "../../scripts/qa/brand-ai-quality/release-run";

const model = "gpt-6.2-sol";
const question = "之後開分店，要怎麼選？";
const sources = brandKnowledge(question).sources;
const validate = (text: string) => parseBrandDialogue({
  action: "answer", answer: text + "。月繳最低承諾 12 個月。",
  sourceIds: ["multi-store-estimates", "plan-BASIC", "plan-ALLIANCE"],
  profile: { industry: null, staffCount: null, storeCount: null, mode: null, needs: [], plan: null },
}, sources, emptyBrandProfile, question);

it("accepts CS-18 monthly amounts with their matching 12-installment totals", () => {
  expect(validate("兩間基本版每月 NT$2,960，12 期合計 NT$35,520。總部展店版和一間基本版分店每月 NT$4,460，12 期合計 NT$53,520")).toBeTruthy();
});
it.each([
  "兩間基本版每月 NT$2,960，12 期合計 NT$53,520",
  "兩間基本版每月 NT$2,960，12 期合計 NT$35,521",
  "兩間基本版每月 NT$35,520",
  "兩間基本版每月 NT$2,961，12 期合計 NT$35,532",
])("rejects ungrounded amount %s", text => expect(() => validate(text)).toThrow());

it("settles cache reads and both write rates, leaving the original response readable", async () => {
  const usage = { input_tokens: 1000, output_tokens: 10, input_tokens_details: {
    cached_tokens: 400, cache_write_tokens: 500, cache_write_tokens_details: { ttl_30m_tokens: 300, ttl_12h_tokens: 200 },
  } };
  const response = Response.json({ status: "completed", usage });
  expect(await unusedReservation(response, model, 100000)).toBe(100000 - (40 + 750 + 1000 + 200 + 100));
  expect((await response.json()).usage).toEqual(usage);
});

it.each([null, {}, {input_tokens: -1, output_tokens: 2},
  {input_tokens: 10, output_tokens: 1, input_tokens_details: {cached_tokens: 9, cache_write_tokens: 8}},
])("never releases untrusted usage %j", async usage => {
  expect(await unusedReservation(Response.json({ status: "completed", usage }), model, 100000)).toBe(0);
});

it("reserves the whole request before transport and distinguishes a cost block from a model error", async () => {
  const body = JSON.stringify({ model, max_output_tokens: 3000, input: "確認" });
  expect(reserveRealModelRequest(body, model)).toBe(Buffer.byteLength(body) * 5 + 30000);
  const transport = vi.fn<typeof fetch>();
  const report = await runRelease({ cases: [], maxCalls: 5, maxMicros: 1,
    env: { OPENAI_API_KEY: "synthetic", BRAND_AI_MODEL: model }, transport });
  expect(transport).not.toHaveBeenCalled();
  expect(report).toMatchObject({ calls: 0, completed: 0, stopReason: "COST_CAP_REACHED", reservedMicros: 0 });
});

it("reuses released store reservations but stops before an unaffordable request", async () => {
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(tmpdir() + "/store-cost-");
  const path = dir + "/synthetic";
  const body = JSON.stringify({ model, max_output_tokens: 3000, input: "模擬" });
  const reserve = reserveRealModelRequest(body, model);
  try {
    vi.stubEnv("STORE_AI_REALMODEL_REPORT", path);
    vi.stubEnv("STORE_AI_REALMODEL_MAX_USD", String((reserve + 150) / 1e6));
    vi.stubEnv("STORE_AI_REALMODEL_MAX_CALLS", "4");
    vi.stubEnv("BRAND_AI_MODEL", model);
    const fake = vi.fn(async () => Response.json({ status: "completed", usage: {
      input_tokens: 10, output_tokens: 8, input_tokens_details: {cache_write_tokens: 0, cached_tokens: 0},
    } }));
    vi.stubGlobal("fetch", fake);
    const { realModelTransport } = await import("./helpers/store-ai-real-model");
    const send = () => realModelTransport("https://synthetic.invalid", {body});
    await send();
    await send();
    await expect(send()).rejects.toThrow("REALMODEL_COST_CAP");
    expect(fake).toHaveBeenCalledTimes(2);
    expect(JSON.parse(readFileSync(path + ".budget.json", "utf8"))).toMatchObject({
      calls: 2, reservedMicros: 200, costCapBlocks: 1,
    });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});

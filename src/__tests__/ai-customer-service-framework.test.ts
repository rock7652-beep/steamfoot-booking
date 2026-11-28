import { expect, it, vi } from "vitest";
import {
  AI_CUSTOMER_SERVICE_INSTRUCTIONS,
  AI_CUSTOMER_SERVICE_UNCERTAIN_REPLY,
} from "@/server/services/ai-customer-service-framework";
import {
  selectBrandAiAnswer,
  BRAND_AI_HANDOFF,
} from "@/server/services/brand-ai-provider";
import {
  parseBrandDialogue,
  emptyBrandProfile,
} from "@/server/services/brand-ai-dialogue";
import { brandKnowledge } from "@/server/services/brand-ai-knowledge";
import { PUBLIC_STORE_CASES } from "@/lib/public-store-cases";
import { beautyStudioQualityConversation } from "./fixtures-brand-ai-customer-service";

it("shares communication rules without a brand catalog or customer context", () => {
  expect(AI_CUSTOMER_SERVICE_INSTRUCTIONS).toContain("預設約50～150字");
  expect(AI_CUSTOMER_SERVICE_INSTRUCTIONS).toContain("不為字數截掉重要條件");
  expect(AI_CUSTOMER_SERVICE_INSTRUCTIONS).toContain("一次最多一個問題");
  expect(AI_CUSTOMER_SERVICE_INSTRUCTIONS).toContain(
    "不代表其中每個細節都已告知",
  );
  expect(AI_CUSTOMER_SERVICE_INSTRUCTIONS).not.toMatch(
    /暖暖|暖沐|NT\$1480|DATABASE_URL|userId/,
  );
});

it.each(beautyStudioQualityConversation)(
  "accepts the grounded editorial reference: $question",
  async (turn) => {
    const profile = {
      ...emptyBrandProfile,
      industry: "beauty" as const,
      staffCount: 2,
      plan: "BASIC" as const,
    };
    const fake = vi.fn<typeof fetch>(async () =>
      Response.json({
        status: "completed",
        usage: { input_tokens: 3000, output_tokens: 150 },
        output: [
          {
            type: "message",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({
                  action: "answer",
                  answer: turn.answer,
                  sourceIds: turn.sourceIds,
                  profile: {
                    industry: "beauty",
                    staffCount: 2,
                    storeCount: 1,
                    mode: "appointment",
                    needs: ["booking"],
                    plan: "BASIC",
                  },
                }),
              },
            ],
          },
        ],
      }),
    );
    const result = await selectBrandAiAnswer(
      turn.question,
      { BRAND_AI_VERSION: "2", OPENAI_API_KEY: "synthetic" },
      fake,
      async () => true,
      profile,
    );
    expect(result.outcome).toBe("ANSWER");
    expect(result.text).toBe(turn.answer);
    expect(result.text.length).toBeLessThanOrEqual(150);
    expect((result.text.match(/[？?]/g) ?? []).length).toBeLessThanOrEqual(1);
    const body = JSON.parse(String(fake.mock.calls[0][1]?.body));
    expect(body.instructions).toContain(AI_CUSTOMER_SERVICE_INSTRUCTIONS);
    expect(body.store).toBe(false);
    expect(body.tools).toBeUndefined();
  },
);

it("preserves a useful follow-up and the next direct answer with confirmed context", async () => {
  const confirmed = {
    industry: "beauty" as const,
    staffCount: 2,
    storeCount: 1,
    mode: "appointment" as const,
    needs: ["booking" as const],
    plan: "BASIC" as const,
  };
  const responses = [
    {
      answer: beautyStudioQualityConversation[4].answer,
      sourceIds: ["public-cases"],
    },
    {
      answer:
        "顧客不用另外下載 App，可從店家 LINE 的顧客入口選擇服務與時間；首次使用需完成必要授權與資料填寫。",
      sourceIds: ["module-beauty"],
    },
  ];
  let nextResponse = 0;
  const fake = vi.fn<typeof fetch>(async () => {
    const row = responses[nextResponse++];
    return Response.json({
      status: "completed",
      usage: { input_tokens: 3000, output_tokens: 150 },
      output: [{
        type: "message",
        content: [{
          type: "output_text",
          text: JSON.stringify({ action: "answer", ...row, profile: confirmed }),
        }],
      }],
    });
  });
  const env = { BRAND_AI_VERSION: "2", OPENAI_API_KEY: "synthetic" };
  const first = await selectBrandAiAnswer(
    "我想看實體店面的範例",
    env,
    fake,
    async () => true,
    { ...emptyBrandProfile, ...confirmed },
  );
  expect(first.outcome).toBe("ANSWER");
  expect(first.text).toBe(responses[0].answer);
  expect(first.text.indexOf("https://www.steamfoot.com/cases"))
    .toBeLessThan(first.text.indexOf("你比較想了解"));
  expect(first.profile).toMatchObject(confirmed);
  const second = await selectBrandAiAnswer(
    "顧客如何預約，要另外下載 App 嗎？",
    env,
    fake,
    async () => true,
    first.profile!,
  );
  expect(second.outcome).toBe("ANSWER");
  expect(second.text).toBe(responses[1].answer);
  expect(second.text).not.toMatch(/[？?]/);
  const body = JSON.parse(String(fake.mock.calls[1][1]?.body));
  const input = JSON.parse(body.input[0].content);
  expect(input.profile).toMatchObject(confirmed);
  expect(body.instructions).toContain("不重問前文已確認");
  expect(body.instructions).toContain("不必附加推銷或問句");
  expect(body.instructions).toContain("不用功能示意取代");
  expect(fake).toHaveBeenCalledTimes(2);
});

it("preserves a grounded answer to both price and trial questions in one turn", async () => {
  const answer =
    "兩人工作室可以先看基本版：月繳每期 NT$1,480，共12期、最低承諾12個月。\n\n試用可到 https://www.steamfoot.com/apply 申請，免費體驗30天，從帳號可正常使用當天起算；送出申請不會扣款。";
  const fake = vi.fn<typeof fetch>(async () => Response.json({
    status: "completed",
    usage: { input_tokens: 3000, output_tokens: 200 },
    output: [{
      type: "message",
      content: [{
        type: "output_text",
        text: JSON.stringify({
          action: "answer",
          answer,
          sourceIds: ["plan-BASIC", "trial-application", "trial"],
          profile: {
            industry: "beauty", staffCount: 2, storeCount: 1,
            mode: "appointment", needs: ["booking"], plan: "BASIC",
          },
        }),
      }],
    }],
  }));
  const result = await selectBrandAiAnswer(
    "我們兩人美容工作室想知道多少錢，也想知道怎麼申請試用？",
    { BRAND_AI_VERSION: "2", OPENAI_API_KEY: "synthetic" },
    fake,
    async () => true,
  );
  expect(result.outcome).toBe("ANSWER");
  expect(result.text).toBe(answer);
  expect(result.knowledgeIds).toEqual(["plan-BASIC", "trial-application", "trial"]);
  expect(result.diagnostics?.route).toBe("generated");
  expect(fake).toHaveBeenCalledTimes(1);
});

it.each([
  "已為您轉接真人，請稍候。",
  "已通知專人。",
  "客服將會聯繫您。",
  "專人一定會回覆您。",
])("rejects unsupported service promises: %s", (answer) => {
  expect(() =>
    parseBrandDialogue(
      {
        action: "answer",
        answer,
        sourceIds: ["trial"],
        profile: {
          industry: null,
          staffCount: null,
          storeCount: null,
          mode: null,
          needs: [],
          plan: null,
        },
      },
      brandKnowledge("試用").sources,
      emptyBrandProfile,
    ),
  ).toThrow("UNAVAILABLE_SERVICE_PROMISE");
});

it("distinguishes publicly approved store cases from module demonstrations", () => {
  const data = brandKnowledge("美容 實體 店家 案例 範例 展示");
  const cases = data.sources.find((s) => s.id === "public-cases")!;
  expect(cases.kind).toBe("customer-case");
  for (const published of PUBLIC_STORE_CASES)
    expect(cases.text).toContain(published.intro);
  expect(cases.text).toContain("沒有美業、運動或音樂");
  expect(cases.url).toBe("https://www.steamfoot.com/cases");
  const beauty = data.sources.find((s) => s.id === "module-beauty")!;
  expect(beauty.kind).toBe("demonstration");
  expect(beauty.text).toContain("非實際店家或可操作測試帳號");
});

it("keeps V1 fallback while V2 does not promise a human transfer on errors", async () => {
  const fake = vi.fn<typeof fetch>();
  const v2 = await selectBrandAiAnswer(
    "不明問題",
    { BRAND_AI_VERSION: "2" },
    fake,
  );
  expect(v2.text).toBe(AI_CUSTOMER_SERVICE_UNCERTAIN_REPLY);
  expect(v2.text).not.toContain("將由專人");
  const v1 = await selectBrandAiAnswer("不明問題", {}, fake);
  expect(v1.text).toBe(BRAND_AI_HANDOFF);
  expect(fake).not.toHaveBeenCalled();
});

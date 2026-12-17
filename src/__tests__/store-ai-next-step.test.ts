import { afterEach, expect, it, vi } from "vitest";
import { defaultAiButlerSettings } from "@/lib/ai-butler-settings";
import { completeTrialReply, describePlans } from "@/server/services/store-ai-next-step";
import { storeDialogueInstructions } from "@/server/services/store-ai-dialogue";

const gates = vi.hoisted(() => ({ blocked: vi.fn(), allowed: vi.fn() }));
vi.mock("@/lib/runtime-env", async original => ({
  ...await original<typeof import("@/lib/runtime-env")>(), isPreviewExternalIntegrationBlocked: gates.blocked,
}));
vi.mock("@/lib/messenger-delivery-authorization", () => ({ canDeliverMessengerPage: gates.allowed }));
import { messengerTyping } from "@/lib/messenger";

afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });
const plans = [
  { plan: "22堂", remaining: 20, unit: "堂", expiryDate: "2027-08-27" },
  { plan: "3堂", remaining: 1, unit: "堂", expiryDate: "2031-01-01" },
];
it("sums only complete same-unit balances and retains availability", () => {
  expect(describePlans(plans, false)).toEqual(["您目前共剩 21堂。","・22堂，剩餘 20堂，2027/08/27 到期","・3堂，剩餘 1堂，2031/01/01 到期"]);
  expect(describePlans(plans, true)).toHaveLength(2);
  expect(describePlans([plans[0], {...plans[1], unit:"次", available:0}],false)).toHaveLength(2);
  expect(describePlans([{...plans[0],available:18}],false).join()).toContain("可用 18堂");
  expect(describePlans([], false)).toEqual([]);
});
it.each(["LINE","MSGR"] as const)("shares permitted follow-ups on %s, except care", channel => {
  const settings = defaultAiButlerSettings();
  settings.capabilities.create_booking = settings.capabilities.reschedule_booking = true;
  const render = (care=false) => storeDialogueInstructions(settings,"測試",channel,true,care);
  for (const question of ["有餘堂邀約","有位問時段","需改期問新時間"]) expect(render()).toContain(question);
  expect(render(true)).not.toContain("有位問時段");
  settings.capabilities.create_booking = settings.capabilities.reschedule_booking = false;
  for (const question of ["有餘堂邀約","有位問時段","需改期問新時間"]) expect(render()).not.toContain(question);
});
it("uses only authorized native typing signals and tolerates network errors", async () => {
  const input = {pageId:"123",recipientId:"456",authorization:"legacy" as const,pageAccessToken:"synthetic"};
  const transport = vi.fn().mockRejectedValue(new Error("offline"));
  vi.stubGlobal("fetch",transport);
  gates.blocked.mockReturnValue(true);
  await messengerTyping(input,true);
  gates.blocked.mockReturnValue(false);
  gates.allowed.mockResolvedValue(false);
  await messengerTyping(input,true);
  expect(transport).not.toHaveBeenCalled();
  gates.allowed.mockResolvedValue(true);
  await messengerTyping(input,true);
  await messengerTyping(input,false);
  expect(transport.mock.calls.map(c=>JSON.parse(c[1].body))).toEqual(["typing_on","typing_off"].map(sender_action=>({recipient:{id:"456"},sender_action})));
});

it("adds one next step for each stage and only offers returned times", () => {
  const q = "第一次體驗要多久？";
  const a = "約 45 分鐘。";
  const first = completeTrialReply(a, q, [], [], true);
  expect(first).toContain("想哪天");
  expect(completeTrialReply(first, q, [], [], true)).toBe(first);
  const prior = [{ speaker: "assistant" as const, text: first }];
  expect(completeTrialReply(a, q, prior, [], true)).toBe(a);
  const slots = "14:00 有空位。";
  expect(completeTrialReply(slots, "明天有空位嗎", prior, ["14:00"], true)).toContain("哪個時段");
  expect(completeTrialReply(slots, "明天有空位嗎", prior, ["16:00"], true)).toBe(slots);
  for (const input of ["明天第一次體驗要多久", "懷孕第一次體驗要多久", "只想了解體驗費用", "體驗要多久，先不用"]) {
    expect(completeTrialReply(a, input, [], [], true)).toBe(a);
  }
});

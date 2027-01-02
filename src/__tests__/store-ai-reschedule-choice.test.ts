import { describe, expect, it, vi } from "vitest";
import type { StoreAiSession } from "@/server/services/store-ai-operation";
import { guardStoreAiRescheduleChoice, offeredWithoutHeldReschedule } from "@/server/services/store-ai-reschedule-choice";

const original = { bookingId: "booking", date: "2026-12-09", time: "01:00", request: "MOVE", confirm: true };
const alternative = { ...original, time: "00:00" };
const tool = (name: string, reply: object = { executed: true }) => ({
  name, description: "", parameters: {}, sourceId: name, run: vi.fn(async () => ({ text: JSON.stringify(reply) })),
});

it("does not turn a vague follow-up into a reschedule, a split move or a notice", async () => {
  const session: StoreAiSession = { turn: 1 };
  const unavailable = tool("reschedule_booking", { executed: false, error: "SLOT_NOT_AVAILABLE" });
  await guardStoreAiRescheduleChoice(unavailable, session, "改到 2026-12-09 01:00").run(original);
  session.turn++;
  for (const [name, input] of [
    ["reschedule_booking", alternative],
    ["move_some_people", alternative],
    ["request_booking_change", { bookingId: "booking", request: "改到 00:00" }],
    ["relay_customer_request", { operations: [{ intent: "RESCHEDULE", ...alternative }] }],
    ["request_human_support", {}],
  ] as const) {
    const candidate = tool(name);
    const result = await guardStoreAiRescheduleChoice(candidate, session, "好，麻煩幫我改").run(input);
    expect(JSON.parse(result.text)).toMatchObject({ error: "RESCHEDULE_SLOT_CHOICE_REQUIRED", bookingChanged: false, managerNotified: false });
    expect(candidate.run).not.toHaveBeenCalled();
  }
});

it("uses the customer's selected slot and preserves the existing exact-preview confirmation", async () => {
  const at = Date.now();
  const session: StoreAiSession = { turn: 2, pendingRescheduleChoice: { bookingId: "booking", at } };
  const candidate = tool("reschedule_booking");
  await guardStoreAiRescheduleChoice(candidate, session, "好，改到 2026-12-09 00:00").run(alternative);
  expect(candidate.run).toHaveBeenCalledWith(alternative);
  candidate.run.mockClear();
  await guardStoreAiRescheduleChoice(candidate, session, "2026-12-09 00:00 還有名額嗎？").run(alternative);
  await guardStoreAiRescheduleChoice(candidate, session, "改到 2026-12-09 00:00 或是 02:00").run(alternative);
  expect(candidate.run).not.toHaveBeenCalled();
  session.pendingBooking = { ...alternative, at, people: 2, kind: "RESCHEDULE", turn: 2 };
  session.turn++;
  await guardStoreAiRescheduleChoice(candidate, session, "好").run(alternative);
  expect(candidate.run).toHaveBeenCalledWith(alternative);
});

it("keeps actions for a different booking and explicit requests for a person available", async () => {
  const session: StoreAiSession = { turn: 2, pendingRescheduleChoice: { bookingId: "booking", at: Date.now() } };
  const other = tool("request_booking_change");
  await guardStoreAiRescheduleChoice(other, session, "另一筆新增兩位同行").run({ bookingId: "other" });
  const human = tool("request_human_support");
  await guardStoreAiRescheduleChoice(human, session, "請幫我轉真人客服").run({});
  expect(other.run).toHaveBeenCalledOnce();
  expect(human.run).toHaveBeenCalledOnce();
});

it("requires a choice after read-only availability produced alternatives", async () => {
  const candidate = tool("request_booking_change");
  const result = await guardStoreAiRescheduleChoice(candidate, { turn: 2 }, "好，麻煩幫我改",
    "01:00 額滿，原預約保留。可改到 00:00 或 02:00，請問您想改到哪個時段？").run({ bookingId: "booking", request: "改到 00:00" });
  expect(JSON.parse(result.text)).toMatchObject({ error: "RESCHEDULE_SLOT_CHOICE_REQUIRED", requestRecorded: false });
  expect(candidate.run).not.toHaveBeenCalled();
});

it("does not relay a move the customer declined, but still relays other needs that contain a refusal", async () => {
  const hold = "先不要再送，現在到底有沒有改成功？";
  const ask = tool("request_booking_change");
  const refused = await guardStoreAiRescheduleChoice(ask, { turn: 1 }, hold).run({ bookingId: "booking", kind: "RESCHEDULE", request: "改到 16:00" });
  expect(JSON.parse(refused.text)).toMatchObject({ error: "CHANGE_NOT_REQUESTED", managerNotified: false });
  expect(ask.run).not.toHaveBeenCalled();
  const move = tool("reschedule_booking");
  const blocked = await guardStoreAiRescheduleChoice(move, { turn: 1 }, hold).run({ ...original, confirm: false });
  expect(JSON.parse(blocked.text)).toMatchObject({ error: "REVIEW_REQUIRED", reason: expect.stringContaining("沒有交給門市") });
  expect(move.run).not.toHaveBeenCalled();
  await guardStoreAiRescheduleChoice(ask, { turn: 1 }, "不要兩位了，改成一位").run({ bookingId: "booking", kind: "PEOPLE", request: "改為一位" });
  await guardStoreAiRescheduleChoice(ask, { turn: 1 }, "請門市幫我改到下週").run({ bookingId: "booking", kind: "RESCHEDULE", request: "改到下週" });
  expect(ask.run).toHaveBeenCalledTimes(2);
});

it("offers only what answers the result in the turn that holds the reschedule just discussed", () => {
  const names = ["get_my_bookings", "get_available_slots", "request_human_support", "reschedule_booking", "move_some_people", "request_booking_change", "report_cannot_attend", "relay_customer_request"];
  const offer = (message: string, previous: string) => offeredWithoutHeldReschedule(names.map((name) => ({ name })), message, previous).map((t) => t.name);
  const previous = "改期請求已送出，但目前未取得成功回執。", hold = "先不要再送，現在到底有沒有改成功？";
  expect(offer(hold, previous)).toEqual(["get_my_bookings", "request_human_support", "report_cannot_attend"]);
  expect(offer("不要改 16:00，17:00 有位嗎？", previous)).toContain("get_available_slots");
  expect(offer("改到 17:00 可以嗎？", previous)).toEqual(names);
  expect(offer("不要兩位了，改成一位", "您的預約是兩位。")).toEqual(names);
});

describe("the model reads the wording; the server checks the facts", () => {
  const say = async (message: string, args: object = {}, session: StoreAiSession = { turn: 3 }, reply: object = { executed: true }) => {
    const candidate = tool("reschedule_booking", reply);
    const input = { bookingId: "booking", date: "2027-01-03", time: "16:00", request: "MOVE", confirm: true, ...args };
    const result = JSON.parse((await guardStoreAiRescheduleChoice(candidate, session, message).run(input)).text);
    return { result, sent: (candidate.run.mock.calls as unknown[][])[0]?.[0] as { confirm: boolean } | undefined };
  };

  it("moves at once on a plain change instruction that names the time", async () =>
    expect((await say("改到 1/3 16:00")).sent).toMatchObject({ confirm: true }));

  // The last one is a status question the model misread as a move: at most a preview, never a write.
  it.each(["請把我的預約移到 2027-01-03 16:00", "幫我換成 1/3 下午四點", "1/3 16:00 好了，麻煩調一下", "原本 14:00 的挪到 16:00", "請確認 16:00 那筆改期的進度",
    "改到週六同一個時間", "跟上次一樣就好，幫我換", "可以移到 1/3 16:00 嗎？", "移到 16:00 或是 17:00"])(
    "understands any other wording, but previews and asks first: %s", async message => {
      const { result, sent } = await say(message, {}, { turn: 3 }, { executed: false, preview: true });
      expect(sent).toMatchObject({ confirm: false });
      expect(result).toMatchObject({ executed: false, needsCustomerConfirmation: true });
    });

  it.each([["現在改到 16:00 了嗎", "ASK"], ["16:00 先讓我想想", "HOLD"], ["移到 16:00", undefined], ["不要改到 16:00", "MOVE"], ["先別改，16:00 有點趕", "MOVE"]])(
    "never touches the booking for %s (%s)", async (message, request) => {
      const { result, sent } = await say(message, { request });
      expect(sent).toBeUndefined();
      expect(result).toMatchObject({ error: "REVIEW_REQUIRED", bookingChanged: false });
    });

  it("accepts the same exact preview confirmed in any wording, never another slot", async () => {
    const session = (): StoreAiSession => ({ turn: 3, pendingBooking: { bookingId: "booking", date: "2027-01-03", time: "16:00", people: 2, kind: "RESCHEDULE", turn: 2, at: Date.now() } });
    for (const message of ["沒問題，就這樣安排", "沒錯，就麻煩你了", "對，改到 1/3 下午4點"])
      expect((await say(message, { request: "AGREE" }, session())).sent).toMatchObject({ confirm: true });
    expect((await say("沒問題，就這樣安排", { request: "AGREE", time: "17:00" }, session())).sent).toMatchObject({ confirm: false });
    expect((await say("先不要改", {}, session())).sent).toBeUndefined();
  });

  // The model repeats the previewed 1/3 16:00 although the customer now wants something else.
  it.each(["改到 2027-01-03 17:00", "那 17:00 好了", "改到下午五點", "改到 1/4 16:00", "1/4 比較好", "4號好了", "1月4日下午四點", "移到後天"])(
    "never writes the earlier preview when the customer corrects it: %s", async message => {
      const session = (): StoreAiSession => ({ turn: 3, pendingBooking: { bookingId: "booking", date: "2027-01-03", time: "16:00", people: 2, kind: "RESCHEDULE", turn: 2, at: Date.now() } });
      expect((await say(message, {}, session())).sent?.confirm).not.toBe(true);
      if (message !== "移到後天") expect((await say(message, { request: "AGREE" }, session())).sent?.confirm).not.toBe(true);
    });

  it("asks first when the written date is not the one being moved to", async () =>
    expect((await say("改到 1/4 16:00")).sent).toMatchObject({ confirm: false }));

  it("after a full slot, previews the customer's own alternative and still refuses a vague reply or a list", async () => {
    const session = (): StoreAiSession => ({ turn: 3, pendingRescheduleChoice: { bookingId: "booking", at: Date.now() } });
    expect((await say("那移到下午四點", {}, session())).sent).toMatchObject({ confirm: false });
    expect((await say("改到 2027-01-03 16:00", {}, session())).sent).toMatchObject({ confirm: true });
    for (const message of ["好，麻煩幫我改", "16:00、17:00 都可以", "移到 17:00"]) {
      const { result, sent } = await say(message, {}, session());
      expect(sent).toBeUndefined();
      expect(result.error).toBe("RESCHEDULE_SLOT_CHOICE_REQUIRED");
    }
  });
});

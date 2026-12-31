import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { relayReview, storeEventsAfterReview } from "./messenger-review-relay";

const key = "fixture";
const id = "1480746798455714";
const sender = "9000000000002";
const mac = (value: string) => createHmac("sha256", key).update(value).digest("hex");
const owner = mac("review-owner:" + id + "/" + sender);
const call = vi.fn(async (_url: string, _init: RequestInit) => new Response(null, {status: 204}));
const event = () => ({ sender: { id: sender }, recipient: { id }, timestamp: Date.now(),
  message: { mid: "test", text: "測試 蒸管家明天下午有哪些空位？" } });
beforeEach(() => {
  vi.stubGlobal("fetch", call);
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("MESSENGER_REVIEW_WINDOW", Date.now() + 600000 + ":" + owner);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); call.mockClear(); });

it("leaves unrelated pages alone", async () => {
  expect(await relayReview({ id: "536890669508668", messaging: [event()] }, key)).toBe(false);
  expect(call).not.toHaveBeenCalled();
});
it("defaults off and expires", async () => {
  for (const cfg of ["", "bad", Date.now() - 1 + ":" + owner, Date.now() + 3600000 + ":" + owner]) {
    vi.stubEnv("MESSENGER_REVIEW_WINDOW", cfg);
    expect(await relayReview({ id, messaging: [event()] }, key)).toBe(false);
  }
  expect(call).not.toHaveBeenCalled();
});
it("passes through mixed batches, strangers, echoes, stale or unrelated input", async () => {
  const e = event();
  for (const messaging of [[e,e], [{...e,sender:{id:"9000000000003"}}],
    [{...e,recipient:{id:"123456"}}], [{...e,timestamp:0}],
    [{...e,message:{...e.message,is_echo:true}}], [{...e,message:{...e.message,text:"hello"}}]]) {
    expect(await relayReview({id,messaging},key)).toBe(false);
  }
  expect(call).not.toHaveBeenCalled();
});
it("sends only a signed minimal review event", async () => {
  const e = {...event(), referral: "private"};
  expect(await relayReview({id,messaging:[e]},key)).toBe(true);
  expect(call).toHaveBeenCalledTimes(1);
  const [url, init] = call.mock.calls[0];
  expect(url).toBe("https://steamfoot-meta-review.vercel.app/api/messenger/webhook");
  expect(init.redirect).toBe("error");
  expect(init.body).not.toContain("private");
  expect(init.headers).toMatchObject({"x-review-proof":mac("relay-v1:" + init.body)});
});

it("keeps ordinary messages in order when the owner test shares a batch", async () => {
  const other = { ...event(), sender: { id: "9000000000003" } };
  const normal = { ...event(), message: { mid: "normal", text: "hello" } };
  const messaging = [other, event(), normal];
  expect(await storeEventsAfterReview({ id, messaging }, key)).toEqual([other, normal]);
  expect(call).toHaveBeenCalledTimes(1);
  expect(messaging).toHaveLength(3);
});
it("never routes a failed owner test to store automation", async () => {
  call.mockRejectedValueOnce(new Error("unreachable"));
  const normal = { ...event(), message: { mid: "normal", text: "hello" } };
  expect(await storeEventsAfterReview({ id, messaging: [event(), normal] }, key)).toEqual([normal]);
});
it("leaves other pages and disabled review traffic untouched", async () => {
  const messaging = [event()];
  expect(await storeEventsAfterReview({ id: "123456", messaging }, key)).toBe(messaging);
  vi.stubEnv("MESSENGER_REVIEW_WINDOW", "");
  expect(await storeEventsAfterReview({ id, messaging }, key)).toBe(messaging);
  expect(call).not.toHaveBeenCalled();
});

it("limits pairing to the challenge and sends no recipient, message or raw code", async () => {
  const text = "蒸管家本人配對 " + "a".repeat(32);
  const challenge = "pair-" + createHash("sha256").update(text).digest("hex");
  const paired = { ...event(), message: { mid: "private-event", text } };
  vi.stubEnv("MESSENGER_REVIEW_WINDOW", Date.now() + 900000 + ":" + challenge);
  expect(await relayReview({ id, messaging: [paired] }, key)).toBe(false);
  vi.stubEnv("MESSENGER_REVIEW_WINDOW", Date.now() + 300000 + ":" + challenge);
  const wrong = { ...paired, message: { mid: "x", text: text.slice(0, -1) + "b" } };
  const original = event();
  expect(await storeEventsAfterReview({id, messaging:[wrong, paired, original]}, key)).toEqual([wrong, original]);
  expect(call).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(call.mock.calls[0][1].body))).toEqual({
    page: id, fingerprint: owner, timestamp: paired.timestamp, challenge,
  });
});

it("selects only the dedicated test Page and the paired conversation", async () => {
  const page = "1618814324642473";
  const paired = { ...event(), recipient: { id: page } };
  const other = { ...paired, sender: { id: "9000000000003" } };
  const messaging = [other, paired];
  const fingerprint = mac("review-owner:" + page + "/" + sender);
  vi.stubEnv("MESSENGER_REVIEW_WINDOW", Date.now() + 600000 + ":" + fingerprint);
  for (const value of ["", "536890669508668", page + "0"]) {
    vi.stubEnv("MESSENGER_REVIEW_TEST_PAGE", value);
    expect(await storeEventsAfterReview({ id: page, messaging }, key)).toBe(messaging);
  }
  vi.stubEnv("MESSENGER_REVIEW_TEST_PAGE", page);
  const original = [event()];
  expect(await storeEventsAfterReview({ id, messaging: original }, key)).toBe(original);
  expect(call).not.toHaveBeenCalled();
  expect(await storeEventsAfterReview({ id: page, messaging }, key)).toEqual([other]);
  expect(call).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(call.mock.calls[0][1].body)).page).toBe(page);
});


it("routes a signed session only for the assigned test Page and paired sender", async () => {
  const page = "1618814324642473";
  const e = event();
  e.recipient.id = page;
  const marker = (Date.now() + 1200000) + "." + "b".repeat(24);
  const tag = mac("review-session:" + page + ":" + marker).slice(0, 32);
  const original = e.message.text;
  e.message.text += " " + marker + "." + tag;
  const paired = mac("review-owner:" + page + "/" + sender);
  vi.stubEnv("MESSENGER_REVIEW_TEST_PAGE", page);
  vi.stubEnv("MESSENGER_REVIEW_WINDOW", "review:" + (Date.now() + 367 * 86400000) + ":" + paired);
  const normal = {...e, message: {mid: "another", text: original}};
  const other = {...e, sender: {id: "9000000000011"}};
  const invalid = {...e, message: {mid: "invalid", text: e.message.text + "0"}};
  const old = String(Date.now() - 1000) + "." + "b".repeat(24);
  const stale = {...e, message: {mid: "expired", text: original + " " + old + "." +
    mac("review-session:" + page + ":" + old).slice(0, 32)}};
  const unrelated = [normal, other, invalid, stale];
  expect(await storeEventsAfterReview({id, messaging: [event()]}, key)).toHaveLength(1);
  expect(await storeEventsAfterReview({id: page, messaging: [...unrelated, e]}, key)).toEqual(unrelated);
  expect(call).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(call.mock.calls[0][1].body))).toMatchObject({page, sender, text: original, sid: "b".repeat(24)});
  call.mockResolvedValueOnce(new Response(null, {status: 409}));
  expect(await storeEventsAfterReview({id: page, messaging: [e]}, key)).toEqual([e]);
});

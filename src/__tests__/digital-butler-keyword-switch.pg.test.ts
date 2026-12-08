// Isolated acceptance on a disposable full-schema PostgreSQL: a store's simple keyword reply (a LINE 自動回覆 flow)
// answers its keyword once, even while another guidance flow waits for the customer, without touching what that
// flow or the store already recorded (answers, leads, bookings).
// Run: STORE_AI_WORK_PG_TESTS=1 DATABASE_URL=... npx vitest run src/__tests__/digital-butler-keyword-switch.pg.test.ts
import { afterAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined, revalidateTag: () => undefined }));

const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";
process.env.DIGITAL_BUTLER_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64url");
const { prisma } = await import("@/lib/db");
const { DigitalButlerRuntime } = await import("@/server/services/digital-butler-runtime");
const { hashDigitalButlerSensitiveValue } = await import("@/lib/digital-butler-crypto");
const { parseTaiwanDateToDbDate, toLocalDateStr } = await import("@/lib/date-utils");

const STORE = "kw-store";
const SENDER = "U" + "1".repeat(32);
const RULE_TEXT = "案例整理：https://example.invalid/cases";

async function publish(id: string, keyword: string, steps: { stepKey: string; type: "TEXT" | "SINGLE_CHOICE" | "FREE_TEXT" | "COMPLETE_FLOW"; config: object; required?: boolean }[]) {
  await prisma.storeDigitalButlerFlow.create({ data: { id, storeId: STORE, name: id, status: "PUBLISHED", enabled: true } });
  await prisma.digitalButlerFlowVersion.create({ data: { id: `${id}-v1`, storeId: STORE, flowId: id, version: 1, publishedAt: new Date(),
    definition: { trigger: { keywords: [keyword] }, steps } } });
  await prisma.digitalButlerStep.createMany({ data: steps.map((step, position) => ({ id: `${id}-${step.stepKey}`, storeId: STORE,
    flowVersionId: `${id}-v1`, stepKey: step.stepKey, position, type: step.type, config: step.config, required: step.required ?? false })) });
  await prisma.storeDigitalButlerFlow.update({ where: { id }, data: { currentPublishedVersionId: `${id}-v1` } });
}

async function seed() {
  await prisma.$executeRawUnsafe(`TRUNCATE "Store" CASCADE`);
  await prisma.$executeRawUnsafe(`TRUNCATE "User" CASCADE`);
  await prisma.store.create({ data: { id: STORE, slug: STORE, name: "關鍵字驗收店", industryModule: "STEAMFOOT", plan: "GROWTH", digitalButlerEnabled: true } });
  await prisma.storeFeatureEntitlement.create({ data: { storeId: STORE, featureKey: "digital_butler", status: "ENABLED" } });
  await prisma.user.create({ data: { id: "owner-u", email: "owner@example.invalid", name: "店長", role: "OWNER" } });
  await prisma.staff.create({ data: { id: "staff-1", userId: "owner-u", storeId: STORE, displayName: "店長", isOwner: true } });
  await prisma.customer.create({ data: { id: "cust-a", storeId: STORE, name: "王小明", phone: "0900000001" } });
  await prisma.booking.create({ data: { id: "bk-1", customerId: "cust-a", storeId: STORE, revenueStaffId: "staff-1",
    bookingDate: parseTaiwanDateToDbDate(toLocalDateStr()), slotTime: "18:00", bookingStatus: "CONFIRMED" } });
  // A guidance flow that stops at a menu and then a free-text question.
  await publish("flow-guide", "了解服務", [
    { stepKey: "menu", type: "SINGLE_CHOICE", required: true, config: { text: "請選擇：", options: [
      { label: "服務流程", value: "服務流程", nextStepKey: "inquiry" }, { label: "其他", value: "其他", nextStepKey: "inquiry" }] } },
    { stepKey: "inquiry", type: "FREE_TEXT", required: true, config: { text: "想詢問什麼呢？", nextStepKey: "done" } },
    { stepKey: "done", type: "COMPLETE_FLOW", config: {} },
  ]);
  // The keyword reply moved from the LINE Official Account Manager: a text with a link, then complete.
  await publish("flow-rule", "六色汗案例", [
    { stepKey: "reply", type: "TEXT", config: { text: RULE_TEXT } },
    { stepKey: "complete", type: "COMPLETE_FLOW", config: {} },
  ]);
}

let n = 0;
const send = (text: string, webhookEventId = `kw-evt-${++n}`) => new DigitalButlerRuntime().handleText({ storeId: STORE, provider: "LINE",
  channelAccountId: "dest", senderId: SENDER, text, webhookEventId, messageId: `kw-msg-${n}`, occurredAt: new Date() });
const conversations = () => prisma.digitalButlerConversation.findMany({ where: { storeId: STORE }, orderBy: { createdAt: "asc" },
  select: { flowId: true, status: true } });

beforeEach(async () => { if (enabled) await seed(); });
afterAll(async () => { if (enabled) await prisma.$disconnect(); });

it.skipIf(!enabled)("answers the keyword once while a guidance flow waits, keeping every saved record", async () => {
  expect((await send("了解服務")).outcome).toBe("WAITING_INPUT");
  expect((await send("服務流程")).outcome).toBe("WAITING_INPUT"); // the menu answer is saved; now at the free-text question
  const saved = await prisma.digitalButlerAnswer.count({ where: { storeId: STORE } });
  expect(saved).toBe(1);

  const result = await send("六色汗案例");
  expect(result).toMatchObject({ handled: true, outcome: "COMPLETED", messages: [{ type: "text", text: RULE_TEXT }] });
  expect(await conversations()).toEqual([{ flowId: "flow-guide", status: "CANCELLED" }, { flowId: "flow-rule", status: "COMPLETED" }]);
  // The keyword was not taken as the free-text answer; the earlier answer and the booking are untouched.
  expect(await prisma.digitalButlerAnswer.count({ where: { storeId: STORE } })).toBe(saved);
  expect(await prisma.booking.findUnique({ where: { id: "bk-1" }, select: { bookingStatus: true } })).toEqual({ bookingStatus: "CONFIRMED" });
  expect(await prisma.digitalButlerLead.count({ where: { storeId: STORE } })).toBe(0);

  // Afterwards the customer's own question is no flow's: it goes on to the store AI as before.
  expect((await send("明天還有空位嗎")).outcome).toBe("NO_MATCH");
});

it.skipIf(!enabled)("a redelivered event is not answered twice and a lead already recorded stays", async () => {
  expect((await send("了解服務")).outcome).toBe("WAITING_INPUT");
  const conversation = await prisma.digitalButlerConversation.findFirstOrThrow({ where: { storeId: STORE } });
  await prisma.digitalButlerLead.create({ data: { storeId: STORE, flowId: "flow-guide", conversationId: conversation.id,
    completionActionKey: "earlier", submittedAnswers: { menu: "其他" } } });

  expect((await send("六色汗案例", "kw-evt-same")).outcome).toBe("COMPLETED");
  expect((await send("六色汗案例", "kw-evt-same")).outcome).toBe("DUPLICATE");
  expect(await conversations()).toEqual([{ flowId: "flow-guide", status: "CANCELLED" }, { flowId: "flow-rule", status: "COMPLETED" }]);
  expect(await prisma.digitalButlerLead.findMany({ where: { storeId: STORE }, select: { status: true, completionActionKey: true } }))
    .toEqual([{ status: "NEW", completionActionKey: "earlier" }]);
  // The sender is stored only as a keyed hash.
  expect(conversation.senderIdHash).toBe(hashDigitalButlerSensitiveValue(SENDER));
});

it.skipIf(!enabled)("without any waiting flow the keyword is answered by its own flow, and a menu choice is never a keyword", async () => {
  expect((await send("六色汗案例")).messages).toEqual([{ type: "text", text: RULE_TEXT }]);
  expect((await send("了解服務")).outcome).toBe("WAITING_INPUT");
  // 「其他」 is this menu's choice; it is never looked up as another flow's keyword.
  expect((await send("其他")).outcome).toBe("WAITING_INPUT");
  expect((await conversations()).map((c) => c.status)).toEqual(["COMPLETED", "WAITING_INPUT"]);
});

it.skipIf(!enabled)("a paused keyword flow does not answer, so the message stays with the waiting flow", async () => {
  await prisma.storeDigitalButlerFlow.update({ where: { id: "flow-rule" }, data: { enabled: false } });
  expect((await send("了解服務")).outcome).toBe("WAITING_INPUT");
  expect((await send("六色汗案例")).outcome).not.toBe("COMPLETED");
  expect((await conversations()).map((c) => c.flowId)).toEqual(["flow-guide"]);
});

// 六色汗案例 single-rule acceptance (2026-12-08, user authorized, isolated only). The rule's wording and five links are
// placeholders until the LINE Official Account Manager screenshots arrive; what is accepted is that each path is
// answered exactly once, by the rule alone. A rich-menu tap that sends text is the same LINE text event as typing it.
const SIX_LINKS = [1, 2, 3, 4, 5].map((i) => `https://example.invalid/six-color-sweat/${i}`);
const SIX_TEXT = ["【六色汗案例】（原文待截圖替換）", ...SIX_LINKS].join("\n");

async function publishSixColorRule() {
  await prisma.storeDigitalButlerFlow.deleteMany({ where: { id: "flow-rule" } });
  await publish("flow-six", "六色汗案例", [
    { stepKey: "reply", type: "TEXT", config: { text: SIX_TEXT } },
    { stepKey: "complete", type: "COMPLETE_FLOW", config: {} },
  ]);
  // The store's real guidance flow shape: a main menu (blank prompt), then a free-text question with a contact form.
  await publish("flow-real", "我想了解蒸足", [
    { stepKey: "menu", type: "SINGLE_CHOICE", required: true, config: { text: "​", options: [
      { label: "蒸足如何進行", value: "蒸足如何進行", nextStepKey: "process" }, { label: "其他問題", value: "其他問題", nextStepKey: "question" }] } },
    { stepKey: "process", type: "TEXT", config: { text: "蒸足流程說明", nextStepKey: "menu" } },
    { stepKey: "question", type: "FREE_TEXT", required: true, config: { text: "請簡單告訴我們您想詢問的內容", maxLength: 500, nextStepKey: "done" } },
    { stepKey: "done", type: "COMPLETE_FLOW", config: {} },
  ]);
}

const deferToAi = vi.fn(async () => true); // the store AI would serve: it must never be asked for the rule keyword
let six = 0;
const sendSix = (text: string, webhookEventId = `six-evt-${++six}`) => new DigitalButlerRuntime().handleText({ storeId: STORE, provider: "LINE",
  channelAccountId: "dest", senderId: SENDER, text, webhookEventId, messageId: `six-msg-${six}`, occurredAt: new Date(), deferToAi });
const ruleReply = { handled: true, outcome: "COMPLETED", messages: [{ type: "text", text: SIX_TEXT }] };

it.skipIf(!enabled)("六色汗案例: menu tap or typed, answered once each by the rule with all five links, never handed to the AI", async () => {
  await publishSixColorRule();
  deferToAi.mockClear();
  const menuTap = await sendSix("六色汗案例", "six-menu-tap");
  expect(menuTap).toMatchObject(ruleReply);
  expect(menuTap.messages).toHaveLength(1);
  for (const link of SIX_LINKS) expect(JSON.stringify(menuTap.messages)).toContain(link);
  // LINE redelivers the same event: no second reply.
  expect((await sendSix("六色汗案例", "six-menu-tap")).outcome).toBe("DUPLICATE");
  // The customer types the same words later: one reply for that message.
  expect(await sendSix("六色汗案例")).toMatchObject(ruleReply);
  // Only the complete keyword is the rule; part of it stays the customer's own question (goes on to the AI).
  expect((await sendSix("六色汗")).outcome).toBe("NO_MATCH");
  expect(deferToAi).not.toHaveBeenCalled();
});

it.skipIf(!enabled)("六色汗案例 while the store's guidance flow waits (menu or free-text): one rule reply, nothing saved as an answer", async () => {
  await publishSixColorRule();
  deferToAi.mockClear();
  // Waiting at the main menu.
  expect((await sendSix("我想了解蒸足")).outcome).toBe("WAITING_INPUT");
  expect(await sendSix("六色汗案例")).toMatchObject(ruleReply);
  // Waiting at the free-text question.
  expect((await sendSix("我想了解蒸足")).outcome).toBe("WAITING_INPUT");
  expect((await sendSix("其他問題")).outcome).toBe("WAITING_INPUT");
  const answers = await prisma.digitalButlerAnswer.count({ where: { storeId: STORE } });
  expect(await sendSix("六色汗案例")).toMatchObject(ruleReply);
  expect(await prisma.digitalButlerAnswer.count({ where: { storeId: STORE } })).toBe(answers);
  expect(await prisma.digitalButlerLead.count({ where: { storeId: STORE } })).toBe(0);
  expect(await prisma.booking.findUnique({ where: { id: "bk-1" }, select: { bookingStatus: true } })).toEqual({ bookingStatus: "CONFIRMED" });
  expect((await conversations()).map((c) => `${c.flowId}:${c.status}`)).toEqual(
    ["flow-real:CANCELLED", "flow-six:COMPLETED", "flow-real:CANCELLED", "flow-six:COMPLETED"]);
  expect(deferToAi).not.toHaveBeenCalled();
});

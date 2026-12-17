import { describePlans, nextStep } from "./store-ai-next-step";
import "server-only";
import { z } from "zod";
import type { MessengerMessage } from "@/lib/messenger";
import type { AiDialogueTool } from "./brand-ai-provider";
import { memberLoginLink, messengerSession, type Channel } from "./messenger-member-session";
import { authorizedStore } from "./shared-query-auth";

const field = z.string().trim().min(1).max(100).nullable();
const actions = ["plans", "bookings", "create", "cancel", "reschedule"] as const;
const intent = z
  .object({
    action: z.enum(actions),
    date: field,
    time: field,
    originalDate: field,
    originalTime: field,
    people: z.number().int().min(1).max(4).nullable(),
    className: field,
    serviceName: field,
    technicianName: field,
    plan: field,
  })
  .strict();
const properties = Object.fromEntries(
  Object.keys(intent.shape).map((k) => [
    k,
    k === "action" ? { type: "string", enum: actions } : { type: [k === "people" ? "integer" : "string", "null"] },
  ]),
);
const expired = { text: "授權或確認已失效，請重新提出需求。尚未確認的預約不會自動送出。" };
const check = { text: "目前無法確認結果，請先到會員專區核對預約，避免重複送出。" };
const unavailable = { text: "目前無法辦理，請到會員專區查看或聯繫門市。" };
const titles = { create: "新增預約", cancel: "取消或請假", reschedule: "改期" };
const prefix = "SF4:";
type Session = NonNullable<Awaited<ReturnType<typeof messengerSession>>>;

async function api(c: Channel, session: Session, view: "plans" | "bookings" | null, body?: object) {
  const raw = view ? process.env.MESSENGER_MEMBER_READ_KEY : process.env.MESSENGER_MEMBER_WRITE_KEY;
  const grants = view ? process.env.STEAMFOOT_MEMBER_QUERY_GRANTS : process.env.STEAMFOOT_BOOKING_GRANTS;
  if (!raw || !grants) return null;
  const request = new Request("https://internal.invalid/api/v1/" + (view ? "member?view=" + view : "bookings"), {
    method: view ? "GET" : "POST",
    headers: { authorization: "Bearer " + raw, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (authorizedStore(request, grants) !== c.storeId) return null;
  const handler = view
    ? (await import("@/app/api/v1/member/route")).GET
    : (await import("@/app/api/v1/bookings/route")).POST;
  const response = await session.asMember(() => handler(request));
  return { status: response.status, data: await response.json() };
}

function operation(i: z.infer<typeof intent>) {
  const from = { date: i.originalDate, time: i.originalTime },
    to = { date: i.date, time: i.time };
  if (i.action === "cancel") return { action: i.action, from };
  if (i.action === "reschedule") return { action: i.action, from, to };
  return {
    action: i.action,
    to,
    people: i.people ?? 1,
    className: i.className ?? undefined,
    serviceName: i.serviceName ?? undefined,
    technicianName: i.technicianName ?? undefined,
    plan: i.plan ?? undefined,
  };
}

async function render(c: Channel, input: unknown, invite: boolean): Promise<MessengerMessage> {
  const i = intent.safeParse(input);
  if (!i.success) return unavailable;
  const current = await messengerSession(c);
  if (!current) {
    const url = await memberLoginLink(c);
    return url ? { attachment: { type: "template", payload: {
      template_type: "button", text: "請在 5 分鐘內用 LINE 驗證並綁定會員，再回來傳一次需求。請勿轉傳。",
      buttons: [{ type: "web_url", title: "驗證會員身分", url }],
    } } } : unavailable;
  }
  const stillConnected = async () => (await messengerSession(c))?.data.sessionId === current.data.sessionId;
  const action = i.data.action;
  if (action === "plans" || action === "bookings") {
    const res = await api(c, current, action);
    if (!res || res.status !== 200 || !(await stillConnected())) return unavailable;
    const rows: string[] =
      action === "plans"
        ? describePlans(res.data.plans, res.data.limited)
        : res.data.bookings.map((b: Record<string, string | number>) =>
            [b.date, b.time, b.className ?? b.service, b.people ? b.people + " 人" : ""].filter(Boolean).join(" "),
          );
    const caps = current.capabilities;
    if (invite && !res.data.limited && (current.data.pending?.expires ?? 0) <= Date.now() && rows.length) {
      if (action === "plans" && caps.create_booking && caps.availability && caps.own_bookings &&
          res.data.plans.some((p: { available?: number; remaining: number }) => (p.available ?? p.remaining) > 0))
        rows.push("\n" + nextStep.create);
      if (action === "bookings" && caps.reschedule_booking && caps.availability)
        rows.push("\n" + nextStep.adjust);
    }
    if (res.data.limited) rows.push("完整資料請到會員專區查看。");
    return {
      text: rows.length
        ? rows.join("\n").slice(0, 1800)
        : action === "plans"
          ? "目前沒有有效方案。"
          : "查詢範圍內沒有待赴約的預約。",
    };
  }
  const op = operation(i.data);
  const res = await api(c, current, null, { operation: op });
  if (!res || !(await stillConnected())) return unavailable;
  const { data } = res;
  if (data.error === "PLAN_CHOICE_NEEDED") return { text: "請選擇要用的方案：" + data.plans.join("、") };
  if (data.error === "SLOT_NOT_AVAILABLE") return { text: "這個時段無法預約，請選別的時間。" };
  if (res.status !== 200 || data.executed !== false || !data.confirmation) return unavailable;
  const d = data.details;
  const lines = [
    titles[action],
    d.from ? d.from.date + " " + d.from.time + " → " + d.to.date + " " + d.to.time : d.date + " " + d.time,
    d.className,
    d.service,
    d.technician,
    d.people ? d.people + " 人" : "",
    d.plan,
    d.price,
    d.payment,
    d.usage,
    d.outcome,
    d.leaveRule,
    d.consequence,
    "尚未送出。請於 5 分鐘內確認，或按放棄。",
  ]
    .filter(Boolean)
    .join("\n");
  if (lines.length > 1800) return unavailable;
  const button = current.random();
  if (
    !(await current.update({
      button,
      operation: op,
      confirmation: data.confirmation,
      expires: Date.parse(data.expiresAt),
    }))
  )
    return expired;
  return {
    text: lines,
    quick_replies: [
      { content_type: "text", title: "確認" + titles[action], payload: prefix + "yes:" + button },
      { content_type: "text", title: "放棄", payload: prefix + "no:" + button },
    ],
  };
}

// The model may request one lookup or preview. It never receives the private result or a confirmation token.
export function messengerMemberTool() {
  let requested: unknown;
  const tool: AiDialogueTool = {
    name: "messenger_member_service",
    sourceId: "tool-messenger-member",
    kind: "operation",
    description:
      "本人方案 plans、本人預約 bookings、新增 create、取消 cancel 或改期 reschedule。原時段 originalDate/originalTime，新時段 date/time。台灣 YYYY-MM-DD 及 HH:mm。僅用顧客明說的資料，缺日期或時間先問。無關欄位填 null。只安排安全回覆，不能宣告完成。",
    parameters: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) },
    run: async (args) => {
      requested ??= args;
      return { text: JSON.stringify({ executed: false, privateReply: true }) };
    },
  };
  return { tool, response: async (c: Channel, invite = false) => (requested ? render(c, requested, invite) : null) };
}

// Only the signature-checked quick_reply branch may reach this function.
export async function messengerMemberButton(
  c: Channel,
  payload: string,
  allowed: () => Promise<boolean>,
): Promise<MessengerMessage> {
  const match = /^SF4:(yes|no):([a-zA-Z0-9_-]{43})$/.exec(payload);
  if (!match || !(await allowed())) return expired;
  const current = await messengerSession(c);
  const pending = current?.data.pending;
  if (!current || !pending || pending.button !== match[2] || pending.expires <= Date.now() || !(await current.update()))
    return expired;
  if (match[1] === "no") return { text: "已放棄，預約沒有變更。" };
  if (!(await allowed()) || (await messengerSession(c))?.data.sessionId !== current.data.sessionId) return expired;
  const res = await api(c, current, null, { operation: pending.operation, confirmation: pending.confirmation }).catch(
    () => null,
  );
  if (!res || res.status >= 500) return check;
  if (res.data.executed !== true) return { text: "未能完成，請重新查詢預約及可用時段。" };
  const action = pending.operation.action;
  return {
    text:
      action === "create"
        ? "預約已成立。"
        : action === "reschedule"
          ? "已完成改期。"
          : res.data.details?.action === "LEAVE"
            ? "已完成請假。"
            : "已取消預約。",
  };
}

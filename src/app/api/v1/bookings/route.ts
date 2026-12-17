import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, isAnalysisDate, toLocalDateStr } from "@/lib/date-utils";
import { authorizedStore, reply } from "@/server/services/shared-query-auth";
import { sharedMemberAccess } from "@/server/services/shared-member-access";
import { storeAiCustomerTools, type StoreAiSession } from "@/server/services/store-ai-customer-tools";
import { storeAiBookingTools } from "@/server/services/store-ai-booking-tools";
import { storeAiCourseCustomerTools } from "@/server/services/store-ai-course-tools";
import { storeAiBeautyCustomerTools } from "@/server/services/store-ai-beauty-tools";

const label = z.string().trim().min(1).max(100);
const slot = z.object({ date: z.string().refine(isAnalysisDate), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }).strict();
const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), to: slot, people: z.number().int().min(1).max(4).default(1),
    className: label.optional(), serviceName: label.optional(), technicianName: label.optional(), plan: label.optional() }).strict(),
  z.object({ action: z.literal("cancel"), from: slot }).strict(),
  z.object({ action: z.literal("reschedule"), from: slot, to: slot }).strict(),
]);
const body = z.object({ operation: command, confirmation: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional() }).strict();
const actions = { create: "book_appointment", cancel: "report_cannot_attend", reschedule: "reschedule_booking" };
const lookups = { steamfoot: "get_my_bookings", course: "get_my_course_bookings", beauty: "get_my_beauty_bookings" };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const reject = (error: string, status = 409) => reply(status, { error });
const invalid = () => reject("INVALID_REQUEST", 400);
const denied = () => reject("NOT_AVAILABLE", 403);
const stale = () => reject("REVIEW_REQUIRED");
const unknown = () => reject("CHECK_BOOKINGS_BEFORE_RETRY", 503);
const summary = z.object({
  date: z.string().optional(), time: z.string().optional(), from: slot.strip().optional(), to: slot.strip().optional(),
  people: z.number().optional(), className: z.string().optional(), plan: z.string().optional(),
  service: z.string().optional(), technician: z.string().optional(), price: z.string().optional(),
  payment: z.string().optional(), usage: z.string().optional(), outcome: z.string().optional(),
  action: z.string().optional(), consequence: z.string().optional(), leaveRule: z.string().optional(),
});

export async function POST(request: Request) {
  const config = process.env.STEAMFOOT_BOOKING_GRANTS;
  if (!config) return reject("NOT_ENABLED", 404);
  try {
    const storeId = authorizedStore(request, config);
    if (!storeId) return reject("UNAUTHORIZED", 401);
    if (new URL(request.url).search || request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return invalid();
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return invalid();
    const { operation: op, confirmation } = parsed.data;
    const today = toLocalDateStr();
    if ("to" in op && (op.to.date < today || op.to.date > addTaiwanDuration(today, 62, "DAY"))) return invalid();
    const access = await sharedMemberAccess(storeId);
    if (!access) return denied();
    const { moduleId, member, settings, userId } = access;
    const caps = settings.capabilities;
    if (!caps.own_bookings || !caps[op.action === "create" ? "create_booking" : op.action === "cancel" ? "cancel_booking" : "reschedule_booking"]) return denied();
    if (op.action === "reschedule" && !caps.availability) return denied();
    if (op.action === "create") {
      if (!caps.own_entitlements || !caps.availability) return denied();
      if ((moduleId !== "steamfoot" && op.people !== 1) || (moduleId === "steamfoot" && op.plan)
        || (moduleId !== "course" && op.className) || (moduleId === "beauty" ? !op.serviceName : op.serviceName || op.technicianName)) return invalid();
    }
    const scope = hash([storeId, member.customerId]);
    const requestHash = hash([userId, moduleId, request.headers.get("authorization"), op]);
    const records = prisma.sharedBookingConfirmation;
    const current = await records.findUnique({ where: { scope } });
    if (confirmation) {
      if (!current || current.requestHash !== requestHash || current.tokenHash !== hash(confirmation)) return stale();
      if (current.state === "DONE") return reply(200, { executed: true, replay: true, action: op.action });
      if (current.state !== "READY") return unknown();
      if (current.expiresAt.getTime() <= Date.now()) return stale();
    } else if (current?.state === "RUNNING") return unknown();

    const session: StoreAiSession = { turn: 1, requirePreview: true };
    const input = { storeId, storeSlug: member.storeSlug, settings: { ...settings, capabilities: { ...caps, reschedule_within_cutoff: false } },
      customer: { userId, customerId: member.customerId, name: member.customerName }, session };
    const tools = moduleId === "course" ? storeAiCourseCustomerTools(input)
      : moduleId === "beauty" ? storeAiBeautyCustomerTools(input)
      : [...storeAiCustomerTools(input), ...storeAiBookingTools(input)];
    const tool = tools.find(t => t.name === actions[op.action]);
    if (!tool) return denied();
    const args: Record<string, unknown> = op.action === "cancel" ? {} : { ...op.to };
    if (op.action === "create") {
      if (moduleId === "steamfoot") args.people = op.people;
      if (moduleId === "course") args.className = op.className;
      if (moduleId === "beauty") Object.assign(args, { serviceName: op.serviceName, technicianName: op.technicianName, addOnNames: [], firstTrial: false });
    } else {
      // Only resolve a unique personal appointment from the member's own visible bookings.
      const lookup = tools.find(t => t.name === lookups[moduleId] && t.kind === "query");
      if (!lookup) return denied();
      const list = JSON.parse((await lookup.run({})).text);
      if (!Array.isArray(list.bookings) || list.more || list.bookings.length >= 10) return reject("MEMBER_PORTAL_REQUIRED");
      const matches = list.bookings.filter((b: Record<string, unknown>) => !("learner" in b || "person" in b)
        && b.date === op.from.date && b.time === op.from.time);
      if (matches.length !== 1 || !matches[0].bookingId) return reject("BOOKING_NOT_UNIQUE");
      args.bookingId = matches[0].bookingId;
      if (moduleId === "steamfoot" && op.action === "cancel") args.people = matches[0].people;
    }

    const review = async () => JSON.parse((await tool.run({ ...args, confirm: false })).text);
    let facts = await review();
    if (op.action === "create" && facts.error === "PLAN_CHOICE_NEEDED" && Array.isArray(facts.plans)) {
      const choices = facts.plans.filter((p: { plan: string }) => p.plan === op.plan);
      if (choices.length !== 1) return reply(409, { error: "PLAN_CHOICE_NEEDED", plans: facts.plans.map((p: { plan: string }) => p.plan) });
      args.planId = choices[0].planId;
      facts = await review();
    }
    if (op.action === "create" && op.plan && facts.plan !== op.plan) return reject("PLAN_NOT_USABLE");
    const pending = session.pendingBooking ?? session.pending;
    if (!pending || facts.executed !== false || facts.error || facts.wouldNotifyManager || facts.relayNeeded)
      return reject(["SLOT_NOT_AVAILABLE", "INSUFFICIENT_ENTITLEMENT", "ALREADY_BOOKED", "CUTOFF_PASSED", "SESSION_NOT_FOUND"].includes(facts.error)
        ? facts.error : "MEMBER_PORTAL_REQUIRED");
    const details = summary.parse(facts);
    if (moduleId === "steamfoot" && op.action === "cancel") details.outcome = "確認後將取消整筆預約，不扣堂";
    const previewHash = hash([details, { ...pending, at: 0 }]);
    if (!confirmation) {
      const token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + 5 * 60_000);
      // A fresh review supersedes the previous token, never an in-flight operation.
      const changed = await prisma.$executeRaw`
        INSERT INTO "SharedBookingConfirmation" ("scope","tokenHash","requestHash","previewHash","state","expiresAt")
        VALUES (${scope},${hash(token)},${requestHash},${previewHash},'READY',${expiresAt})
        ON CONFLICT ("scope") DO UPDATE SET "tokenHash"=EXCLUDED."tokenHash","requestHash"=EXCLUDED."requestHash",
          "previewHash"=EXCLUDED."previewHash","state"='READY',"expiresAt"=EXCLUDED."expiresAt"
        WHERE "SharedBookingConfirmation"."state" <> 'RUNNING'`;
      if (!changed) return unknown();
      return reply(200, { executed: false, action: op.action, details, confirmation: token, expiresAt });
    }
    // Compare-and-set before calling actions. Never hold a Prisma transaction across member services.
    const key = { scope, tokenHash: hash(confirmation), requestHash, previewHash };
    const claimed = await records.updateMany({ where: { ...key, state: "READY", expiresAt: { gt: new Date() } }, data: { state: "RUNNING" } });
    if (claimed.count !== 1) return stale();
    session.turn++;
    const result = JSON.parse((await tool.run({ ...args, confirm: true })).text);
    if (result.executed !== true) {
      await records.updateMany({ where: { ...key, state: "RUNNING" }, data: { state: "CHECK" } });
      return unknown();
    }
    await records.updateMany({ where: { ...key, state: "RUNNING" }, data: { state: "DONE" } });
    return reply(200, { executed: true, action: op.action, details: summary.parse(result) });
  } catch {
    return unknown();
  }
}

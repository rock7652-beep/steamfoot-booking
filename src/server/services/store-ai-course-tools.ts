import "server-only";
import { prisma } from "@/lib/db";
import { coursePrisma } from "@/lib/course-db";
import { addTaiwanDuration, dayRange, formatTWDateTime, isAnalysisDate, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import type { AiDialogueTool } from "./brand-ai-provider";
import type { StoreAiCustomer } from "./store-ai-customer-tools";
import type { StoreAiSession } from "./store-ai-operation";
import { storeAiCourseBookingTools, type OwnCourseBooking } from "./store-ai-course-booking-tools";
import { courseMemberBookingAccess, courseMemberOpenSessionWhere, readSportsSessionRules } from "@/server/queries/course-member-reads";
import { getCourseActiveCards } from "@/server/queries/course-balance-summary";
import { getCourseCards } from "@/server/queries/course-members";
import { resolveCustomerBookingWindow, type CustomerBookingWindowConfig } from "@/lib/shop-config";
import { courseSelfLeaveEnabled, courseSelfRescheduleEnabled } from "@/lib/course-self-booking";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
export const STORE_AI_COURSE_SCHEDULE_DAYS = 62;
const BOOKING_DAYS = 60;
const MAX_CLASSES = 30;
const MAX_BOOKINGS = 10;

type CourseDeps = { database?: typeof prisma; course?: typeof coursePrisma; now?: () => number };

/** The member booking window (same helper the course booking service enforces), as one line for the AI. */
export function courseBookingWindowText(shop: CustomerBookingWindowConfig | null | undefined, now = new Date()): string {
  const window = resolveCustomerBookingWindow(shop, now);
  return [
    window.opensAt && now < window.opensAt ? `會員自行預約將於 ${formatTWDateTime(window.opensAt)} 開放，開放前無法自行預約。` : null,
    window.days === null ? `會員可自行預約到 ${toLocalDateStr(window.closesAt)}（含當日）的課程。` : `會員可自行預約未來 ${window.days} 天內的課程。`,
  ].filter(Boolean).join("");
}

const bookingCursor = (b: { id: string; session: { startsAt: Date } }) => `${b.session.startsAt.getTime()}.${b.id}`;
function parseBookingCursor(value: unknown): { startsAt: Date; id: string } | null {
  const m = typeof value === "string" ? /^(\d{12,14})\.([A-Za-z0-9_-]{1,64})$/.exec(value) : null;
  return m ? { startsAt: new Date(Number(m[1])), id: m[2] } : null;
}

const weekday = (date: string) => `週${WEEKDAYS[parseTaiwanDateToDbDate(date).getUTCDay()]}`;
const hhmm = (date: Date) => formatTWDateTime(date).slice(11);

/** Music stores keep lessons (SESSION cards) only; same rule as the member portal. */
async function isMusicStore(storeId: string, database: typeof prisma) {
  return !!(await database.storeFeatureEntitlement.findFirst({ where: { storeId, featureKey: "business.music", status: "ENABLED" }, select: { storeId: true } }));
}

async function coachNames(storeId: string, ids: string[], database: typeof prisma) {
  if (!ids.length) return new Map<string, string>();
  const rows = await database.staff.findMany({ where: { storeId, id: { in: [...new Set(ids)] } }, select: { id: true, displayName: true } });
  return new Map(rows.map((r) => [r.id, r.displayName]));
}

/**
 * Course store AI reads (P1, read-only). Every query is bound to the server-resolved storeId (and customerId for
 * the member's own data) and reuses the member portal's own visibility rules (course-member-reads), so the AI never
 * shows a class or booking the member could not see. Nothing is booked, cancelled or changed here.
 */
export function storeAiCourseTools(storeId: string, settings: Pick<AiButlerSettings, "capabilities">, deps: CourseDeps = {}): AiDialogueTool[] {
  const { database = prisma, course = coursePrisma, now = Date.now } = deps;
  if (!settings.capabilities.availability) return [];
  return [{
    name: "get_course_schedule",
    description: "查詢某一天（台灣日期）開放會員自行預約的課程：課名、時間、授課人員、教室、剩餘名額，以及現在是否還能自行預約（已計入預約截止時間與開放期間；stopped 為停課）。",
    parameters: { type: "object", additionalProperties: false,
      properties: { date: { type: "string", description: "台灣日期 YYYY-MM-DD" } }, required: ["date"] },
    sourceId: "tool-course-schedule",
    kind: "query",
    run: async (args) => {
      const date = (args as { date?: unknown })?.date;
      const today = toLocalDateStr();
      if (typeof date !== "string" || !isAnalysisDate(date) || date < today || date > addTaiwanDuration(today, STORE_AI_COURSE_SCHEDULE_DAYS, "DAY"))
        return { text: JSON.stringify({ error: "DATE_OUT_OF_RANGE", allowed: `${today} 起 ${STORE_AI_COURSE_SCHEDULE_DAYS} 天內` }) };
      const [rule, sportsRules, shop] = await Promise.all([
        course.courseBookingRule.findUnique({ where: { storeId }, select: { selfBookingEnabled: true, bookingLeadMinutes: true } }),
        readSportsSessionRules(storeId),
        database.shopConfig.findUnique({ where: { storeId }, select: { bookableUntilDate: true, bookingOpensAt: true, bookingWindowDays: true } }),
      ]);
      const assigned = sportsRules.filter((r) => r.enrollment === "ASSIGNED").map((r) => r.sessionId);
      const sessions = await course.courseSession.findMany({
        where: courseMemberOpenSessionWhere(storeId, dayRange(date), assigned),
        select: { nameSnapshot: true, startsAt: true, endsAt: true, capacity: true, coachId: true, teacherAttendance: true, releasedAt: true, room: { select: { name: true } },
          _count: { select: { bookings: { where: { status: { not: "CANCELLED" } } } } } },
        orderBy: { startsAt: "asc" }, take: MAX_CLASSES,
      });
      const coaches = await coachNames(storeId, sessions.map((s) => s.coachId), database);
      const selfBooking = rule?.selfBookingEnabled ?? true;
      const leadMs = (rule?.bookingLeadMinutes ?? 0) * 60_000;
      // Same booking window the course booking service enforces for members (course-booking.ts).
      const at = new Date(now());
      const window = resolveCustomerBookingWindow(shop, at);
      const windowOpen = !window.opensAt || at >= window.opensAt;
      const classes = sessions.map((s) => {
        const seatsLeft = Math.max(0, s.capacity - s._count.bookings);
        const inWindow = windowOpen && s.startsAt <= window.closesAt;
        // Same stops the booking service rejects: the teacher is on leave or absent, or the slot was released.
        const stopped = s.teacherAttendance === "LEAVE" || s.teacherAttendance === "NO_SHOW" || !!s.releasedAt;
        return { name: s.nameSnapshot, time: hhmm(s.startsAt), endTime: hhmm(s.endsAt), coach: coaches.get(s.coachId) ?? null,
          room: s.room.name, ...(stopped ? { stopped: true, selfBookable: false } : { seatsLeft,
            selfBookable: selfBooking && inWindow && seatsLeft > 0 && s.startsAt.getTime() - leadMs > now(),
            ...(selfBooking && !inWindow ? { notOpenYet: true } : {}) }) };
      });
      return { text: JSON.stringify({
        date, weekday: weekday(date), classes,
        selfBookingRule: !selfBooking ? "門市目前未開放會員自行預約，需由門市安排"
          : (rule?.bookingLeadMinutes ? `會員可在開課前 ${rule.bookingLeadMinutes} 分鐘以前，於會員專區自行預約。` : "會員可於會員專區自行預約。")
            + courseBookingWindowText(shop, at),
        ...(classes.length ? {} : { note: "當日沒有開放會員預約的課程" }),
      }) };
    },
  }];
}

/** The verified member's own course bookings and balances (read-only). */
export function storeAiCourseCustomerTools(input: { storeId: string; settings: Pick<AiButlerSettings, "capabilities">; customer: StoreAiCustomer;
  /** The conversation state and store slug: given, the member's booking work is offered too (P2-2). */
  session?: StoreAiSession; storeSlug?: string } & CourseDeps): AiDialogueTool[] {
  const { storeId, settings, customer, database = prisma, course = coursePrisma, now = Date.now } = input;
  const tools: AiDialogueTool[] = [];
  const booking = input.session && input.storeSlug && customer.userId ? { session: input.session, storeSlug: input.storeSlug } : null;
  const bookingWork = booking ? [settings.capabilities.cancel_booking && "請假", settings.capabilities.reschedule_booking && "改期"].filter((w): w is string => !!w) : [];
  let musicRead: Promise<boolean> | undefined;
  const music = () => (musicRead ??= isMusicStore(storeId, database));
  /** The member portal's own visibility of the member's bookings: own and the ones they made for others. */
  const memberBookingWhere = async () => {
    const isMusic = await music();
    const cards = (await getCourseCards(storeId, customer.customerId, { where: {}, entries: false })).filter((c) => !isMusic || c.unit === "SESSION");
    return [courseMemberBookingAccess(storeId, customer.customerId, cards.map((c) => c.id)),
      { OR: [{ customerId: customer.customerId }, { reserverCustomerId: customer.customerId }] }];
  };
  if (settings.capabilities.own_bookings) {
    tools.push({
      name: "get_my_course_bookings",
      description: "查詢本人尚未上課的課程（含替家人或同行者代約，以 learner 標示），預設 60 天內；問特定日期以後帶 fromDate。每次最多 10 筆，more 為 true 時以 nextCursor 為 cursor 再查。請假、改期或取消前先查詢。",
      parameters: { type: "object", additionalProperties: false,
        // Strict function schemas list every property as required; an unused one is null (the model API rejects
        // optional properties, so the lookup failed for every verified member before P2-2).
        properties: { fromDate: { type: ["string", "null"], description: "從這天（台灣日期 YYYY-MM-DD）起查詢；不需要時 null" },
          cursor: { type: ["string", "null"], description: "上一次回傳的 nextCursor；第一批 null" } }, required: ["fromDate", "cursor"] },
      sourceId: "tool-my-course-bookings",
      kind: "query",
      run: async (args) => {
        const { fromDate: rawFrom, cursor: rawCursorArg } = (args ?? {}) as { fromDate?: unknown; cursor?: unknown };
        const fromDate = rawFrom ?? undefined, rawCursor = rawCursorArg ?? undefined;
        const today = toLocalDateStr(new Date(now()));
        if (fromDate !== undefined && (typeof fromDate !== "string" || !isAnalysisDate(fromDate) || fromDate > addTaiwanDuration(today, STORE_AI_COURSE_SCHEDULE_DAYS, "DAY")))
          return { text: JSON.stringify({ error: "DATE_OUT_OF_RANGE", allowed: `${today} 起 ${STORE_AI_COURSE_SCHEDULE_DAYS} 天內` }) };
        // Booking-level keyset cursor (class start, then booking id): every continuation moves past the rows already
        // returned, even when more than ten bookings share one class time or day.
        const cursor = rawCursor === undefined ? null : parseBookingCursor(rawCursor);
        if (rawCursor !== undefined && !cursor) return { text: JSON.stringify({ error: "INVALID_CURSOR" }) };
        const access = await memberBookingWhere();
        const nowAt = new Date(now());
        const from = cursor ? new Date(Math.max(cursor.startsAt.getTime(), nowAt.getTime()))
          : typeof fromDate === "string" && fromDate > today ? dayRange(fromDate).start : nowAt;
        const until = new Date(nowAt.getTime() + BOOKING_DAYS * 86_400_000);
        const [found, rule] = await Promise.all([
          course.courseBooking.findMany({
            where: { storeId, status: "RESERVED",
              AND: [...access,
                ...(cursor ? [{ OR: [{ session: { startsAt: { gt: cursor.startsAt } } }, { session: { startsAt: cursor.startsAt }, id: { gt: cursor.id } }] }] : [])],
              session: { cancelledAt: null, startsAt: { gte: from, lte: new Date(Math.max(until.getTime(), from.getTime() + BOOKING_DAYS * 86_400_000)) } } },
            select: { id: true, customerId: true, customerName: true, session: { select: { nameSnapshot: true, startsAt: true, endsAt: true, coachId: true, room: { select: { name: true } } } } },
            orderBy: [{ session: { startsAt: "asc" } }, { id: "asc" }], take: MAX_BOOKINGS + 1,
          }),
          course.courseBookingRule.findUnique({ where: { storeId }, select: { selfBookingEnabled: true, selfLeaveEnabled: true, selfRescheduleEnabled: true, cancellationLeadMinutes: true } }),
        ]);
        // Never present a truncated list as complete: say so and give the cursor to continue from.
        const more = found.length > MAX_BOOKINGS;
        const rows = found.slice(0, MAX_BOOKINGS);
        const coaches = await coachNames(storeId, rows.map((r) => r.session.coachId), database);
        const others = new Set(rows.map((r) => r.customerId).filter((id): id is string => !!id && id !== customer.customerId));
        const learners = others.size ? new Map((await database.customer.findMany({ where: { storeId, id: { in: [...others] } }, select: { id: true, name: true } }))
          .map((c) => [c.id, c.name])) : new Map<string, string>();
        const lead = rule?.cancellationLeadMinutes ?? 0;
        return { text: JSON.stringify({
          customer: customer.name,
          bookings: rows.map((b) => {
            const date = toLocalDateStr(b.session.startsAt);
            return { bookingId: b.id, date, weekday: weekday(date), time: hhmm(b.session.startsAt), endTime: hhmm(b.session.endsAt), className: b.session.nameSnapshot,
              coach: coaches.get(b.session.coachId) ?? null, room: b.session.room.name,
              // A booking this member made for another learner (shared card or family) names that learner; a companion
              // booking (no customer record) keeps the companion name stored on the booking.
              ...(!b.customerId ? { learner: b.customerName?.trim().slice(0, 40) || "同行者" }
                : b.customerId !== customer.customerId ? { learner: learners.get(b.customerId) ?? "其他學員" } : {}) };
          }),
          ...(more ? { more: true, nextCursor: bookingCursor(rows[rows.length - 1]) } : {}),
          changeRules: {
            selfLeave: courseSelfLeaveEnabled(rule) ? `會員可於會員專區自行請假${lead ? `（開課前 ${lead} 分鐘以前）` : ""}` : "門市未開放自行請假，請假由門市處理",
            selfReschedule: courseSelfRescheduleEnabled(rule) ? `會員可於會員專區自行改期${lead ? `（原課程開課前 ${lead} 分鐘以前）` : ""}` : "門市未開放自行改期，改期由門市處理",
            ai: bookingWork.length ? `AI 可依上述規則代為${bookingWork.join("、")}；未開放或已過截止時間時轉達門市處理`
              : "AI 不直接請假、改期或取消；未開放自行處理時可轉達門市",
          },
        }) };
      },
    });
  }
  if (settings.capabilities.own_entitlements) {
    tools.push({
      name: "get_my_course_balance",
      description: "查詢本人有效的課程方案：剩餘堂數或點數、保留給接下來課程的數量、可用數量與使用期限。",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      sourceId: "tool-my-course-balance",
      kind: "query",
      run: async () => {
        const music = await isMusicStore(storeId, database);
        const cards = await getCourseActiveCards(storeId, customer.customerId, music);
        return { text: JSON.stringify({ cards: cards.slice(0, 10).map((c) => {
          // A music card not yet activated stores a placeholder expiry; its validity starts with the first lesson
          // (same rule as the member's phone summary, course-phone-summary.ts publicCard).
          const activationDays = c.expiryKind !== "NO_EXPIRY" && c.musicValidityDays && !c.musicActivatedAt && !c.openingImported ? c.musicValidityDays : null;
          return { plan: c.name, unit: c.unit === "SESSION" ? "堂" : "點", remaining: c.remaining, heldForUpcomingClasses: c.held, available: c.available,
            expiryDate: activationDays ? `首堂上課起算 ${activationDays} 天` : c.expiryKind === "NO_EXPIRY" || !c.expiresAt ? "無期限" : toLocalDateStr(new Date(c.expiresAt)) };
        }) }) };
      },
    });
  }
  if (booking) {
    /** One of the member's own upcoming, still reserved bookings (same visibility as the lookup), or null. */
    const ownBooking = async (bookingId: string): Promise<OwnCourseBooking | null> => {
      const b = await course.courseBooking.findFirst({
        where: { id: bookingId, storeId, status: "RESERVED", AND: await memberBookingWhere(),
          session: { cancelledAt: null, startsAt: { gt: new Date(now()) } } },
        select: { id: true, pointCost: true, cardId: true, card: { select: { unit: true } },
          session: { select: { templateId: true, startsAt: true, nameSnapshot: true, template: { select: { classType: true } } } } },
      });
      return b ? { id: b.id, templateId: b.session.templateId, startsAt: b.session.startsAt, className: b.session.nameSnapshot, classType: b.session.template.classType,
        unit: b.card?.unit ?? "TRIAL", cost: b.pointCost, hasCard: !!b.cardId } : null;
    };
    tools.push(...storeAiCourseBookingTools({ storeId, settings, customer, ...booking, music, ownBooking, database, course, now }));
  }
  return tools;
}

import "server-only";
import { prisma } from "@/lib/db";
import { coursePrisma } from "@/lib/course-db";
import { addTaiwanDuration, dayRange, formatTWDateTime, isAnalysisDate, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import type { AiButlerSettings } from "@/lib/ai-butler-settings";
import type { AiDialogueTool } from "./brand-ai-provider";
import type { StoreAiCustomer } from "./store-ai-customer-tools";
import type { StoreAiSession } from "./store-ai-operation";
import { memberCardClasses } from "./store-ai-course-plans";
import { storeAiCourseBookingTools, type OwnCourseBooking } from "./store-ai-course-booking-tools";
import { courseMemberBookingAccess, courseMemberOpenSessionWhere, readSportsSessionRules } from "@/server/queries/course-member-reads";
import { getCourseActiveCards } from "@/server/queries/course-balance-summary";
import { getCourseCards } from "@/server/queries/course-members";
import { resolveCustomerBookingWindow, type CustomerBookingWindowConfig } from "@/lib/shop-config";
import { courseSelfLeaveEnabled, courseSelfRescheduleEnabled } from "@/lib/course-self-booking";
import { resolveBookingLineEntry } from "./booking-line-entry";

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

const SEATS_TAKEN = { select: { bookings: { where: { status: { not: "CANCELLED" } } } } } as const;
type SeatedSession = { startsAt: Date; capacity: number; teacherAttendance: string | null; releasedAt: Date | null; _count: { bookings: number } };
/** The one rule for seats left and whether a member may book a class now; the day lookup and the catalog share it. */
async function courseSelfBooking(storeId: string, database: typeof prisma, course: typeof coursePrisma, at: Date) {
  const [rule, shop] = await Promise.all([
    course.courseBookingRule.findUnique({ where: { storeId }, select: { selfBookingEnabled: true, bookingLeadMinutes: true } }),
    database.shopConfig.findUnique({ where: { storeId }, select: { bookableUntilDate: true, bookingOpensAt: true, bookingWindowDays: true } }),
  ]);
  const selfBooking = rule?.selfBookingEnabled ?? true;
  const leadMs = (rule?.bookingLeadMinutes ?? 0) * 60_000;
  // Same booking window the course booking service enforces for members (course-booking.ts).
  const window = resolveCustomerBookingWindow(shop, at);
  const windowOpen = !window.opensAt || at >= window.opensAt;
  const availability = (s: SeatedSession) => {
    const seatsLeft = Math.max(0, s.capacity - s._count.bookings);
    const inWindow = windowOpen && s.startsAt <= window.closesAt;
    // Same stops the booking service rejects: the teacher is on leave or absent, or the slot was released.
    const stopped = s.teacherAttendance === "LEAVE" || s.teacherAttendance === "NO_SHOW" || !!s.releasedAt;
    return stopped ? { stopped: true, selfBookable: false } : { seatsLeft,
      selfBookable: selfBooking && inWindow && seatsLeft > 0 && s.startsAt.getTime() - leadMs > at.getTime(),
      ...(selfBooking && !inWindow ? { notOpenYet: true } : {}) };
  };
  return { rule, shop, selfBooking, availability };
}

/** Caller authorizes the store and date. Only the AI prompt needs a class count cap. */
export async function readOpenCourseDay(storeId: string, date: string, deps: CourseDeps = {}, limit?: number) {
  const { database = prisma, course = coursePrisma, now = Date.now } = deps;
  const at = new Date(now());
  const [{ rule, shop, selfBooking, availability }, sportsRules] = await Promise.all([
    courseSelfBooking(storeId, database, course, at), readSportsSessionRules(storeId),
  ]);
  const assigned = sportsRules.filter((r) => r.enrollment === "ASSIGNED").map((r) => r.sessionId);
  const select = { templateId: true, nameSnapshot: true, startsAt: true, endsAt: true, capacity: true, coachId: true, teacherAttendance: true, releasedAt: true, room: { select: { name: true } },
      _count: SEATS_TAKEN } as const;
  const sessions = await course.courseSession.findMany({
    where: courseMemberOpenSessionWhere(storeId, dayRange(date), assigned),
    select, orderBy: { startsAt: "asc" }, ...(limit ? { take: limit } : {}),
  });
  const coaches = await coachNames(storeId, sessions.map((s) => s.coachId), database);
  const classes = sessions.map(s => ({ name: s.nameSnapshot, time: hhmm(s.startsAt), endTime: hhmm(s.endsAt),
    coach: coaches.get(s.coachId) ?? null, room: s.room.name, ...availability(s) }));
  // Only the bounded AI lookup needs alternatives. Same public scope and booking rules, never a catalog estimate.
  const full = limit ? sessions.filter((_, i) => {
    const row = classes[i];
    return "seatsLeft" in row && row.seatsLeft === 0;
  }) : [];
  const horizon = addTaiwanDuration(toLocalDateStr(at), STORE_AI_COURSE_SCHEDULE_DAYS, "DAY");
  const week = addTaiwanDuration(date, 7, "DAY");
  const alternatives = full.length && date < horizon ? (await course.courseSession.findMany({
    where: { ...courseMemberOpenSessionWhere(storeId, {
      start: dayRange(addTaiwanDuration(date, 1, "DAY")).start,
      end: dayRange(week < horizon ? week : horizon).end,
    }, assigned), OR: full.map(s => ({ templateId: s.templateId, nameSnapshot: s.nameSnapshot })) },
    select, orderBy: { startsAt: "asc" }, take: MAX_CLASSES,
  })).flatMap(s => {
    const state = availability(s);
    return state.selfBookable ? [{ name: s.nameSnapshot, date: toLocalDateStr(s.startsAt), time: hhmm(s.startsAt), ...state }] : [];
  }).slice(0, 3) : [];
  return {
    ...(alternatives.length ? { alternatives } : {}),
    date, weekday: weekday(date), classes,
    selfBookingRule: !selfBooking ? "門市目前未開放會員自行預約，需由門市安排"
      : (rule?.bookingLeadMinutes ? `會員可在開課前 ${rule.bookingLeadMinutes} 分鐘以前，於會員專區自行預約。` : "會員可於會員專區自行預約。")
        + courseBookingWindowText(shop, at),
    ...(classes.length ? {} : { note: "當日沒有開放會員預約的課程" }),
  };
}

/**
 * Course store AI reads (P1, read-only). Every query is bound to the server-resolved storeId (and customerId for
 * the member's own data) and reuses the member portal's own visibility rules (course-member-reads), so the AI never
 * shows a class or booking the member could not see. Nothing is booked, cancelled or changed here.
 */
export function storeAiCourseTools(storeId: string, settings: Pick<AiButlerSettings, "capabilities">, deps: CourseDeps = {}): AiDialogueTool[] {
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
      return { text: JSON.stringify(await readOpenCourseDay(storeId, date, deps, MAX_CLASSES)) };
    },
  }];
}

export const STORE_AI_COURSE_CATALOG_DAYS = 28;
const MAX_CATALOG_CLASSES = 20, MAX_SUBJECTS = 30, MAX_TRIAL_SLOTS = 10, MAX_OPEN_SESSIONS = 3;
/**
 * M5 K4: rooms the store opens for rental with their public hourly rate, resident when any (a few rows; read every
 * turn, so a changed rate is current). Rental is arranged by the store only: quote, then relay.
 */
export async function courseRoomRentalText(storeId: string, course: typeof coursePrisma = coursePrisma) {
  const rooms = await course.courseRoom.findMany({ where: { storeId, isActive: true, rentalEnabled: true, rentalHourlyRate: { gt: 0 } },
    orderBy: { name: "asc" }, take: 10, select: { name: true, rentalHourlyRate: true, capacity: true, location: true, equipment: true } });
  if (!rooms.length) return null;
  return rooms.map((r) => `${r.name}：每小時 NT$${r.rentalHourlyRate.toLocaleString("en-US")}${r.capacity ? `，最多 ${r.capacity} 人` : ""}` +
    `${r.location.trim() ? `，位置：${clip(r.location, 120)}` : ""}${r.equipment.trim() ? `，設備：${clip(r.equipment, 120)}` : ""}`).join("\n") +
    "\n可租時段與預約由門市安排；顧客要租用時，問清日期、時段與人數後轉達門市，不代為預約。";
}
const roomFacts = (r: { location: string; equipment: string; details: string }) => ({
  ...(r.location.trim() ? { location: clip(r.location, 120) } : {}), ...(r.equipment.trim() ? { equipment: clip(r.equipment, 120) } : {}),
  ...(r.details.trim() ? { details: clip(r.details, 200) } : {}) });
const waitlistStopText = (minutes: number) => minutes % 60 === 0 ? `${minutes / 60} 小時` : `${minutes} 分鐘`;
/** Sessions read for the catalog; a store with more in the period gets a shorter, stated period (Codex #1701). */
export const STORE_AI_CATALOG_MAX_SESSIONS = 300;
const clip = (text: string, max: number) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max)}…` : t; };

/**
 * M5 K2: what the store teaches, read when a customer asks (not resident): the classes open to members in the next
 * 28 days (the member portal's own visibility, grouped by class), the store's teaching subjects with the teachers
 * qualified for them, and, for a sports store, the public first-trial classes with their prices and the store's own
 * configured trial entry. Only customer-facing fields: display names, class and room names, times, durations and
 * prices the public pages show; text the store filled (description, precautions) only when filled. Never fees,
 * costs, shares or contacts.
 */
async function courseCatalog(storeId: string, database: typeof prisma, course: typeof coursePrisma, now: number, quotePrices: boolean) {
  const today = toLocalDateStr(new Date(now));
  const range = { start: new Date(now), end: dayRange(addTaiwanDuration(today, STORE_AI_COURSE_CATALOG_DAYS, "DAY")).end };
  const [{ availability }, sportsRules, store, music] = await Promise.all([
    courseSelfBooking(storeId, database, course, new Date(now)),
    readSportsSessionRules(storeId),
    database.store.findUnique({ where: { id: storeId }, select: { slug: true } }),
    isMusicStore(storeId, database),
  ]);
  const assigned = sportsRules.filter((r) => r.enrollment === "ASSIGNED").map((r) => r.sessionId);
  const [{ rows: sessions, through }, subjects] = await Promise.all([
    course.courseSession.findMany({ where: courseMemberOpenSessionWhere(storeId, range, assigned),
      select: { templateId: true, nameSnapshot: true, startsAt: true, endsAt: true, coachId: true, teacherAttendance: true, releasedAt: true, capacity: true, _count: SEATS_TAKEN,
        room: { select: { name: true, location: true, equipment: true, details: true } }, template: { select: { description: true, precautions: true } } },
      orderBy: { startsAt: "asc" }, take: STORE_AI_CATALOG_MAX_SESSIONS + 1 }).then((rows) => {
      // More sessions than read: the catalog covers whole days up to the last one read, and says so (a class
      // offered only later is not read, so it must never be taken as not offered).
      let through: string | null = null;
      if (rows.length > STORE_AI_CATALOG_MAX_SESSIONS) {
        rows = rows.slice(0, STORE_AI_CATALOG_MAX_SESSIONS);
        const last = toLocalDateStr(rows[rows.length - 1].startsAt), whole = rows.filter((r) => toLocalDateStr(r.startsAt) < last);
        if (whole.length) { rows = whole; through = addTaiwanDuration(last, -1, "DAY"); } else through = last;
      }
      // The same stops the booking service rejects (teacher on leave or absent, slot released): not an upcoming class.
      return { through, rows: rows.filter((s) => s.teacherAttendance !== "LEAVE" && s.teacherAttendance !== "NO_SHOW" && !s.releasedAt) };
    }),
    course.musicSubject.findMany({ where: { storeId, isActive: true }, orderBy: [{ category: "asc" }, { name: "asc" }], take: MAX_SUBJECTS + 1,
      select: { id: true, name: true, category: true, description: true, templates: { select: { id: true } } } }),
  ]);
  // M5 K4 (only when filled): the store's waitlist setting. Its cutoff is the store default; a class may set its own
  // (sessionWaitlistPolicy), so it is told as a default, never as every class's rule (Codex #1703).
  const waitlist = await import("./course-waitlist").then((m) => m.getCourseWaitlistSettings(storeId, course)).catch(() => null);
  const coaches = await coachNames(storeId, sessions.map((s) => s.coachId), database);
  const groups = new Map<string, { name: string; minutes: number; times: Set<string>; coaches: Set<string>; rooms: Set<string>; count: number;
    next: string; open: { date: string; weekday: string; time: string; seatsLeft: number }[]; description: string; precautions: string }>();
  const roomInfo = new Map<string, Record<string, string>>();
  for (const s of sessions) {
    const date = toLocalDateStr(s.startsAt);
    const g = groups.get(s.nameSnapshot) ?? { name: s.nameSnapshot, minutes: Math.round((s.endsAt.getTime() - s.startsAt.getTime()) / 60_000), times: new Set(),
      coaches: new Set(), rooms: new Set(), count: 0, next: `${date}（${weekday(date)}）${hhmm(s.startsAt)}`,
      open: [], description: s.template.description, precautions: s.template.precautions };
    g.times.add(`${weekday(date)} ${hhmm(s.startsAt)}`);
    const coach = coaches.get(s.coachId); if (coach) g.coaches.add(coach);
    g.rooms.add(s.room.name); g.count += 1;
    const state = availability(s);
    if ("seatsLeft" in state && state.selfBookable && g.open.length < MAX_OPEN_SESSIONS) g.open.push({ date, weekday: weekday(date), time: hhmm(s.startsAt), seatsLeft: state.seatsLeft });
    if (s.room.location.trim() || s.room.equipment.trim() || s.room.details.trim()) roomInfo.set(s.room.name, roomFacts(s.room));
    groups.set(s.nameSnapshot, g);
  }
  const classes = [...groups.values()].slice(0, MAX_CATALOG_CLASSES).map((g) => ({ name: g.name, minutes: g.minutes,
    weeklyTimes: [...g.times].slice(0, 12), coaches: [...g.coaches], rooms: [...g.rooms], classesInPeriod: g.count, next: g.next, selfBookableNext: g.open,
    ...(g.description.trim() ? { description: clip(g.description, 300) } : {}), ...(g.precautions.trim() ? { precautions: clip(g.precautions, 300) } : {}) }));
  // Teachers qualified for a subject: the same qualification ids the teaching rules use (musicTeachingQualifications).
  const shown = subjects.slice(0, MAX_SUBJECTS);
  const qualifiedIds = shown.flatMap((s) => [`teaching:${s.id}`, ...s.templates.map((t) => t.id)]);
  const teachers = qualifiedIds.length ? await database.staff.findMany({ where: { storeId, status: "ACTIVE", courseCoachEnabled: true,
    courseQualifiedTemplateIds: { hasSome: qualifiedIds } }, select: { displayName: true, courseQualifiedTemplateIds: true }, take: 100 }) : [];
  // M5 K4: a subject's first-trial tuition, the same rows the teaching item's trial price reads (readTeachingTrialPrice);
  // only the customer's price, never the teacher's fee base. Different prices in one subject are not quoted.
  const trialRows = music && quotePrices && shown.length ? await course.courseTemplate.findMany({ where: { storeId, musicSubjectId: { in: shown.map((s) => s.id) },
    isActive: true, visibility: { not: "OFF" }, id: { not: { startsWith: "teaching" } }, musicTrialMode: { in: ["FREE", "PAID"] } },
    select: { musicSubjectId: true, musicTrialMode: true, musicPricePerLesson: true } }) : [];
  const trialOf = (subjectId: string) => {
    const prices = new Set(trialRows.filter((r) => r.musicSubjectId === subjectId)
      .map((r) => r.musicTrialMode === "FREE" ? "免費" : r.musicPricePerLesson !== null ? `NT$${r.musicPricePerLesson.toLocaleString("en-US")}` : null));
    const [price] = [...prices];
    return prices.size === 1 && price ? { trialLesson: price } : {};
  };
  const subjectRows = shown.map((s) => {
    const ids = new Set([`teaching:${s.id}`, ...s.templates.map((t) => t.id)]);
    return { name: s.name, ...(s.category ? { category: s.category } : {}), ...(s.description.trim() ? { description: clip(s.description, 300) } : {}),
      ...trialOf(s.id), teachers: teachers.filter((t) => t.courseQualifiedTemplateIds.some((id) => ids.has(id))).map((t) => t.displayName) };
  });
  // Sports first trial: the public trial page's own classes and prices, and the store's own configured entry only.
  let trial: Record<string, unknown> | null = null;
  if (!music && store?.slug) {
    const { readSportsPublicTrial } = await import("./sports-public-trial");
    // A failed lookup is not "no trial": it is stated as unknown, never as an empty schedule.
    const slots = await readSportsPublicTrial(store.slug).then((r) => r.slots, () => null);
    if (!slots) trial = { lookupFailed: true, note: "這次沒能查到體驗場次，不能說沒有體驗課；顧客想報名時轉達門市確認" };
    else {
    const entry = slots.length ? resolveBookingLineEntry(store.slug) : null;
    if (slots.length) trial = {
      classes: slots.slice(0, MAX_TRIAL_SLOTS).map((t) => { const at = new Date(t.startsAt), date = toLocalDateStr(at);
        // Prices as the customer sees them (NT$…): the reply validator only approves amounts written that way.
        return { name: t.name, date, weekday: weekday(date), time: hhmm(at), price: `NT$${t.price.toLocaleString("en-US")}`, seatsLeft: t.remaining }; }),
      ...(entry?.configured ? { entry: entry.url } : { note: "本店未設定體驗線上預約入口；先回答體驗時間與價格，顧客確定要報名時才轉達門市" }),
    };
    }
  }
  return {
    period: through ? `${today} 至 ${through}` : `${today} 起 ${STORE_AI_COURSE_CATALOG_DAYS} 天`,
    ...(through ? { incomplete: `課程較多，只讀到 ${through}；之後的課程沒有讀取，不能說沒有開課，請顧客到會員專區查看或轉達門市` } : {}),
    classes, ...(groups.size > MAX_CATALOG_CLASSES ? { moreClasses: groups.size - MAX_CATALOG_CLASSES } : {}),
    ...(subjectRows.length ? { subjects: subjectRows } : {}), ...(subjects.length > MAX_SUBJECTS ? { moreSubjects: true } : {}),
    firstTrial: trial ?? { available: false, note: music ? "沒有線上預約的體驗；先回答已知的課程、老師與方案資訊，顧客確定要安排體驗時才轉達門市"
      : "目前沒有開放線上預約的體驗課；先回答已知的課程與方案資訊，顧客確定要安排體驗時才轉達門市" },
    ...(classes.length || subjectRows.length ? {} : { note: "近期沒有開放會員預約的課程" }),
    ...(roomInfo.size ? { roomDetails: Object.fromEntries(roomInfo) } : {}),
    ...(waitlist?.enabled ? { waitlist: `額滿課程若開放候補，可在會員專區登記；有名額時依登記順序自動遞補成預約，門市預設開課前 ${waitlistStopText(waitlist.autoPromoteStopMinutes)}內不再自動遞補（個別課程可能另有設定，以會員專區顯示為準）` } : {}),
  };
}

/** M5 K2: the store's course catalog tool (read-only, on demand). Offered with the schedule lookup. */
export function storeAiCourseCatalogTool(storeId: string, settings: Pick<AiButlerSettings, "capabilities">, deps: CourseDeps = {}): AiDialogueTool[] {
  const { database = prisma, course = coursePrisma, now = Date.now } = deps;
  if (!settings.capabilities.availability) return [];
  return [{
    name: "get_course_catalog",
    description: "顧客問有哪些課、誰教、體驗課、上課要帶什麼、教室、候補時查詢：近 28 天課程（時長、每週時段、授課人員、教室、說明與注意事項）、教學科目與老師、首次體驗的時間價格與預約入口；selfBookableNext 是各課程最近可自行預約且有名額的場次。特定日期名額用 get_course_schedule。資料可能隨時修改，顧客再問或要確認時重新查詢。",
    parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
    sourceId: "tool-course-catalog",
    kind: "query",
    run: async () => ({ text: JSON.stringify(await courseCatalog(storeId, database, course, now(), settings.capabilities.services)) }),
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
        const [found, rule, cancelled] = await Promise.all([
          course.courseBooking.findMany({
            where: { storeId, status: "RESERVED",
              AND: [...access,
                ...(cursor ? [{ OR: [{ session: { startsAt: { gt: cursor.startsAt } } }, { session: { startsAt: cursor.startsAt }, id: { gt: cursor.id } }] }] : [])],
              session: { cancelledAt: null, startsAt: { gte: from, lte: new Date(Math.max(until.getTime(), from.getTime() + BOOKING_DAYS * 86_400_000)) } } },
            select: { id: true, customerId: true, customerName: true, session: { select: { nameSnapshot: true, startsAt: true, endsAt: true, coachId: true, room: { select: { name: true } } } } },
            orderBy: [{ session: { startsAt: "asc" } }, { id: "asc" }], take: MAX_BOOKINGS + 1,
          }),
          course.courseBookingRule.findUnique({ where: { storeId }, select: { selfBookingEnabled: true, selfLeaveEnabled: true, selfRescheduleEnabled: true, cancellationLeadMinutes: true } }),
          // Past cancellations are evidence only, never an actionable booking or proof of credit.
          cursor || (typeof fromDate === "string" && fromDate >= today) ? [] : course.courseBooking.findMany({
            where: { storeId, customerId: customer.customerId, AND: access, status: "CANCELLED",
              session: { startsAt: { gte: dayRange(addTaiwanDuration(today, -BOOKING_DAYS, "DAY")).start, lt: nowAt } } },
            select: { session: { select: { nameSnapshot: true, startsAt: true } } },
            orderBy: { session: { startsAt: "desc" } }, take: 3,
          }),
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
          ...(cancelled.length ? { recentCancellations: cancelled.map(({session}) => ({
            className: session.nameSnapshot, date: toLocalDateStr(session.startsAt), time: hhmm(session.startsAt),
          })) } : {}),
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
            newBooking: "以上改期規則只適用已預約的課程；用方案可用堂數另外預約課程不是改期，能否自行預約看課表的 selfBookable",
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
      description: "查詢本人有效的課程方案：剩餘堂數或點數、保留給接下來課程的數量、可用數量、使用期限，以及近期課表上可用這張方案預約的課名（usableFor，與課表名稱相同）。",
      parameters: { type: "object", additionalProperties: false, properties: {}, required: [] },
      sourceId: "tool-my-course-balance",
      kind: "query",
      run: async () => {
        const music = await isMusicStore(storeId, database);
        const cards = await getCourseActiveCards(storeId, customer.customerId, music);
        const shown = cards.slice(0, 10);
        const classes = await memberCardClasses(storeId, shown.map((c) => c.id), music, course, now());
        return { text: JSON.stringify({ cards: shown.map((c) => {
          // A music card not yet activated stores a placeholder expiry; its validity starts with the first lesson
          // (same rule as the member's phone summary, course-phone-summary.ts publicCard).
          const activationDays = c.expiryKind !== "NO_EXPIRY" && c.musicValidityDays && !c.musicActivatedAt && !c.openingImported ? c.musicValidityDays : null;
          return { plan: c.name, unit: c.unit === "SESSION" ? "堂" : "點", remaining: c.remaining, heldForUpcomingClasses: c.held, available: c.available, usableFor: classes.get(c.id),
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

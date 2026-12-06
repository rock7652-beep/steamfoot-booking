import "server-only";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, dayRange, formatTWDateTime, formatWeekdayZh, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";

/**
 * M2 long-term memory by subtraction (docs/ai-intelligence-maturity-plan.md, 2026-12-06 user decision): a verified
 * member's visit habits (usual weekday and time, party size, class or service, technician) are read from the store's
 * own booking records each turn, for every module, instead of being asked for and kept as a separate memory. Facts
 * only (counts of past visits), never a decision: the AI reads them, the member's words this turn come first, and
 * live bookings and balances are always looked up. Nothing is stored. Reads fail closed (no habits this turn).
 */
export type StoreAiHabitModule = "steamfoot" | "course" | "beauty";
export const STORE_AI_HABIT_DAYS = 180;
/** At most this many recent visits are read, so one member's history costs a bounded query and request size. */
const VISITS = 20;
const TOP = 2;
const MIN_VISITS = 2;
/** Class, service and staff names are cut to this length, so the line stays bounded whatever the store names them. */
const NAME_MAX = 16;
const clip = (name: string | null | undefined) => (name ? name.trim().slice(0, NAME_MAX) || undefined : undefined);

/** One past visit, already in Taiwan time. */
export type HabitVisit = { date: string; time: string; people?: number; item?: string; staff?: string };

const top = (values: (string | undefined)[]) => {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, TOP).filter(([, n]) => n >= MIN_VISITS);
};
const list = (rows: [string, number][]) => rows.map(([value, n]) => `${value} ×${n}`).join("、");

/** The summary the AI reads, or null when there are too few visits to show a habit. */
export function storeAiHabitText(visits: HabitVisit[], labels: { item?: string; staff?: string } = {}) {
  if (visits.length < MIN_VISITS) return null;
  const sorted = [...visits].sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
  const last = sorted[0];
  const slots = top(sorted.map((v) => `${formatWeekdayZh(v.date)} ${v.time}`));
  const people = top(sorted.map((v) => (v.people ? `${v.people} 位` : undefined)));
  const items = top(sorted.map((v) => v.item));
  const staff = top(sorted.map((v) => v.staff));
  const parts = [`近 ${STORE_AI_HABIT_DAYS} 天到店 ${sorted.length}${sorted.length >= VISITS ? "+" : ""} 次，最近一次 ${last.date.slice(5).replace("-", "/")}（${formatWeekdayZh(last.date)}）${last.time}`,
    ...(slots.length ? [`常見時段：${list(slots)}`] : []),
    ...(people.length ? [`人數：${list(people)}`] : []),
    ...(items.length ? [`${labels.item ?? "項目"}：${list(items)}`] : []),
    ...(staff.length ? [`${labels.staff ?? "服務人員"}：${list(staff)}`] : [])];
  return `${parts.join("；")}。`;
}

/** The member's own past visits in this store (cancelled and no-show bookings are not visits). */
export async function readStoreAiHabitVisits(storeId: string, module: StoreAiHabitModule, customerId: string,
  database = prisma, now = Date.now()): Promise<{ visits: HabitVisit[]; labels: { item?: string; staff?: string } }> {
  const today = toLocalDateStr(new Date(now));
  const since = addTaiwanDuration(today, -STORE_AI_HABIT_DAYS, "DAY");
  if (module === "course") {
    const { coursePrisma } = await import("@/lib/course-db");
    const rows = await coursePrisma.courseBooking.findMany({
      where: { storeId, customerId, status: { in: ["RESERVED", "CHECKED_IN", "ATTENDED"] },
        session: { cancelledAt: null, startsAt: { gte: dayRange(since).start, lt: new Date(now) } } },
      select: { session: { select: { startsAt: true, nameSnapshot: true } } },
      orderBy: { session: { startsAt: "desc" } }, take: VISITS,
    });
    return { labels: { item: "課程" }, visits: rows.map((r) => ({ date: toLocalDateStr(r.session.startsAt), time: formatTWDateTime(r.session.startsAt).slice(11, 16), item: clip(r.session.nameSnapshot) })) };
  }
  if (module === "beauty") {
    const { beautyPrisma } = await import("@/lib/beauty-db");
    const rows = await beautyPrisma.beautyAppointment.findMany({
      where: { storeId, customerId, status: { in: ["RESERVED", "COMPLETED"] }, startsAt: { gte: dayRange(since).start, lt: new Date(now) } },
      select: { startsAt: true, serviceName: true, specifiedTechnicianId: true, groupId: true },
      orderBy: { startsAt: "desc" }, take: VISITS,
    });
    const [techs, groups] = await Promise.all([
      // Only a technician the member asked for is a habit; one the store assigned is not the member's choice.
      beautyPrisma.beautyTechnician.findMany({ where: { storeId, id: { in: [...new Set(rows.flatMap((r) => (r.specifiedTechnicianId ? [r.specifiedTechnicianId] : [])))] } }, select: { id: true, name: true } }),
      // A visit's party is everyone booked in the same group (the member and companions).
      beautyPrisma.beautyAppointment.groupBy({ by: ["groupId"], where: { storeId, groupId: { in: [...new Set(rows.map((r) => r.groupId))] }, status: { in: ["RESERVED", "COMPLETED"] } }, _count: { _all: true } }),
    ]);
    const tech = new Map(techs.map((t) => [t.id, t.name]));
    const party = new Map(groups.map((g) => [g.groupId, g._count._all]));
    return { labels: { item: "項目", staff: "指定技師" }, visits: rows.map((r) => ({ date: toLocalDateStr(r.startsAt), time: formatTWDateTime(r.startsAt).slice(11, 16),
      item: clip(r.serviceName), staff: clip(r.specifiedTechnicianId ? tech.get(r.specifiedTechnicianId) : undefined), people: party.get(r.groupId) })) };
  }
  const rows = await database.booking.findMany({
    where: { storeId, customerId, bookingStatus: { in: ["PENDING", "CONFIRMED", "COMPLETED"] },
      bookingDate: { gte: parseTaiwanDateToDbDate(since), lt: parseTaiwanDateToDbDate(today) } },
    select: { bookingDate: true, slotTime: true, people: true },
    orderBy: [{ bookingDate: "desc" }, { slotTime: "desc" }], take: VISITS,
  });
  // A DB date column read back is safe to slice (docs/date-time-rules.md).
  return { labels: {}, visits: rows.map((r) => ({ date: r.bookingDate.toISOString().slice(0, 10), time: r.slotTime, people: r.people })) };
}

/**
 * The member's habits for the 「對話對象」 source, or null (too few visits, or the read failed). Past facts (counted
 * visits) are told apart from any habit the AI infers from them and from what the member asks for this turn; a habit
 * is never the member's instruction for a booking.
 */
export async function storeAiCustomerHabits(storeId: string, module: StoreAiHabitModule, customerId: string, database = prisma, now = Date.now()) {
  try {
    const { visits, labels } = await readStoreAiHabitVisits(storeId, module, customerId, database, now);
    const text = storeAiHabitText(visits, labels);
    return text ? `本店預約紀錄（過去事實）：${text}\n由此推測的習慣只是推論；本次需求以顧客這次說的為準。顧客沒說清楚時可提出這個習慣請他確認，`
      + "不能當成這次已指定的日期、時段、人數、項目或人員，也不能據此直接預約。" : null;
  } catch (error) {
    console.error("[StoreAi] habits unavailable", { storeId, error: error instanceof Error ? error.message : "Unknown error" });
    return null;
  }
}

const CN: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 「11」「十一」「兩」「三十」「四十五」 as a number (0–59), or NaN. */
function numberOf(word: string) {
  if (/^\d+$/.test(word)) return Number(word);
  const [tens, ones] = word.split("十");
  if (ones === undefined) return word.length === 1 && word in CN ? CN[word] : NaN;
  return (tens ? CN[tens] ?? NaN : 1) * 10 + (ones ? CN[ones] ?? NaN : 0);
}
const NUM = "\\d{1,2}|[零〇一二兩两三四五六七八九十]{1,3}";
const PERIOD = "(凌晨|上午|早上|中午|下午|晚上|傍晚)?\\s*";
const CLOCK = new RegExp(`${PERIOD}(?:(\\d{1,2})\\s*[:：]\\s*(\\d{2})|(${NUM})\\s*[點点時](?:\\s*(半)|\\s*(${NUM})\\s*分)?)`, "g");
/**
 * Every 24-hour HH:MM a text names, with its full meaning: period (下午 3 點 = 15:00, 上午 11 點 = 11:00), minutes
 * (11 點半 = 11:30) and Chinese numerals (三點 = 03:00 or 15:00). A time without a period is either half of the day.
 */
export function storeAiClockTimes(text: string) {
  const times = new Set<string>();
  for (const m of text.matchAll(CLOCK)) {
    const hour = numberOf(m[2] ?? m[4]);
    const minute = m[3] !== undefined ? Number(m[3]) : m[5] ? 30 : m[6] ? numberOf(m[6]) : 0;
    if (!(hour >= 0 && hour <= 24) || !(minute >= 0 && minute <= 59)) continue;
    const period = m[1];
    const hours = period && /下午|晚上|傍晚/.test(period) ? [hour < 12 ? hour + 12 : hour]
      : period === "中午" ? [hour < 6 ? hour + 12 : hour]
        : period ? [hour === 12 ? 0 : hour]
          : hour >= 1 && hour < 12 ? [hour, hour + 12] : [hour];
    for (const h of hours) if (h < 24) times.add(`${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}`);
  }
  return times;
}

/**
 * M2: a member's habit is never the instruction for a booking (2026-12-06 user decision). When this turn's context
 * holds the member's habits, a confirmed new booking runs only if the customer named this time in this conversation or
 * the AI's previous reply offered it (so the member's 「好」 confirms it). Otherwise it is only previewed
 * and the AI asks the member first. Every module's book_appointment takes confirm=false as a preview that writes nothing.
 */
export function storeAiHabitBookingGuard<T extends { name: string; run: (args: unknown) => Promise<{ text: string }> }>(tool: T,
  conversation: { customerTexts: string[]; previousReply: string }): T {
  if (tool.name !== "book_appointment") return tool;
  return { ...tool, run: async (args: unknown) => {
    const input = (args ?? {}) as Record<string, unknown>;
    // The member named this very time in the conversation, or agreed to the AI's reply that offered it (Codex P1/P2):
    // another time the member mentioned (「我昨天 11 點去過」) never authorises a habitual one.
    const time = typeof input.time === "string" ? input.time : "";
    const named = [...conversation.customerTexts, conversation.previousReply].some((text) => storeAiClockTimes(text).has(time));
    if (input.confirm !== true || named) return tool.run(args);
    const preview = await tool.run({ ...input, confirm: false });
    try {
      const facts = JSON.parse(preview.text) as Record<string, unknown>;
      if (facts.executed === true) return preview;
      return { text: JSON.stringify({ ...facts, executed: false, needsCustomerConfirmation: true,
        reason: "顧客這次沒有說出時間，這個時間來自預約紀錄推測的習慣；先向顧客確認日期與時間，同意後再預約" }) };
    } catch {
      return preview;
    }
  } };
}

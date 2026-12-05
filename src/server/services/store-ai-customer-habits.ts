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

/** A clock time the customer said in words or digits (14:30, 2點, 兩點半, 十點), not just a part of the day. */
const SAID_TIME = /\d{1,2}\s*[:：]\s*\d{2}|\d{1,2}\s*[點点時]|[零〇一二兩两三四五六七八九十]{1,3}\s*[點点]/;
/** Whether a reply offered this exact time ("11:00", "11 點", "上午 11 點"; afternoon hours also as 1–12). */
function offeredTime(reply: string, time: string) {
  const [h, m] = time.split(":").map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return false;
  if (reply.includes(time) || reply.includes(time.replace(/^0/, ""))) return true;
  const half = m === 30 ? "(?:半|\\s*:\\s*30|30\\s*分)" : m === 0 ? "" : `\\s*${m}\\s*分`;
  return [h, h % 12 || 12].some((hour) => new RegExp(`(?<!\\d)${hour}\\s*[點点時]${half}`).test(reply));
}

/**
 * M2: a member's habit is never the instruction for a booking (2026-12-06 user decision). When this turn's context
 * holds the member's habits, a confirmed new booking runs only if the customer said a time in this conversation or
 * the AI's previous reply offered this exact time (so the member's 「好」 confirms it). Otherwise it is only previewed
 * and the AI asks the member first. Every module's book_appointment takes confirm=false as a preview that writes nothing.
 */
export function storeAiHabitBookingGuard<T extends { name: string; run: (args: unknown) => Promise<{ text: string }> }>(tool: T,
  conversation: { customerTexts: string[]; previousReply: string }): T {
  if (tool.name !== "book_appointment") return tool;
  return { ...tool, run: async (args: unknown) => {
    const input = (args ?? {}) as Record<string, unknown>;
    const said = conversation.customerTexts.some((text) => SAID_TIME.test(text));
    if (input.confirm !== true || said || (typeof input.time === "string" && offeredTime(conversation.previousReply, input.time))) return tool.run(args);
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

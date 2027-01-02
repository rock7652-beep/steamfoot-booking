import "server-only";
import { coursePrisma } from "@/lib/course-db";
import { courseCardCoversDate } from "@/lib/course-card-expiry";
import { cardChargeSettings, courseChargeAllowsProvider, courseChargeSettings } from "@/lib/course-charge-settings";
import { addTaiwanDuration, dayRange, toLocalDateStr } from "@/lib/date-utils";
import { MUSIC_OPENING_SELECT, readMusicOpeningCard } from "@/lib/music-opening-runtime";
import { musicTeachingSubjectId } from "@/lib/music-teaching-item";
import { resolveSportsEntitlement } from "@/lib/sports-entitlement";
import { courseMemberOpenSessionWhere, readSportsSessionRules } from "@/server/queries/course-member-reads";
import { courseCardMatchesItem } from "./music-item-compatibility";
import { cardCoversTeachingItem } from "./music-teaching-item";
import { sportsCardCoachCheck } from "./sports-card-coach";
import { readSportsTeachingTemplates } from "./sports-teaching-templates";

const USABLE_DAYS = 28, MAX_SESSIONS = 300, MAX_NAMES = 8;
/** What the eligibility rules read from a class. */
export const PLAN_SESSION_SELECT = { id: true, templateId: true, nameSnapshot: true, startsAt: true, pointCost: true, coachId: true, isTrial: true,
  template: { select: { classType: true, musicSubjectId: true } } } as const;
type PlanSession = { id: string; templateId: string; startsAt: Date; pointCost: number; coachId: string; isTrial: boolean; template: { musicSubjectId: string | null } };

/**
 * Whether a member's card can book a class, by the rules the booking transaction enforces (course-booking.ts:
 * resolveSportsEntitlement, music items, term, coach and expiry), never by comparing names: a class on the schedule
 * may be named differently from its course. Balance, seats and the booking window stay with the booking itself.
 */
export async function memberCardEligibility(storeId: string, cardIds: string[], music: boolean, course: typeof coursePrisma = coursePrisma) {
  const [rows, rules] = await Promise.all([
    course.coursePointCard.findMany({ where: { storeId, id: { in: cardIds } }, include: { musicOpeningState: { select: MUSIC_OPENING_SELECT },
      plan: { select: { chargeSettings: true, storeId: true, templateIds: true } } } }),
    readSportsSessionRules(storeId),
  ]);
  const cards = new Map(rows.map((c) => [c.id, c])), ruleOf = new Map(rules.map((r) => [r.sessionId, r]));
  const allowsCoach = sportsCardCoachCheck(course, storeId);
  const read = new Map<string, Promise<unknown>>();
  const once = <T>(key: string, work: () => Promise<T>) => {
    if (!read.has(key)) read.set(key, work());
    return read.get(key) as Promise<T>;
  };
  return async (cardId: string, s: PlanSession): Promise<boolean> => {
    const card = cards.get(cardId), rule = ruleOf.get(s.id);
    if (!card || s.isTrial || rule?.enrollment === "ASSIGNED") return false;
    if (card.termSessionIds.length && !card.termSessionIds.includes(s.id)) return false;
    // Imported opening rights are arranged by the store only.
    if (readMusicOpeningCard(card, storeId).kind !== "NATIVE" || !courseCardCoversDate(card, storeId, s.startsAt)) return false;
    if (music) {
      if (card.templateIds.length && !await once(`item:${card.id}:${s.templateId}`, () => musicTeachingSubjectId(s.templateId)
        ? cardCoversTeachingItem(course, storeId, s.templateId, card.templateIds) : courseCardMatchesItem(course, storeId, card.templateIds, s.templateId))) return false;
    } else {
      const subjectId = s.template.musicSubjectId;
      const compatibleTemplateIds = await once(`subject:${subjectId}`, () => readSportsTeachingTemplates(course, storeId, subjectId));
      if (!resolveSportsEntitlement({ ...card, templateRestricted: card.requestKey.startsWith("no-show-makeup:") }, { templateId: s.templateId, subjectId,
        pointCost: s.pointCost, enrollment: rule?.enrollment === "OPEN" ? "OPEN" : null, legacyPlanId: rule?.planId ?? null, compatibleTemplateIds }).eligible) return false;
    }
    const saved = cardChargeSettings(card);
    if (saved == null) return true;
    const charge = courseChargeSettings.safeParse(saved);
    return charge.success && (!music && rule ? allowsCoach(card, s) : courseChargeAllowsProvider(charge.data, s.coachId));
  };
}

/** For each card, the classes on the coming schedule it can book, named exactly as the schedule names them. */
export async function memberCardClasses(storeId: string, cardIds: string[], music: boolean, course: typeof coursePrisma = coursePrisma, now = Date.now()) {
  const assigned = (await readSportsSessionRules(storeId)).filter((r) => r.enrollment === "ASSIGNED").map((r) => r.sessionId);
  const range = { start: new Date(now), end: dayRange(addTaiwanDuration(toLocalDateStr(new Date(now)), USABLE_DAYS, "DAY")).end };
  const [sessions, eligible] = await Promise.all([
    course.courseSession.findMany({ where: courseMemberOpenSessionWhere(storeId, range, assigned), select: PLAN_SESSION_SELECT,
      orderBy: { startsAt: "asc" }, take: MAX_SESSIONS }),
    memberCardEligibility(storeId, cardIds, music, course),
  ]);
  const all = new Set(sessions.map((s) => s.nameSnapshot));
  const result = new Map<string, string[] | string>();
  for (const id of cardIds) {
    const names = new Set<string>();
    for (const s of sessions) if (!names.has(s.nameSnapshot) && await eligible(id, s)) names.add(s.nameSnapshot);
    // Said once rather than listed for every card, so several unrestricted plans stay within the request size.
    result.set(id, !names.size ? "近期課表沒有可自行預約的適用課程，需由門市確認"
      : names.size === all.size ? "近期課表上所有開放自行預約的課程"
        : [...names].slice(0, MAX_NAMES).concat(names.size > MAX_NAMES ? [`等共 ${names.size} 種課程`] : []));
  }
  return result;
}

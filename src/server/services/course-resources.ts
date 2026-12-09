import { courseChargeAllowsProvider, courseChargeSettings, courseChargeSnapshot } from "@/lib/course-charge-settings";
import { courseDisplayName } from "@/lib/course-template-presentation";
import "server-only";
import {sportsStagingEnabled} from "@/lib/sports-staging";
import { courseCardMatchesItem } from "./music-item-compatibility";
import "server-only";
import {musicTeachingSubjectId} from "@/lib/music-teaching-item";
import {readMusicTeachingItem,musicTeachingQualifications} from "./music-teaching-item";
import type { Prisma } from "../../../generated/course-client";
import { AppError, handleActionError } from "@/lib/errors";
import { formatTWDateTime } from "@/lib/date-utils";

export type CourseConflict = { id: string; name: string; startsAt: string; capacity: number };
export class ResourceConflict extends AppError {
  constructor(message: string, public conflicts: CourseConflict[]) { super("CONFLICT", message); this.conflicts = conflicts.map(row => ({ ...row, name: courseDisplayName(row.name) })); }
}
export function handleCourseActionError(error: unknown) {
  if(error instanceof Error && error.message.includes("SPACE_RENTAL_CONFLICT")) return {success:false as const,error:"此空間已有租借或課程，請換時間或空間",conflicts:[] as CourseConflict[]};
  if(error instanceof Error && error.message.includes("SPACE_RENTAL_USAGE")) return {success:false as const,error:"此空間仍有未結束的租借，請先處理租借再停用",conflicts:[] as CourseConflict[]};
  if (error instanceof ResourceConflict) return { success: false as const, error: error.message, conflicts: error.conflicts };
  // Keep the database's started-course compensation guard, including races at
  // the start time, but explain its refusal instead of returning a generic error.
  if (error instanceof Error && /Cannot change compensation (?:snapshot|identity) of a started course/.test(error.message)) {
    return { success: false as const, error: "課程已開始，為保留鐘點費紀錄，無法變更上課時間或老師（包含恢復原時段）。", conflicts: [] as CourseConflict[] };
  }
  return { ...handleActionError(error), conflicts: [] as CourseConflict[] };
}
export async function assertNoCourseResourceUse(tx: Pick<Prisma.TransactionClient,"courseSession">, storeId: string,
  resource: { roomId?: string; coachId?: string; templateIds?: string[]; capacity?: number }, now = new Date()) {
  const sessions = await tx.courseSession.findMany({where: {storeId,cancelledAt:null,endsAt:{gt:now},
    ...(resource.roomId ? {roomId:resource.roomId} : {}), ...(resource.coachId ? {coachId:resource.coachId}:{}),
    ...(resource.templateIds ? {templateId:{in:resource.templateIds}} : {}),
    ...(resource.capacity !== undefined ? {capacity:{gt:resource.capacity}} : {})},
    select:{id:true,nameSnapshot:true,startsAt:true,capacity:true}, orderBy:{startsAt:"asc"}});
  if (sessions.length) throw new ResourceConflict(`尚有 ${sessions.length} 堂未結束課程（含進行中），請先處理排課後重試：${formatTWDateTime(sessions[0].startsAt)} ${courseDisplayName(sessions[0].nameSnapshot)}`,
    sessions.map(s=>({id:s.id,name:s.nameSnapshot,startsAt:s.startsAt.toISOString(),capacity:s.capacity})));
}
/** Called under the same Store row lock by all scheduling/resource writers. */
export async function assertCourseResources(tx: Pick<Prisma.TransactionClient,"$queryRaw"|"courseRoom"|"courseTemplate"|"musicSubject"|"coursePointPlan">, storeId: string,
  input: {templateId:string;roomId:string;coachId:string;capacity:number;requireMusicSubject?:boolean}, previous?: {templateId:string;coachId:string;chargeSnapshot?:unknown}) {
  const charge=courseChargeSnapshot.safeParse(previous?.chargeSnapshot);
  if (charge.success && !courseChargeAllowsProvider(charge.data.settings, input.coachId)) {
    // An older trial may have captured a teacher list before its fee switched to subject qualifications.
    const canUseCurrentPolicy = charge.data.isTrial
      && charge.data.settings.providerScope === undefined
      && previous?.templateId === input.templateId;
    const plan = canUseCurrentPolicy ? await tx.coursePointPlan.findFirst({
      where: { storeId, id: charge.data.planId, isActive: true },
      select: { chargeSettings: true },
    }) : null;
    const currentSettings = courseChargeSettings.safeParse(plan?.chargeSettings);
    if (!currentSettings.success || currentSettings.data.providerScope !== "QUALIFIED") {
      throw new AppError("VALIDATION", "此收費方式未開放所選授課人員");
    }
  }
  const [room, template, staff] = await Promise.all([
    tx.courseRoom.findFirst({where:{id:input.roomId,storeId,isActive:true}}),
    musicTeachingSubjectId(input.templateId)?readMusicTeachingItem(tx,storeId,input.templateId):tx.courseTemplate.findFirst({where:{id:input.templateId,storeId},include:{musicSubject:{select:{isActive:true}}}}),
    tx.$queryRaw<Array<{courseCoachEnabled:boolean;courseQualificationsConfirmed:boolean;courseQualifiedTemplateIds:string[]}>>`
      SELECT "courseCoachEnabled","courseQualificationsConfirmed","courseQualifiedTemplateIds" FROM "Staff"
      WHERE id=${input.coachId} AND "storeId"=${storeId} AND status::text='ACTIVE'`
  ]);
  if (!room || !template || !staff[0]?.courseCoachEnabled) throw new AppError("VALIDATION","請選擇本店啟用教室及具授課人員身分的人員");
  if(input.requireMusicSubject && (!template.musicSubjectId || !template.musicSubject?.isActive))throw new AppError("VALIDATION","請選擇已連結啟用教學項目的音樂課程");
  if ((!previous || previous.templateId !== input.templateId) && (!template.isActive || template.visibility === 'OFF' || template.musicSubject?.isActive===false)) throw new AppError("VALIDATION","下架課程不可新增使用");
  const fitnessSubject=(await sportsStagingEnabled(storeId))&&template.musicSubject?await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM "StoreFeatureEntitlement" WHERE "storeId"=${storeId} AND "featureKey"='business.fitness' AND status::text='ENABLED'`:[];
  const qualificationIds=template.musicSubjectId&&!fitnessSubject.length?await musicTeachingQualifications(tx,storeId,{id:input.templateId,musicSubjectId:template.musicSubjectId}):[input.templateId];
  const unchanged = previous?.coachId === input.coachId && previous.templateId === input.templateId;
  const coach = staff[0];
  if ((!unchanged || coach.courseQualificationsConfirmed) && (!coach.courseQualificationsConfirmed || !qualificationIds.some(id=>coach.courseQualifiedTemplateIds.includes(id)))) throw new AppError("VALIDATION","授課人員尚未具備本課程授課資格，請先由店長一次設定可教課程");
}

import {readProgressDeductedLeaveIds} from '@/server/services/course-progress-deducted-leaves';
import {readCourseProgressMakeups} from '@/server/services/course-progress-makeups';
import {progressBookingSelect,progressBookingWhere} from '@/server/services/course-card-progress-projection';
import "server-only";
import type {PlanUsageDate} from "@/lib/plan-usage-progress";
export type CoursePlanDateGrid={total:number;dates:string[];voidedDates?:string[];completed?:PlanUsageDate[]};
import { coursePrisma } from "@/lib/course-db";
import { courseSessionAdjustmentRecords } from "@/server/services/course-session-adjustment-records";
import { activeSessionAdjustments, type SessionAdjustmentRecord } from "@/lib/plan-session-adjustment";
import { dayRange } from "@/lib/date-utils";

/** Display only. Caller derives the learner/card IDs from a verified member
 * session or phone grant (rechecked after reading). Never infer attendance from a
 * reservation or reconstruct a purchased quantity from the current balance. */
export async function readCoursePhonePlanGrids(storeId: string, customerId: string, cardIds: string[], adjustments?: SessionAdjustmentRecord[], authorizedLearnerIds?: string[]) {
  if (!cardIds.length) return new Map<string, CoursePlanDateGrid>();
  const allowed=new Set(authorizedLearnerIds??[customerId]);
  if(!allowed.has(customerId))return new Map<string, CoursePlanDateGrid>();
  // Display-only reads share the normal pool queue with portal history and
  // other learners. An interactive transaction can time out waiting for the
  // sole connection even while those reads are healthy (P2028).
  const tx = coursePrisma;
  const deductedLeaveIds = await readProgressDeductedLeaveIds(tx,storeId,cardIds);
  const [cards, records] = await Promise.all([
    tx.coursePointCard.findMany({
      where: { storeId, id: { in: cardIds }, unit: "SESSION", musicOpeningStateRequired: false, members: { some: { storeId, customerId:authorizedLearnerIds?{in:[...allowed]}:customerId } } },
      select: { id: true, members:{select:{customerId:true}}, entries: { where: { kind: "GRANT" }, select: { points: true } }, bookings: {
        where: { storeId, ...(authorizedLearnerIds?{}:{customerId}), ...progressBookingWhere(deductedLeaveIds), session: { cancelledAt: null } },
        select: progressBookingSelect,
        orderBy: [{ session: { startsAt: "asc" } }, { id: "asc" }], take: 501,
      } },
    }),
    adjustments ?? courseSessionAdjustmentRecords(tx, storeId, cardIds),
  ]);
  const makeups=await readCourseProgressMakeups(tx,storeId,cards.flatMap(c=>c.bookings));
  const active=activeSessionAdjustments(records);
  const manual = active.filter(row => allowed.has(row.customerId) && row.operation === "BACKFILL" && row.occurredOn);
  const voids=active.filter(row=>allowed.has(row.customerId)&&row.operation==='VOID');
  const result = new Map<string, CoursePlanDateGrid>();
  for (const card of cards) {
    // Never present one learner's dates as the complete shared-plan grid. All
    // members and all dated usage must be within the verified viewer scope.
    if(card.members?.some(member=>!allowed.has(member.customerId))||
      (authorizedLearnerIds&&card.bookings.some(row=>!row.customerId||!allowed.has(row.customerId)))||
      active.some(row=>row.cardId===card.id&&(row.operation==='BACKFILL'||row.operation==='VOID')&&!allowed.has(row.customerId)))continue;
    const total = card.entries.reduce((sum, entry) => sum + entry.points, 0);
    if (!Number.isSafeInteger(total) || total < 1 || total > 500 || card.bookings.length > 500) continue;
    const uses: Array<{id:string;customerName?:string;date:string;quantity:number;usageKind?:PlanUsageDate['usageKind'];makeup?:PlanUsageDate['makeup']}> = [
      ...card.bookings.map(row => ({ id:row.id, customerName:row.customerName, date: row.session.startsAt.toISOString(), quantity: row.pointCost, ...(row.status==='NO_SHOW'?{usageKind:'NO_SHOW' as const}:row.status==='CANCELLED'?{usageKind:'LEAVE' as const}:{}), ...(makeups.has(row.id)?{makeup:makeups.get(row.id)}:{}) })),
      ...manual.filter(row => row.cardId === card.id).map(row => ({ id:row.id, customerName:row.customerName, date: dayRange(row.occurredOn!).start.toISOString(), quantity: row.quantity })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    const cardVoids=voids.filter(row=>row.cardId===card.id);
    // Inconsistent historical quantities need a staff check, never extra cells
    // or a silent truncation that changes the purchased plan.
    if (uses.some(row => !Number.isSafeInteger(row.quantity) || row.quantity < 1) || cardVoids.some(row=>!Number.isSafeInteger(row.quantity)||row.quantity<1||!Number.isFinite(Date.parse(row.recordedAt))) || uses.reduce((sum, row) => sum + row.quantity, 0)+cardVoids.reduce((sum,row)=>sum+row.quantity,0) > total) continue;
    const voidedDates=cardVoids.flatMap(row=>Array.from({length:row.quantity},()=>row.recordedAt));
    result.set(card.id, { total, completed:uses.flatMap(row=>Array.from({length:row.quantity},(_,i)=>({id:`${row.id}:${i}`,date:row.date,customerName:row.customerName,...(row.usageKind?{usageKind:row.usageKind}:{}),...(row.makeup?{makeup:row.makeup}:{})}))), dates: uses.flatMap(row => Array.from({ length: row.quantity }, () => row.date)),...(voidedDates.length?{voidedDates}:{}) });
  }
  return result;
}

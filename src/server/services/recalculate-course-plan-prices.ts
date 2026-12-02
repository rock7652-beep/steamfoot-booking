import "server-only";
import type { Prisma } from "../../../generated/course-client";
import { AppError } from "@/lib/errors";
import { courseChargeSnapshot } from "@/lib/course-charge-settings";
import { toLocalMonthStr } from "@/lib/date-utils";
import { correctCoursePurchaseAmount } from "./correct-course-purchase-amount";
import { recalculateCourseFinancialHistory, refreshCourseSettlementMonths } from "./course-financial-recalculation";
type Client = Prisma.TransactionClient;
/** A financial price correction updates existing sales and their calculation basis atomically. */
export async function recalculateCoursePlanPrices(tx: Client, actor: {
    storeId: string;
    userId: string;
}, planId: string, previousPrice: number, price: number, authorizeAmountCorrection?:()=>Promise<unknown>) {
    if (previousPrice === price)
        return;
    const sessions = await tx.$queryRaw<Array<{
        id: string;
        chargeSnapshot: unknown;
    }>> `
    SELECT id,"chargeSnapshot" FROM "CourseSession"
    WHERE "storeId"=${actor.storeId} AND "chargeSnapshot"->>'planId'=${planId} AND "cancelledAt" IS NULL FOR UPDATE`;
    for (const session of sessions) {
        const parsed = courseChargeSnapshot.safeParse(session.chargeSnapshot);
        if (!parsed.success)
            throw new AppError("CONFLICT", "相關課程的收費資料待核對，尚未變更金額");
        const prior = parsed.data;
        // A group charge may contain multiple units of the same single price.
        const units = previousPrice > 0 ? prior.price / previousPrice : 1;
        if (!Number.isSafeInteger(units) || units < 1)
            throw new AppError("CONFLICT", "相關課程的收費人數待核對，尚未變更金額");
        const updated = { ...prior, price: price * units, trialFeeBase: price * units };
        await tx.$executeRaw `UPDATE "CourseSession" SET "chargeSnapshot"=${JSON.stringify(updated)}::jsonb WHERE "storeId"=${actor.storeId} AND id=${session.id}`;
        await tx.$executeRaw `
      INSERT INTO "AuditLog" (id,"actorUserId","storeId",module,"targetType","targetId",action,"beforeJson","afterJson")
      VALUES (${crypto.randomUUID()},${actor.userId},${actor.storeId},'COURSE','CourseSession',${session.id},'REPRICE_FEE_BASE',
        ${JSON.stringify(prior)}::jsonb,${JSON.stringify(updated)}::jsonb)`;
    }
    const plan = await tx.coursePointPlan.findFirstOrThrow({ where: { id: planId, storeId: actor.storeId } });
    await tx.$executeRaw `
    UPDATE "CourseCompensationSnapshot" snap
    SET rule=snap.rule || jsonb_build_object('recalculatedPlanUnitPrices',
      COALESCE(snap.rule->'recalculatedPlanUnitPrices','{}'::jsonb) || jsonb_build_object(${planId}::text,${price}::numeric/${plan.points}::numeric)) ||
      jsonb_build_object('recalculatedCardUnitPrices',COALESCE((
        SELECT jsonb_object_agg(entry.key,entry.value)
        FROM jsonb_each(COALESCE(snap.rule->'recalculatedCardUnitPrices','{}'::jsonb)) entry
        WHERE NOT EXISTS (SELECT 1 FROM "CoursePointCard" card WHERE card."storeId"=snap."storeId" AND card.id=entry.key AND card."planId"=${planId})
      ),'{}'::jsonb))
    WHERE snap."storeId"=${actor.storeId} AND EXISTS (
      SELECT 1 FROM "CourseBooking" b JOIN "CoursePointCard" card ON card.id=b."cardId" AND card."storeId"=b."storeId"
      WHERE b."storeId"=snap."storeId" AND b."sessionId"=snap."sessionId" AND card."planId"=${planId})`;
    const purchases = await tx.coursePurchase.findMany({ where: { storeId: actor.storeId, planId, status: "CONFIRMED" }, orderBy: { id: "asc" } });
    if(purchases.some(purchase=>purchase.price!==price))await authorizeAmountCorrection?.();
    const tuitionRows=await tx.$queryRaw<Array<{purchaseId:string;due:number}>>`
      SELECT "purchaseId",due FROM "CourseMusicTuition" WHERE "storeId"=${actor.storeId} AND "purchaseId"=ANY(${purchases.map(p=>p.id)}::text[]) FOR UPDATE`;
    const tuitionByPurchase=new Map(tuitionRows.map(row=>[row.purchaseId,row]));
    for (const purchase of purchases) {
        if (purchase.points !== plan.points || purchase.unit !== plan.unit)
            throw new AppError("CONFLICT", "已售方案堂數與目前方案不同，請從原交易更正金額");
        const tuition=tuitionByPurchase.get(purchase.id);
        if(tuition){
          const partiallyPaid=purchase.price<tuition.due;
          if(partiallyPaid&&price<purchase.price)throw new AppError("CONFLICT","新約定學費低於已收款，請先從交易明細核對實收");
          await tx.$executeRaw`UPDATE "CourseMusicTuition" SET due=${price} WHERE "storeId"=${actor.storeId} AND "purchaseId"=${purchase.id}`;
          await tx.$executeRaw`
            INSERT INTO "AuditLog" (id,"actorUserId","storeId",module,"targetType","targetId",action,"beforeJson","afterJson")
            VALUES (${crypto.randomUUID()},${actor.userId},${actor.storeId},'COURSE','CourseMusicTuition',${purchase.id},'CORRECT_TUITION_DUE',
              ${JSON.stringify({due:tuition.due,received:purchase.price})}::jsonb,${JSON.stringify({due:price,received:partiallyPaid?purchase.price:price})}::jsonb)`;
          if(partiallyPaid)continue;
        }
        await correctCoursePurchaseAmount(tx, actor, purchase.id, { price, expectedPrice: purchase.price }, "修改收費方式後同步更正歷史金額", false);
    }
    const recalculation = await recalculateCourseFinancialHistory(tx, actor, { planId });
    await refreshCourseSettlementMonths(tx, actor, [...recalculation.months, ...purchases.flatMap(p => p.confirmedAt ? [toLocalMonthStr(p.confirmedAt)] : [])], "修改收費方式後同步重算營收與月結");
}

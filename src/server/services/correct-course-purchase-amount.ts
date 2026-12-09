import "server-only";
import type { Prisma } from "../../../generated/course-client";
import { AppError } from "@/lib/errors";
import { toLocalMonthStr } from "@/lib/date-utils";
import { lockCashDay } from "./cash-day";
import { refreshCourseSettlementMonths } from "./course-financial-recalculation";
type Correction = {
    price: number;
    expectedPrice: number;
    receiptId?: string;
};
/** Called inside the authorized purchase edit's store transaction. */
export async function correctCoursePurchaseAmount(tx: Prisma.TransactionClient, actor: {
    storeId: string;
    userId: string;
}, purchaseId: string, input: Correction, reason: string, refreshSettlement = true) {
    const order = await tx.coursePurchase.findFirstOrThrow({ where: { storeId: actor.storeId, id: purchaseId }, include: { refunds: true } });
    if (order.price === input.price)
        return;
    if (order.price !== input.expectedPrice)
        throw new AppError("CONFLICT", "金額已更新，請重新開啟交易核對");
    if (!Number.isSafeInteger(input.price) || input.price < 0 || input.price > 10000000)
        throw new AppError("VALIDATION", "請輸入非負整數金額");
    if (order.status !== "CONFIRMED" || !order.confirmedAt)
        throw new AppError("BUSINESS_RULE", "請先核帳後再更正實收");
    if (order.refunds.length)
        throw new AppError("CONFLICT", "此筆已有退款，請先核對收退款明細");
    const receipts = await tx.$queryRaw<Array<{
        id: string;
        amount: number;
        paidAt: Date;
    }>> `
    SELECT id,amount,"paidAt" FROM "CourseMusicReceipt" WHERE "storeId"=${actor.storeId} AND "purchaseId"=${purchaseId} ORDER BY "paidAt",id FOR UPDATE`;
    const receipt = input.receiptId ? receipts.find(r => r.id === input.receiptId) : receipts.length === 1 ? receipts[0] : undefined;
    if (input.receiptId && !receipt)
        throw new AppError("CONFLICT", "所選收款不屬於本筆交易");
    if (receipts.length > 1 && !receipt)
        throw new AppError("VALIDATION", "請選擇需要更正的收款明細");
    if (receipts.length && receipts.reduce((total, r) => total + r.amount, 0) !== order.price)
        throw new AppError("CONFLICT", "分次收款合計與交易不一致");
    const previousAmount = receipt?.amount ?? order.price;
    const correctedAmount = previousAmount + input.price - order.price;
    if (correctedAmount < 0 || receipt && correctedAmount === 0)
        throw new AppError("VALIDATION", "所選收款更正後須大於零，請核對金額");
    const cashId = receipt ? "music-receipt:" + receipt.id : "course-purchase:" + purchaseId;
    const cash = await tx.$queryRaw<Array<{
        amount: unknown;
        paymentMethod: string;
        entryDate: Date;
        type: string;
    }>> `
    SELECT amount,"paymentMethod","entryDate",type FROM "CashbookEntry" WHERE "storeId"=${actor.storeId} AND id=${cashId} FOR UPDATE`;
    if (cash.length !== 1 || Number(cash[0].amount) !== previousAmount || cash[0].type !== "INCOME")
        throw new AppError("CONFLICT", "原收款紀錄不一致，尚未更正");
    if (cash[0].paymentMethod === "CASH")
        await lockCashDay(tx, actor.storeId, cash[0].entryDate, { requireOpen: true, allowClosedSupplement: true });
    // Correct a receipt without replacing an independently agreed tuition/discount basis.
    const correctedListPrice = receipt || order.listPrice !== null && order.listPrice !== order.price
        ? order.listPrice ?? input.price : input.price;
    const developer = Math.min(input.price, order.developerProfitSnapshot ?? 0);
    await tx.coursePurchase.update({ where: { id: purchaseId }, data: { ...(input.price===0?{paymentMethod:"DISCOUNT"}:order.paymentMethod==="DISCOUNT"?{paymentMethod:"OTHER"}:{}),price: input.price, listPrice: correctedListPrice, discountKind: "AMOUNT", discountValue: Math.max(0,correctedListPrice-input.price), storeCostSnapshot: input.price - developer, developerProfitSnapshot: developer } });
    await tx.$executeRaw `UPDATE "CashbookEntry" SET amount=${correctedAmount},"updatedAt"=now() WHERE "storeId"=${actor.storeId} AND id=${cashId}`;
    if (receipt) {
        const terms = await tx.$queryRaw<Array<{
            due: number;
        }>> `SELECT due FROM "CourseMusicTuition" WHERE "storeId"=${actor.storeId} AND "purchaseId"=${purchaseId}`;
        if (!terms.length || input.price > terms[0].due)
            throw new AppError("VALIDATION", "更正後累計實收超過約定學費，請先核對學費");
        await tx.$executeRaw `UPDATE "CourseMusicReceipt" SET amount=${correctedAmount} WHERE "storeId"=${actor.storeId} AND id=${receipt.id}`;
    }
    if(order.cardId){
        await tx.$executeRaw`
          UPDATE "CourseCompensationSnapshot" snap
          SET rule=snap.rule || jsonb_build_object('recalculatedCardUnitPrices',
            COALESCE(snap.rule->'recalculatedCardUnitPrices','{}'::jsonb) || jsonb_build_object(${order.cardId}::text,${correctedListPrice}::numeric/${order.points}::numeric))
          WHERE snap."storeId"=${actor.storeId} AND EXISTS (
            SELECT 1 FROM "CourseBooking" b WHERE b."storeId"=snap."storeId" AND b."sessionId"=snap."sessionId" AND b."cardId"=${order.cardId})`;
    }
    const months = await tx.$queryRaw<Array<{
        month: string;
    }>> `
    SELECT DISTINCT to_char(s."startsAt" AT TIME ZONE 'Asia/Taipei','YYYY-MM') AS month
    FROM "CourseBooking" b JOIN "CourseSession" s ON s."storeId"=b."storeId" AND s.id=b."sessionId"
    WHERE b."storeId"=${actor.storeId} AND b."cardId"=${order.cardId}`;
    if (refreshSettlement)
        await refreshCourseSettlementMonths(tx, actor, [toLocalMonthStr(order.confirmedAt), ...months.map(row => row.month), ...(receipt ? [toLocalMonthStr(receipt.paidAt)] : [])], reason);
    await tx.$executeRaw `
    INSERT INTO "AuditLog" (id,"actorUserId","storeId",module,"targetType","targetId",action,summary,"beforeJson","afterJson")
    VALUES (${crypto.randomUUID()},${actor.userId},${actor.storeId},'COURSE','CoursePurchase',${purchaseId},'CORRECT_AMOUNT',${reason},
      ${JSON.stringify({ price: order.price, listPrice: order.listPrice, storeCostSnapshot: order.storeCostSnapshot, developerProfitSnapshot: order.developerProfitSnapshot, cashId, receiptAmount: previousAmount })}::jsonb,
      ${JSON.stringify({ price: input.price, listPrice: correctedListPrice, storeCostSnapshot: input.price - developer, developerProfitSnapshot: developer, cashId, receiptAmount: correctedAmount })}::jsonb)`;
}

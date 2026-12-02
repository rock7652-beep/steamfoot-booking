import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Prisma } from "../../generated/course-client";
const refresh = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/course-financial-recalculation", () => ({ refreshCourseSettlementMonths: refresh, recalculateCourseFinancialHistory: async()=>({months:["2026-11"],sessions:1}) }));
import {recalculateCoursePlanPrices} from "@/server/services/recalculate-course-plan-prices";
import { correctCoursePurchaseAmount } from "@/server/services/correct-course-purchase-amount";
let db: PGlite;
beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
 CREATE TABLE "CoursePurchase"(id text,"storeId" text,"cardId" text,price int,"listPrice" int,points int,unit text,"storeCostSnapshot" int,"developerProfitSnapshot" int,status text,"confirmedAt" timestamptz,"discountKind" text,"discountValue" int);
 CREATE TABLE "CourseMusicReceipt"(id text,"storeId" text,"purchaseId" text,amount int,"paidAt" timestamptz);
 CREATE TABLE "CourseMusicTuition"("storeId" text,"purchaseId" text,due int);
 CREATE TABLE "CoursePurchaseRefund"("storeId" text,"purchaseId" text,amount int);
 CREATE TABLE "CashbookEntry"(id text,"storeId" text,amount int,"entryDate" date,type text,"paymentMethod" text,"updatedAt" timestamptz);
 CREATE TABLE "CourseBooking"("storeId" text,"sessionId" text,"cardId" text);
 CREATE TABLE "CourseSession"(id text,"storeId" text,"startsAt" timestamptz,"chargeSnapshot" jsonb,"cancelledAt" timestamptz);
 CREATE TABLE "CourseCompensationSnapshot"("storeId" text,"sessionId" text,rule jsonb);
 CREATE TABLE "CoursePointCard"(id text,remaining int,"storeId" text,"planId" text);
 CREATE TABLE "CoursePointPlan"(id text,"storeId" text,price int,points int,unit text);
 CREATE TABLE "AuditLog"(id text,"actorUserId" text,"storeId" text,module text,"targetType" text,"targetId" text,action text,summary text,"beforeJson" jsonb,"afterJson" jsonb);
 `);
}, 30000);
afterAll(() => db.close());
const raw = async (parts: TemplateStringsArray, ...values: unknown[]) => (await db.query(parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""), values)).rows;
const tx = {
    coursePointPlan:{findFirstOrThrow:async()=> (await db.query('SELECT * FROM "CoursePointPlan"')).rows[0]}, $queryRaw: raw, $executeRaw: raw, coursePurchase: {
        findMany: async()=> (await db.query(`SELECT *, 'plan' AS "planId" FROM "CoursePurchase"`)).rows,
        findFirstOrThrow: async ({ where }: {
            where: {
                id: string;
                storeId: string;
            };
        }) => {
            const row = (await db.query<{
                confirmedAt: string;
            }>(`SELECT * FROM "CoursePurchase" WHERE id=$1 AND "storeId"=$2`, [where.id, where.storeId])).rows[0];
            if (!row)
                throw Error("Not found");
            const refunds = (await db.query(`SELECT * FROM "CoursePurchaseRefund" WHERE "purchaseId"=$1 AND "storeId"=$2`, [where.id, where.storeId])).rows;
            return { ...row, confirmedAt: new Date(row.confirmedAt), refunds };
        },
        update: async ({ where, data }: {
            where: {
                id: string;
            };
            data: Record<string, unknown>;
        }) => {
            const columns = Object.keys(data);
            await db.query(`UPDATE "CoursePurchase" SET ${columns.map((key, i) => `"${key}"=$${i + 1}`).join(',')} WHERE id=$${columns.length + 1}`, [...Object.values(data), where.id]);
        }
    } } as unknown as Prisma.TransactionClient;
const actor = { storeId: "store", userId: "owner" };
beforeEach(async () => {
    refresh.mockReset();
    await db.exec(`TRUNCATE "CoursePointPlan","CourseCompensationSnapshot","CoursePurchase","CoursePurchaseRefund","CourseMusicReceipt","CourseMusicTuition","CashbookEntry","CourseBooking","CourseSession","CoursePointCard","AuditLog";
 INSERT INTO "CoursePurchase" VALUES ('order','store','card',8000,15000,10,'SESSION',7500,500,'CONFIRMED','2026-11-17T10:00Z','AMOUNT',7000);
 INSERT INTO "CashbookEntry" VALUES ('course-purchase:order','store',8000,'2026-11-17','INCOME','OTHER',now());
 INSERT INTO "CoursePointCard" VALUES ('card',9,'store','plan');
 INSERT INTO "CoursePointPlan" VALUES ('plan','store',7000,10,'SESSION');
 INSERT INTO "CourseSession" VALUES ('lesson','store','2026-11-20T11:00Z',NULL,NULL);
 INSERT INTO "CourseBooking" VALUES ('store','lesson','card');
 INSERT INTO "CourseCompensationSnapshot" VALUES ('store','lesson','{"mode":"SHARE","value":50,"recalculatedPlanUnitPrices":{"plan":800}}');`);
});
it('corrects original revenue and fee basis together, preserving commission and quota', async () => {
    await correctCoursePurchaseAmount(tx, actor, 'order', { price: 7000, expectedPrice: 8000 }, '金額登錯');
    const row = (await db.query('SELECT price,"listPrice","storeCostSnapshot","developerProfitSnapshot" FROM "CoursePurchase"')).rows[0];
    expect((await db.query<{rule:{recalculatedCardUnitPrices:Record<string,number>}}>('SELECT rule FROM "CourseCompensationSnapshot"')).rows[0].rule.recalculatedCardUnitPrices.card).toBe(700);
    expect(row).toEqual({ price: 7000, listPrice: 7000, storeCostSnapshot: 6500, developerProfitSnapshot: 500 });
    expect((await db.query('SELECT amount,"entryDate" FROM "CashbookEntry"')).rows).toEqual([{ amount: 7000, entryDate: new Date('2026-11-17') }]);
    expect((await db.query('SELECT remaining FROM "CoursePointCard"')).rows).toEqual([{ remaining: 9 }]);
    expect(refresh).toHaveBeenCalledWith(tx, actor, ['2026-11', '2026-11'], '金額登錯');
});
it('retrying the committed correction does not add another receipt or audit', async () => {
    const input = { price: 7000, expectedPrice: 8000 };
    await correctCoursePurchaseAmount(tx, actor, 'order', input, '金額登錯');
    await correctCoursePurchaseAmount(tx, actor, 'order', input, '金額登錯');
    expect((await db.query('SELECT * FROM "CashbookEntry"')).rows).toHaveLength(1);
    expect((await db.query('SELECT * FROM "AuditLog"')).rows).toHaveLength(1);
});
it('rejects stale amounts before writing', async () => {
    await expect(correctCoursePurchaseAmount(tx, actor, 'order', { price: 7000, expectedPrice: 9000 }, '登錯')).rejects.toThrow('已更新');
    expect((await db.query('SELECT amount FROM "CashbookEntry"')).rows).toEqual([{ amount: 8000 }]);
});
it('rejects another store without any financial writes', async () => {
    await expect(correctCoursePurchaseAmount(tx, { ...actor, storeId: 'other' }, 'order', { price: 7000, expectedPrice: 8000 }, '登錯')).rejects.toThrow();
    expect((await db.query('SELECT * FROM "AuditLog"')).rows).toHaveLength(0);
});
it('rejects an inconsistent ledger and keeps every amount intact', async () => {
    await db.exec('UPDATE "CashbookEntry" SET amount=7999');
    await expect(correctCoursePurchaseAmount(tx, actor, 'order', { price: 7000, expectedPrice: 8000 }, '登錯')).rejects.toThrow('不一致');
    expect((await db.query('SELECT price FROM "CoursePurchase"')).rows).toEqual([{ price: 8000 }]);
});
it('updates a single music installment using its original receipt and payment date', async () => {
    await db.exec(`DELETE FROM "CashbookEntry";
 INSERT INTO "CourseMusicReceipt" VALUES ('r','store','order',8000,'2026-11-17T05:00Z');
 INSERT INTO "CourseMusicTuition" VALUES ('store','order',8000);
 INSERT INTO "CashbookEntry" VALUES ('music-receipt:r','store',8000,'2026-11-17','INCOME','OTHER',now());`);
    await correctCoursePurchaseAmount(tx, actor, 'order', { price: 7000, expectedPrice: 8000 }, '登錯');
    expect((await db.query('SELECT amount FROM "CourseMusicReceipt"')).rows).toEqual([{ amount: 7000 }]);
    expect((await db.query('SELECT due FROM "CourseMusicTuition"')).rows).toEqual([{ due: 8000 }]);
    expect((await db.query('SELECT amount FROM "CashbookEntry"')).rows).toEqual([{ amount: 7000 }]);
});

it('changing a plan price updates its existing sale, calculation basis and original receipt together',async()=>{
 await recalculateCoursePlanPrices(tx,actor,'plan',8000,7000);
 expect((await db.query('SELECT price FROM "CoursePurchase"')).rows).toEqual([{price:7000}]);
 expect((await db.query('SELECT amount FROM "CashbookEntry"')).rows).toEqual([{amount:7000}]);
 const rule=(await db.query<{rule:{recalculatedPlanUnitPrices:Record<string,number>}}>('SELECT rule FROM "CourseCompensationSnapshot"')).rows[0].rule;
 expect(rule.recalculatedPlanUnitPrices.plan).toBe(700);
 expect(refresh).toHaveBeenCalled();
});

it('changes an unpaid tuition balance without inventing another customer payment',async()=>{
 await db.exec(`UPDATE "CoursePurchase" SET price=4000,"storeCostSnapshot"=3500;
 DELETE FROM "CashbookEntry";
 INSERT INTO "CashbookEntry" VALUES ('music-receipt:partial','store',4000,'2026-11-17','INCOME','OTHER',now());
 INSERT INTO "CourseMusicReceipt" VALUES ('partial','store','order',4000,'2026-11-17T05:00Z');
 INSERT INTO "CourseMusicTuition" VALUES ('store','order',8000);`);
 await recalculateCoursePlanPrices(tx,actor,'plan',8000,7000);
 expect((await db.query('SELECT price FROM "CoursePurchase"')).rows).toEqual([{price:4000}]);
 expect((await db.query('SELECT amount FROM "CashbookEntry"')).rows).toEqual([{amount:4000}]);
 expect((await db.query('SELECT amount FROM "CourseMusicReceipt"')).rows).toEqual([{amount:4000}]);
 expect((await db.query('SELECT due FROM "CourseMusicTuition"')).rows).toEqual([{due:7000}]);
});
it('requires sensitive financial authorization before changing existing sale amounts',async()=>{
 await db.exec('BEGIN');
 const authorize=vi.fn().mockRejectedValue(Error('permission denied'));
 await expect(recalculateCoursePlanPrices(tx,actor,'plan',8000,7000,authorize)).rejects.toThrow('permission denied');
 await db.exec('ROLLBACK');
 expect(authorize).toHaveBeenCalledOnce();
 expect((await db.query('SELECT price FROM "CoursePurchase"')).rows).toEqual([{price:8000}]);
 expect((await db.query('SELECT * FROM "AuditLog"')).rows).toEqual([]);
});

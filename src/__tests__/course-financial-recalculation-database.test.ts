import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { Prisma } from "../../generated/course-client";
const report = vi.hoisted(() => vi.fn());
vi.mock("@/server/services/course-monthly-settlement", () => ({ readCourseMonthlySettlement: report }));
import { recalculateCourseFinancialHistory, refreshCourseSettlementMonths } from "@/server/services/course-financial-recalculation";
let db: PGlite;
beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
 CREATE TABLE "CourseSession"(id text,"storeId" text,"startsAt" timestamptz,"cancelledAt" timestamptz,"requestKey" text,"templateId" text,"coachId" text,"chargeSnapshot" jsonb);
 CREATE TABLE "CourseCompensationSnapshot"("sessionId" text,"storeId" text,"staffId" text,rule jsonb,revision int);
 CREATE TABLE "CourseCompensation"("storeId" text,"templateId" text,"staffId" text,rules jsonb);
 CREATE TABLE "CourseTeacherCompensationSetting"("storeId" text,"staffId" text,"subjectRules" jsonb,"defaultRatio" numeric);
 CREATE TABLE "Staff"(id text,"storeId" text,"courseDefaultClassFee" numeric);
 CREATE TABLE "CourseTemplate"(id text,"storeId" text,"musicSubjectId" text,"musicTeacherShare" numeric);
 CREATE TABLE "CoursePointPlan"(id text,"storeId" text,"templateIds" text[],"sportsSubjectId" text,"sportsSubjectIds" text[],"chargeSettings" jsonb);
 CREATE TABLE "CoursePointCard"(id text,"storeId" text,"planId" text,"templateIds" text[],"sportsSubjectId" text,"sportsSubjectIds" text[]);
 CREATE TABLE "CourseBooking"("storeId" text,"sessionId" text,"cardId" text);
 CREATE TABLE "CourseMonthlySettlement"(id text,"storeId" text,month text,revision int,fingerprint text,snapshot jsonb,"actorUserId" text,reason text);
 CREATE TABLE "AuditLog"(id text,"actorUserId" text,"storeId" text,module text,"targetType" text,"targetId" text,action text,summary text,"beforeJson" jsonb,"afterJson" jsonb);
 `);
}, 30000);
afterAll(() => db.close());
const raw = async (parts: TemplateStringsArray, ...values: unknown[]) => (await db.query(parts.reduce((s, p, i) => s + p + (i < values.length ? `$${i + 1}` : ""), ""), values)).rows;
const tx = { $queryRaw: raw, $executeRaw: raw } as unknown as Prisma.TransactionClient;
afterEach(()=>vi.useRealTimers());
beforeEach(async () => {
    vi.useFakeTimers({toFake:["Date"]});vi.setSystemTime(new Date("2026-11-01T00:00:00+08:00"));
    report.mockReset();
    report.mockResolvedValue({ fingerprint: "new", revisions: [{ revision: 3, fingerprint: "old" }], lines: [{ kind: "FEE", id: "class", amount: 600, issue: null }] });
    await db.exec(`TRUNCATE "CourseSession","CourseCompensationSnapshot","CourseCompensation","CourseTeacherCompensationSetting","CourseTemplate","CourseMonthlySettlement","AuditLog";
 INSERT INTO "CourseSession" VALUES ('class','store','2026-11-30 16:00Z',null,'request','item','teacher',null),('foreign','other','2026-11-15Z',null,'other','item','teacher',null),('another-teacher','store','2026-11-15Z',null,'other','item','other-teacher',null);
 INSERT INTO "CourseCompensationSnapshot" VALUES ('class','store','teacher','{"mode":"SHARE","value":50,"calculationVersion":3,"durationMinutes":60}',1),('foreign','other','teacher','{"mode":"SHARE","value":50,"calculationVersion":3}',1),('another-teacher','store','other-teacher','{"mode":"SHARE","value":50,"calculationVersion":3}',1);
 INSERT INTO "CourseTemplate" VALUES ('item','store',null,null),('item','other',null,null);
 INSERT INTO "CourseCompensation" VALUES ('store','item','','[{"mode":"SHARE","value":40}]'),('store','item','teacher','[{"mode":"SHARE","value":60}]');`);
});
it('refreshes only this teacher and store using the current override, preserving calculation version and Taipei month', async () => {
    const result = await recalculateCourseFinancialHistory(tx, { storeId: "store", userId: "owner" }, { staffId: "teacher" });
    expect(result).toEqual({ sessions: 1, months: ["2026-12"] });
    const rows = (await db.query<{
        sessionId: string;
        rule: {
            value: number;
            calculationVersion: number;
        };
    }>('SELECT * FROM "CourseCompensationSnapshot" ORDER BY "sessionId"')).rows;
    expect(rows.map(r => [r.sessionId, r.rule.value])).toEqual([["another-teacher", 50], ["class", 60], ["foreign", 50]]);
    expect(rows[1].rule).toMatchObject({ calculationVersion: 3, durationMinutes: 60 });
    expect((await db.query('SELECT revision FROM "CourseMonthlySettlement"')).rows).toEqual([{ revision: 4 }]);
    expect((await db.query('SELECT * FROM "AuditLog"')).rows).toHaveLength(1);
});
it('falls back to the current teaching default after removing an individual override', async () => {
    await db.exec(`DELETE FROM "CourseCompensation" WHERE "staffId"='teacher'`);
    await recalculateCourseFinancialHistory(tx, { storeId: "store", userId: "owner" }, { staffId: "teacher" });
    expect((await db.query<{
        rule: {
            value: number;
        };
    }>(`SELECT rule FROM "CourseCompensationSnapshot" WHERE "sessionId"='class'`)).rows[0].rule.value).toBe(40);
});
it('a repeated save adds no duplicate monthly revision once the fingerprint matches', async () => {
    report.mockResolvedValue({ fingerprint: "same", revisions: [{ revision: 4, fingerprint: "same" }], lines: [] });
    await refreshCourseSettlementMonths(tx, { storeId: "store", userId: "owner" }, ["2026-11", "2026-11"], "重算");
    expect(report).toHaveBeenCalledTimes(1);
    expect((await db.query('SELECT * FROM "CourseMonthlySettlement"')).rows).toEqual([]);
});
it('leaves an unconfirmed month unconfirmed', async () => {
    report.mockResolvedValue({ fingerprint: "new", revisions: [], lines: [] });
    await refreshCourseSettlementMonths(tx, { storeId: "store", userId: "owner" }, ["2026-11"], "重算");
    expect((await db.query('SELECT * FROM "CourseMonthlySettlement"')).rows).toEqual([]);
});
it('rolls back the entire save when any existing monthly line needs review', async () => {
    report.mockResolvedValue({ fingerprint: "new", revisions: [{ revision: 3, fingerprint: "old" }], lines: [{ amount: null, issue: "缺少費率" }] });
    await db.exec('BEGIN');
    await expect(recalculateCourseFinancialHistory(tx, { storeId: "store", userId: "owner" }, { staffId: "teacher" })).rejects.toThrow('待核對');
    await db.exec('ROLLBACK');
    expect((await db.query<{
        rule: {
            value: number;
        };
    }>(`SELECT rule FROM "CourseCompensationSnapshot" WHERE "sessionId"='class'`)).rows[0].rule.value).toBe(50);
    expect((await db.query('SELECT * FROM "AuditLog"')).rows).toEqual([]);
});

it('ordinary rate saves preserve classes before Taipei today while updating today and future',async()=>{
 vi.setSystemTime(new Date('2026-12-01T12:00:00+08:00'));
 await db.exec(`INSERT INTO "CourseSession" VALUES ('past','store','2026-11-30 15:59:59Z',null,'old','item','teacher',null);
 INSERT INTO "CourseCompensationSnapshot" VALUES ('past','store','teacher','{"mode":"SHARE","value":50,"calculationVersion":3}',1);`);
 await recalculateCourseFinancialHistory(tx,{storeId:'store',userId:'owner'},{staffId:'teacher'});
 const rows=(await db.query<{sessionId:string;rule:{value:number}}>(`SELECT "sessionId",rule FROM "CourseCompensationSnapshot" WHERE "storeId"='store' AND "staffId"='teacher' ORDER BY "sessionId"`)).rows;
 expect(rows.map(r=>[r.sessionId,r.rule.value])).toEqual([['class',60],['past',50]]);
});
it('ordinary rate saves retain an explicit historical correction even on today',async()=>{
 await db.exec(`UPDATE "CourseCompensationSnapshot" SET rule=rule||'{"historicalFeeCorrection":true}' WHERE "sessionId"='class'`);
 expect(await recalculateCourseFinancialHistory(tx,{storeId:'store',userId:'owner'},{staffId:'teacher'})).toEqual({sessions:0,months:[]});
 expect(report).not.toHaveBeenCalled();
});

it('updates a legacy default class fee without rewriting older classes',async()=>{
 await db.exec(`DELETE FROM "CourseCompensation" WHERE "staffId"='teacher';INSERT INTO "Staff" VALUES ('teacher','store',750);`);
 await recalculateCourseFinancialHistory(tx,{storeId:'store',userId:'owner'},{staffId:'teacher'});
 expect((await db.query<{rule:{mode:string;value:number}}>(`SELECT rule FROM "CourseCompensationSnapshot" WHERE "sessionId"='class'`)).rows[0].rule).toMatchObject({mode:'CLASS',value:750});
});

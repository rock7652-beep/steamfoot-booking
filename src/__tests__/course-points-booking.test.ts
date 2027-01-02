vi.mock("@/server/services/sports-staging-schedule",()=>({readSportsSessionRule:vi.fn().mockResolvedValue(null)}));
// Notice persistence is covered by course-store-notices and PostgreSQL tests.
vi.mock("@/server/services/course-store-notices", () => ({ recordCourseStoreNotice: vi.fn() }));
vi.mock("@/lib/feature-gate", () => ({
  getStoreLimitsByStoreId: async () => ({ maxMonthlyBookings: null }),
}));
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  transaction: vi.fn(),
  tx: {
    $executeRaw: vi.fn(),
    courseBooking: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      findFirstOrThrow: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    coursePointCard: { findFirst: vi.fn(), updateMany: vi.fn() },
    courseSession: { findFirst: vi.fn() },
    courseTemplate: { findFirst: vi.fn() },
    courseBookingRule: { findUnique: vi.fn() },
    coursePointEntry: { create: vi.fn(), findUnique: vi.fn() },
    $queryRaw: vi.fn(),
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/server/services/course-access", () => ({
  courseTransaction: m.transaction,
}));
import {
  reserveTrialCourse,
  reserveCourse,
  reserveCourseMembers,
  settleCourseBooking,
  correctCourseAttendance,
  refundTeacherAbsentSession,
} from "@/server/services/course-booking";
import {readSportsSessionRule} from "@/server/services/sports-staging-schedule";
import { changeCompanionUsage } from "@/server/services/course-companions";
import type { Prisma } from "../../generated/course-client";
const actor = {
  storeId: "store-a",
  userId: "user-a",
  name: "A",
  customerId: "a",
};
const input = {
  sessionId: "session",
  cardId: "card",
  customerId: "b",
  requestKey: "request",
};
const tx = m.tx as unknown as Prisma.TransactionClient;
function reserved(status = "RESERVED") {
  return {
    id: "booking",
    storeId: "store-a",
    cardId: "card",
    customerId: "b",
    status,
    pointCost: 3,
    session: { startsAt: new Date("2026-09-15T00:00:00Z") },
    card: { members: [{ customerId: "a" }, { customerId: "b" }] },
  };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-15T10:00:00Z"));
  m.transaction.mockImplementation((_store, work) => work(m.tx));
  m.tx.courseSession.findFirst.mockResolvedValue({
    id: "session",
    template:{isActive:true,visibility:"PUBLIC"},
    startsAt: new Date("2026-09-16T10:00:00Z"),
    capacity: 2,
    pointCost: 3,
  });
  m.tx.coursePointCard.findFirst.mockResolvedValue({
    id: "card",
    unit: "POINT", templateIds: [], requestKey: "test-card",
    remaining: 5,
    expiresAt: new Date("2026-10-01T00:00:00Z"),
    members: [{ customerId: "a" }, { customerId: "b" }],
  });
  m.tx.$queryRaw.mockResolvedValue([{ id: "b", name: "B" }]);
  m.tx.courseBookingRule.findUnique.mockResolvedValue(null);
  m.tx.courseBooking.findUnique.mockResolvedValue(null);
  m.tx.courseBooking.findFirst.mockResolvedValue(null);
  m.tx.courseBooking.count.mockResolvedValue(0);
  m.tx.courseBooking.aggregate.mockResolvedValue({ _sum: { pointCost: 0 } });
  m.tx.courseBooking.create.mockImplementation(({ data }) => ({
    id: "booking",
    ...data,
  }));
  m.tx.coursePointCard.updateMany.mockResolvedValue({ count: 1 });
});
describe("course shared card reservations", () => {
  it.each([["POINT", 3], ["SESSION", 1]] as const)("%s cards reserve and debit their own unit", async (unit, cost) => {
    m.tx.coursePointCard.findFirst.mockResolvedValue({ id: "card", templateIds: [], requestKey: "test-card", unit, remaining: unit === "SESSION" ? 1 : 3, expiresAt: new Date("2026-10-01"), members: [{customerId:"a"},{customerId:"b"}] });
    await reserveCourse(actor, input);
    expect(m.tx.courseBooking.create).toHaveBeenCalledWith({data: expect.objectContaining({pointCost:cost})});
    m.tx.courseBooking.findFirst.mockResolvedValue({...reserved(),pointCost:cost});
    await settleCourseBooking(tx,{storeId:actor.storeId,userId:actor.userId,name:"店長"},"booking","ATTENDED");
    expect(m.tx.coursePointCard.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:{remaining:{decrement:cost}}}));
  });

  it("A can reserve only B; keeps operator and learner separate and holds without spending", async () => {
    await reserveCourse(actor, input);
    expect(m.tx.courseBooking.create).toHaveBeenCalledOnce();
    expect(m.tx.courseBooking.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        customerId: "b",
        customerName: "B",
        operatorCustomerId: "a",
        operatorName: "A",
        pointCost: 3,
      }),
    });
    expect(m.tx.coursePointCard.updateMany).not.toHaveBeenCalled();
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: "RESERVE", points: 3 }),
    });
  });
  it.each(["operator", "learner"])(
    "rejects an unauthorized %s",
    async (which) => {
      await expect(
        reserveCourse(
          which === "operator" ? { ...actor, customerId: "outsider" } : actor,
          which === "learner" ? { ...input, customerId: "outsider" } : input,
        ),
      ).rejects.toThrow("授權成員");
      expect(m.tx.courseBooking.create).not.toHaveBeenCalled();
    },
  );
  it.each(["expired", "after-expiry", "full", "held", "duplicate", "foreign"])(
    "rejects %s without a write",
    async (reason) => {
      if (reason === "expired" || reason === "after-expiry")
        m.tx.coursePointCard.findFirst.mockResolvedValue({
          id: "card",
          remaining: 5,
          expiresAt: new Date(
            reason === "expired" ? "2026-09-01" : "2026-09-16T00:00:00Z",
          ),
          members: [{ customerId: "a" }, { customerId: "b" }],
        });
      if (reason === "full") m.tx.courseBooking.count.mockResolvedValue(2);
      if (reason === "held")
        m.tx.courseBooking.aggregate.mockResolvedValue({
          _sum: { pointCost: 3 },
        });
      if (reason === "duplicate")
        m.tx.courseBooking.findFirst.mockResolvedValue({ id: "existing" });
      if (reason === "foreign")
        m.tx.courseSession.findFirst.mockResolvedValue(null);
      await expect(reserveCourse(actor, input)).rejects.toThrow();
      expect(m.tx.courseBooking.create).not.toHaveBeenCalled();
      expect(m.tx.coursePointEntry.create).not.toHaveBeenCalled();
    },
  );
  it("returns a matching request retry without a second hold", async () => {
    m.tx.courseBooking.findUnique.mockResolvedValue({
      ...input,
      operatorUserId: "user-a",
      id: "existing",
    });
    expect(await reserveCourse(actor, input)).toMatchObject({ id: "existing" });
    expect(m.tx.courseBooking.create).not.toHaveBeenCalled();
  });
  it("rejects replay under another operator", async () => {
    m.tx.courseBooking.findUnique.mockResolvedValue({
      ...input,
      operatorUserId: "other",
    });
    await expect(reserveCourse(actor, input)).rejects.toThrow();
  });
});
describe("course point settlement", () => {
  it("attendance decrements once and creates one debit in the same transaction", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved());
    await settleCourseBooking(
      tx,
      { ...actor, customerId: undefined },
      "booking",
      "ATTENDED",
    );
    expect(m.tx.coursePointCard.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { remaining: { decrement: 3 } } }),
    );
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: "DEBIT", points: 3 }),
    });
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved("ATTENDED"));
    await settleCourseBooking(
      tx,
      { ...actor, customerId: undefined },
      "booking",
      "ATTENDED",
    );
    expect(m.tx.coursePointCard.updateMany).toHaveBeenCalledOnce();
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledOnce();
  });
  it("cancellation releases the hold without changing remaining balance", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved());
    await settleCourseBooking(
      tx,
      { ...actor, customerId: undefined },
      "booking",
      "CANCELLED",
    );
    expect(m.tx.coursePointCard.updateMany).not.toHaveBeenCalled();
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: "RELEASE" }),
    });
  });
  it("student leave records its reason and releases the reserved lesson", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved());
    await settleCourseBooking(tx,{...actor,customerId:undefined},"booking","STUDENT_LEAVE");
    expect(m.tx.courseBooking.update).toHaveBeenCalledWith({where:{id:"booking"},data:{status:"CANCELLED",absenceKind:"STUDENT_LEAVE"}});
    expect(m.tx.coursePointCard.updateMany).not.toHaveBeenCalled();
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledWith({data:expect.objectContaining({kind:"RELEASE",points:3})});
  });
  it("activates a music card on its first chargeable lesson, not when sold", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue({...reserved(),pointCost:1,card:{...reserved().card,musicValidityDays:35,musicActivatedAt:null}});
    await settleCourseBooking(tx,{...actor,customerId:undefined},"booking","ATTENDED");
    expect(m.tx.coursePointCard.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({remaining:{decrement:1},musicActivatedAt:new Date("2026-09-15T00:00:00Z"),expiresAt:expect.any(Date)})}));
  });
  it("published music group leave records leave and forfeits one lesson", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue({...reserved(),pointCost:1,session:{...reserved().session,templateId:"guitar-group"}});
    m.tx.$queryRaw.mockResolvedValue([{featureKey:"business.music"}]);
    m.tx.courseTemplate.findFirst.mockResolvedValue({classType:"GROUP"});
    await settleCourseBooking(tx,{...actor,customerId:undefined},"booking","STUDENT_LEAVE");
    expect(m.tx.courseBooking.update).toHaveBeenCalledWith({where:{id:"booking"},data:{status:"CANCELLED",absenceKind:"GROUP_LEAVE_FORFEITED"}});
    expect(m.tx.coursePointCard.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:{remaining:{decrement:1}}}));
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledWith({data:expect.objectContaining({kind:"DEBIT",points:1})});
  });
  it("self-organized music leave keeps the lesson for later makeup", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue({...reserved(),session:{...reserved().session,templateId:"guitar-self"}});
    m.tx.$queryRaw.mockResolvedValue([{featureKey:"business.music"}]);
    m.tx.courseTemplate.findFirst.mockResolvedValue({classType:"SELF_ORGANIZED"});
    await settleCourseBooking(tx,{...actor,customerId:undefined},"booking","STUDENT_LEAVE");
    expect(m.tx.courseBooking.update).toHaveBeenCalledWith({where:{id:"booking"},data:{status:"CANCELLED",absenceKind:"STUDENT_LEAVE"}});
    expect(m.tx.coursePointCard.updateMany).not.toHaveBeenCalled();
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledWith({data:expect.objectContaining({kind:"RELEASE"})});
  });
  it("student no-show spends one term lesson without granting a makeup card", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue({...reserved(),pointCost:1,card:{...reserved().card,termSessionIds:["s1","s2","s3","s4"]}});
    await settleCourseBooking(tx,{...actor,customerId:undefined},"booking","NO_SHOW","DEDUCTED");
    expect(m.tx.coursePointCard.updateMany).toHaveBeenCalledWith(expect.objectContaining({data:{remaining:{decrement:1}}}));
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledWith({data:expect.objectContaining({kind:"DEBIT",points:1})});
  });
  it("rejects makeup coupons for music even if a caller sends the old option", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved());
    m.tx.$queryRaw.mockResolvedValue([{featureKey:"business.music"}]);
    await expect(settleCourseBooking(tx,{...actor,customerId:undefined},"booking","NO_SHOW","DEDUCTED_WITH_MAKEUP")).rejects.toThrow("未出席扣堂不發補課券");
    expect(m.tx.courseBooking.update).not.toHaveBeenCalled();
    expect(m.tx.coursePointCard.updateMany).not.toHaveBeenCalled();
  });
  it("denies customer attendance and post-cutoff cancellation", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved());
    await expect(
      settleCourseBooking(tx, actor, "booking", "ATTENDED"),
    ).rejects.toThrow();
    await expect(
      settleCourseBooking(tx, actor, "booking", "CANCELLED"),
    ).rejects.toThrow();
    expect(m.tx.courseBooking.update).not.toHaveBeenCalled();
  });
  it("cannot update booking state when the debit fails", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved());
    m.tx.coursePointCard.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      settleCourseBooking(
        tx,
        { ...actor, customerId: undefined },
        "booking",
        "ATTENDED",
      ),
    ).rejects.toThrow();
    expect(m.tx.courseBooking.update).not.toHaveBeenCalled();
    expect(m.tx.coursePointEntry.create).not.toHaveBeenCalled();
  });
});

describe("course attendance stages", () => {
  const manager = { storeId: actor.storeId, userId: "manager", name: "店長" };
  it("check-in preserves reservation and does not debit or release points", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved());
    await settleCourseBooking(tx, manager, "booking", "CHECKED_IN");
    expect(m.tx.courseBooking.update).toHaveBeenCalledWith({
      where: { id: "booking" },
      data: { checkedInAt: expect.any(Date) },
    });
    expect(m.tx.coursePointCard.updateMany).not.toHaveBeenCalled();
    expect(m.tx.coursePointEntry.create).not.toHaveBeenCalled();
  });
  it("repeating check-in makes no additional change", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue({
      ...reserved(),
      checkedInAt: new Date(),
    });
    await settleCourseBooking(tx, manager, "booking", "CHECKED_IN");
    expect(m.tx.courseBooking.update).not.toHaveBeenCalled();
  });
  it("no-show releases the hold and charges the reserved course amount", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved());
    await settleCourseBooking(tx, manager, "booking", "NO_SHOW");
    expect(m.tx.coursePointCard.updateMany).toHaveBeenCalledWith({
      where: {
        id: "card",
        storeId: "store-a",
        remaining: { gte: 3 },
      },
      data: { remaining: { decrement: 3 } },
    });
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: "DEBIT", points: 3 }),
    });
    expect(m.tx.courseBooking.update).toHaveBeenCalledWith({
      where: { id: "booking" },
      data: { status: "NO_SHOW", absenceKind: null },
    });
  });
  it("members cannot check in or mark no-show", async () => {
    m.tx.courseBooking.findFirst.mockResolvedValue(reserved());
    for (const status of ["CHECKED_IN", "NO_SHOW"] as const)
      await expect(
        settleCourseBooking(tx, actor, "booking", status),
      ).rejects.toThrow("僅限有權限");
    expect(m.tx.courseBooking.update).not.toHaveBeenCalled();
  });
  it.each(["ATTENDED", "NO_SHOW"] as const)("staff can record %s before class starts and debit once", async (target) => {
    m.tx.courseBooking.findFirst.mockResolvedValue({
      ...reserved(), session: { startsAt: new Date("2099-01-01T00:00:00Z") },
    });
    await settleCourseBooking(tx, manager, "booking", target);
    expect(m.tx.coursePointCard.updateMany).toHaveBeenCalledOnce();
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledWith({data: expect.objectContaining({kind: "DEBIT", points: 3})});
    expect(m.tx.courseBooking.update).toHaveBeenCalledWith({where: {id: "booking"}, data: {status: target, absenceKind: null}});
  });
});

describe("atomic multi-learner reservations", () => {
  const batch = {
    sessionId: "session",
    cardId: "card",
    customerIds: ["a", "b"],
    requestKey: "batch",
  };
  it("creates all learners inside one store transaction", async () => {
    await reserveCourseMembers(actor, batch);
    expect(m.transaction).toHaveBeenCalledOnce();
    expect(
      m.tx.courseBooking.create.mock.calls.map(([x]) => x.data.customerId),
    ).toEqual(["a", "b"]);
    expect(m.tx.coursePointEntry.create).toHaveBeenCalledTimes(2);
  });
  it.each(["points", "capacity"])(
    "propagates the second learner failure to roll back the entire %s transaction",
    async (reason) => {
      if (reason === "points")
        m.tx.courseBooking.aggregate
          .mockResolvedValueOnce({ _sum: { pointCost: 0 } })
          .mockResolvedValueOnce({ _sum: { pointCost: 3 } });
      else
        m.tx.courseBooking.count
          .mockResolvedValueOnce(1)
          .mockResolvedValueOnce(2);
      await expect(reserveCourseMembers(actor, batch)).rejects.toThrow(
        reason === "points" ? "點數不足" : "滿班",
      );
      expect(m.transaction).toHaveBeenCalledOnce();
      expect(m.tx.courseBooking.create).toHaveBeenCalledOnce();
    },
  );
  it("reuses stable per-learner keys regardless of checkbox order", async () => {
    await reserveCourseMembers(actor, batch);
    const records = m.tx.courseBooking.create.mock.calls.map(([{ data }]) => ({
      id: data.customerId,
      ...data,
    }));
    m.tx.courseBooking.findUnique.mockImplementation(({ where }) =>
      records.find((b) => b.requestKey === where.storeId_requestKey.requestKey),
    );
    m.tx.courseBooking.create.mockClear();
    await reserveCourseMembers(actor, { ...batch, customerIds: ["b", "a"] });
    expect(m.tx.courseBooking.create).not.toHaveBeenCalled();
  });
  it("rejects duplicate checkbox identities", async () => {
    await expect(
      reserveCourseMembers(actor, { ...batch, customerIds: ["b", "b"] }),
    ).rejects.toThrow("不重複");
    expect(m.transaction).not.toHaveBeenCalled();
  });
});

it("member booking cutoff is inclusive and blocks the first instant beyond without holding points", async () => {
  m.tx.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => sql.join("").includes('"ShopConfig"') ? [{bookableUntilDate:new Date("2026-09-16T00:00:00Z")}] : [{id:"b",name:"B"}]);
  m.tx.courseSession.findFirst.mockResolvedValue({id:"session",template:{isActive:true,visibility:"PUBLIC"},startsAt:new Date("2026-09-16T23:59:59.999+08:00"),capacity:2,pointCost:3});
  await expect(reserveCourse(actor,input)).resolves.toBeDefined();
  m.tx.courseSession.findFirst.mockResolvedValue({id:"session",template:{isActive:true,visibility:"PUBLIC"},startsAt:new Date("2026-09-17T00:00:00+08:00"),capacity:2,pointCost:3});
  m.tx.courseBooking.create.mockClear(); m.tx.coursePointEntry.create.mockClear();
  await expect(reserveCourse(actor,{...input,requestKey:"next"})).rejects.toThrow("尚未開放");
  expect(m.tx.courseBooking.create).not.toHaveBeenCalled();expect(m.tx.coursePointEntry.create).not.toHaveBeenCalled();
});
it("manager proxy booking retains the mature exemption from member opening window", async () => {
  m.tx.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => sql.join("").includes('"ShopConfig"') ? [{bookableUntilDate:new Date("2026-09-15T00:00:00Z")}] : [{id:"b",name:"B"}]);
  await expect(reserveCourse({...actor,customerId:undefined},input)).resolves.toBeDefined();
});

describe("course trial shares booking safety without using a card",()=>{
 it('uses the captured fee price on every trial entry and retry, preserving a zero price',async()=>{
  const settings={kind:'single',durationMinutes:60,trialPrice:0,trialDuration:20,providerIds:['teacher']};
  m.tx.courseSession.findFirst.mockResolvedValue({id:'session',template:{isActive:true,visibility:'PUBLIC'},startsAt:new Date('2026-09-16T10:00:00Z'),capacity:2,pointCost:1,chargeSnapshot:{planId:'fee',name:'單次',price:800,settings,trialPrice:0,isTrial:true}});
  await reserveTrialCourse({storeId:'store-a',userId:'manager',name:'店長'},{sessionId:'session',customerId:'b',requestKey:'trial',trialPrice:499});
  expect(m.tx.courseBooking.create).toHaveBeenCalledWith({data:expect.objectContaining({bookingKind:'TRIAL',trialPrice:0,pointCost:0})});
  m.tx.courseBooking.findUnique.mockResolvedValue({operatorUserId:'manager',sessionId:'session',customerId:'b',cardId:null,trialPrice:0,bookingKind:'TRIAL'});
  m.tx.courseBooking.create.mockClear();
  await reserveTrialCourse({storeId:'store-a',userId:'manager',name:'店長'},{sessionId:'session',customerId:'b',requestKey:'trial',trialPrice:999});
  expect(m.tx.courseBooking.create).not.toHaveBeenCalled();
 });
 it("reserves a real seat and writes no point entry",async()=>{await reserveTrialCourse({storeId:"store-a",userId:"manager",name:"店長"},{sessionId:"session",customerId:"b",requestKey:"trial",trialPrice:499});expect(m.tx.courseBooking.create).toHaveBeenCalledWith({data:expect.objectContaining({cardId:null,bookingKind:"TRIAL",pointCost:0,trialPrice:499,customerId:"b"})});expect(m.tx.coursePointCard.findFirst).not.toHaveBeenCalled();expect(m.tx.coursePointEntry.create).not.toHaveBeenCalled();});
 it("blocks duplicate learner and full class even without quota",async()=>{m.tx.courseBooking.findFirst.mockResolvedValue({id:"existing"});await expect(reserveTrialCourse({storeId:"store-a",userId:"manager",name:"店長"},{sessionId:"session",customerId:"b",requestKey:"trial",trialPrice:499})).rejects.toThrow("已預約");m.tx.courseBooking.findFirst.mockResolvedValue(null);m.tx.courseBooking.count.mockResolvedValue(2);await expect(reserveTrialCourse({storeId:"store-a",userId:"manager",name:"店長"},{sessionId:"session",customerId:"b",requestKey:"trial",trialPrice:499})).rejects.toThrow("滿班");});
 it("does not let a member call the internal manager trial reservation",async()=>{await expect(reserveTrialCourse(actor,{sessionId:"session",customerId:"b",requestKey:"trial",trialPrice:499})).rejects.toThrow("僅由");});
});

it.each([['HIDDEN',true,false],['HIDDEN',false,true],['OFF',true,false],['OFF',false,false]] as const)('catalog %s member=%s booking allowed=%s',async(visibility,member,allowed)=>{
 m.tx.courseSession.findFirst.mockResolvedValue({id:'session',templateId:'t',template:{visibility,isActive:visibility!=='OFF'},startsAt:new Date('2026-09-16T10:00:00Z'),capacity:2,pointCost:3});
 const result=reserveCourse(member?actor:{storeId:actor.storeId,userId:'manager',name:'Manager'},input);
 if(allowed) await expect(result).resolves.toBeDefined();else {await expect(result).rejects.toThrow('不開放新增預約');expect(m.tx.courseBooking.create).not.toHaveBeenCalled();}
});

describe("music manager full-class enrollment",()=>{
 const manager={storeId:"store-a",userId:"manager",name:"店長"};
 beforeEach(()=>{
  m.tx.courseSession.findFirst.mockResolvedValue({id:"session",template:{isActive:true,visibility:"PUBLIC",musicSubject:{isActive:true}},startsAt:new Date("2026-09-16T10:00:00Z"),endsAt:new Date("2026-09-16T11:00:00Z"),capacity:2,pointCost:1});
  m.tx.coursePointCard.findFirst.mockResolvedValue({id:"card",templateIds:[],requestKey:"test-card",unit:"SESSION",remaining:5,expiresAt:new Date("2026-10-01"),members:[{customerId:"a"},{customerId:"b"}]});
  m.tx.courseBooking.count.mockResolvedValue(2);
 });
 it.each(["CARD","TRIAL"])("assigned %s enrollment ignores a legacy one-seat limit without override",async kind=>{
  vi.mocked(readSportsSessionRule).mockResolvedValueOnce({enrollment:"ASSIGNED",planId:"capacity-test-plan"} as never);
  const card=await m.tx.coursePointCard.findFirst();m.tx.coursePointCard.findFirst.mockResolvedValue({...card,planId:"capacity-test-plan"});
  if(kind==="CARD")await reserveCourse(manager,input);
  else await reserveTrialCourse(manager,{sessionId:"session",customerId:"b",requestKey:"trial-assigned",trialPrice:499});
  expect(m.tx.courseBooking.create).toHaveBeenCalledOnce();
 });
 it("music assigned metadata also ignores the legacy seat limit",async()=>{
  const session=await m.tx.courseSession.findFirst();m.tx.courseSession.findFirst.mockResolvedValue({...session,enrollmentMode:"ASSIGNED"});
  await reserveCourse(manager,input);expect(m.tx.courseBooking.create).toHaveBeenCalledOnce();
 });
 it("members still cannot self-enroll into assigned classes",async()=>{
  vi.mocked(readSportsSessionRule).mockResolvedValueOnce({enrollment:"ASSIGNED",planId:"capacity-test-plan"} as never);
  await expect(reserveCourse(actor,input)).rejects.toThrow("指定學員");expect(m.tx.courseBooking.create).not.toHaveBeenCalled();
 });
 it("assigned enrollment still rejects duplicate learners",async()=>{
  vi.mocked(readSportsSessionRule).mockResolvedValueOnce({enrollment:"ASSIGNED",planId:"capacity-test-plan"} as never);m.tx.courseBooking.findFirst.mockResolvedValue({id:"duplicate"});
  const card=await m.tx.coursePointCard.findFirst();m.tx.coursePointCard.findFirst.mockResolvedValue({...card,planId:"capacity-test-plan"});
  await expect(reserveCourse(manager,input)).rejects.toThrow("已預約");expect(m.tx.courseBooking.create).not.toHaveBeenCalled();
 });
 it("requires explicit manager confirmation",async()=>{await expect(reserveCourse(manager,input)).rejects.toThrow("滿班");expect(m.tx.courseBooking.create).not.toHaveBeenCalled();});
 it("confirmed manager can add a learner without changing public class capacity",async()=>{await reserveCourse(manager,{...input,allowOverCapacity:true});expect(m.tx.courseBooking.create).toHaveBeenCalledOnce();expect(m.tx.courseBooking.create.mock.calls[0][0].data).not.toHaveProperty("allowOverCapacity");expect(m.tx.courseBooking.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({where:expect.objectContaining({storeId:"store-a",customerId:"b",session:expect.objectContaining({startsAt:{lt:new Date("2026-09-16T11:00:00Z")}})})}));});
 it("customer cannot use the override even if injected",async()=>{await expect(reserveCourse(actor,{...input,allowOverCapacity:true})).rejects.toThrow("滿班");expect(m.tx.courseBooking.create).not.toHaveBeenCalled();});
 it("fitness member cannot inject the manager capacity override",async()=>{m.tx.courseSession.findFirst.mockResolvedValue({id:"session",template:{isActive:true,visibility:"PUBLIC"},startsAt:new Date("2026-09-16T10:00:00Z"),capacity:2,pointCost:1});await expect(reserveCourse(actor,{...input,allowOverCapacity:true})).rejects.toThrow("滿班");expect(m.tx.courseBooking.create).not.toHaveBeenCalled();});
 it("fitness manager can add only with explicit capacity confirmation",async()=>{m.tx.courseSession.findFirst.mockResolvedValue({id:"session",template:{isActive:true,visibility:"PUBLIC"},startsAt:new Date("2026-09-16T10:00:00Z"),capacity:2,pointCost:1});await expect(reserveCourse(manager,input)).rejects.toThrow("滿班");await reserveCourse(manager,{...input,allowOverCapacity:true});expect(m.tx.courseBooking.create).toHaveBeenCalledOnce();});
 it("confirmed addition still rejects learner timetable collisions",async()=>{m.tx.courseBooking.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({id:"overlap"});await expect(reserveCourse(manager,{...input,allowOverCapacity:true})).rejects.toThrow("同時段");expect(m.tx.courseBooking.create).not.toHaveBeenCalled();});
 it("confirmed addition still rejects duplicate enrollment",async()=>{m.tx.courseBooking.findFirst.mockResolvedValue({id:"duplicate"});await expect(reserveCourse(manager,{...input,allowOverCapacity:true})).rejects.toThrow("已預約");expect(m.tx.courseBooking.create).not.toHaveBeenCalled();});
});

describe("opening makeup cannot fall through ordinary mutation services",()=>{
 const markers=[{bookingKind:"OPENING_MAKEUP",musicOpeningMakeupEntitlementId:null},{bookingKind:"CARD",musicOpeningMakeupEntitlementId:"right"}];
 const noWrites=()=>{for(const write of [m.tx.courseBooking.create,m.tx.courseBooking.update,m.tx.coursePointCard.updateMany,m.tx.coursePointEntry.create,m.tx.$executeRaw])expect(write).not.toHaveBeenCalled();};
 it.each(markers)("blocks every ordinary settlement and correction before writes: %j",async marker=>{
  m.tx.courseBooking.findFirst.mockResolvedValue({...reserved(),...marker,card:null,cardId:null,pointCost:0});
  for(const target of ["CANCELLED","ATTENDED","CHECKED_IN","NO_SHOW","STUDENT_LEAVE"] as const)await expect(settleCourseBooking(tx,actor,"booking",target)).rejects.toThrow("期初補課");
  for(const target of ["RESERVED","ATTENDED","NO_SHOW","CANCELLED"] as const)await expect(correctCourseAttendance(tx,actor,"booking",target,"RESERVED")).rejects.toThrow("期初補課");
  noWrites();
 });
 it.each(markers)("preflights the whole teacher absence batch before touching the native first learner: %j",async marker=>{
  m.tx.courseBooking.findMany.mockResolvedValue([reserved(),{...reserved(),id:"opening",...marker,card:null,cardId:null,pointCost:0}]);
  await expect(refundTeacherAbsentSession(tx,actor,"session")).rejects.toThrow("期初補課");noWrites();
 });
 it.each(markers)("rejects ordinary reserve and companion conversion including linked replay: %j",async marker=>{
  await expect(reserveCourse(actor,{...input,...marker})).rejects.toThrow("期初補課");
  await expect(reserveCourseMembers(actor,{...input,customerIds:["b"],...marker})).rejects.toThrow("期初補課");
  m.tx.courseBooking.findUnique.mockResolvedValue({...reserved(),...marker});
  await expect(reserveCourse(actor,input)).rejects.toThrow("期初補課");
  m.tx.$queryRaw.mockResolvedValue([]);m.tx.courseBooking.findFirst.mockResolvedValue({...reserved(),...marker});
  await expect(changeCompanionUsage(tx,actor,{bookingId:"booking",mode:"TRIAL",expectedUpdatedAt:"2026-10-01T00:00:00Z",requestKey:"req"})).rejects.toThrow("期初補課");noWrites();
 });
});

it('allows manager roster backfill after the lesson without granting customers a deadline bypass',async()=>{
 const session={id:'session',template:{isActive:true,visibility:'PUBLIC'},startsAt:new Date('2026-09-14T10:00:00Z'),capacity:2,pointCost:3};
 m.tx.courseSession.findFirst.mockResolvedValue(session);
 await expect(reserveCourse({...actor,customerId:undefined},input)).resolves.toBeDefined();
 m.tx.courseBooking.create.mockClear();
 await expect(reserveCourse(actor,{...input,requestKey:'customer-past'})).rejects.toThrow('已超過預約截止時間');
 expect(m.tx.courseBooking.create).not.toHaveBeenCalled();
});

// Actual booking service integration: the selected card is authoritative, not the
// originally scheduled fee plan. A rejected or replayed operation captures nothing.
it("captures a newly selected plan in the booking transaction, never on replay",async()=>{
 const card=await m.tx.coursePointCard.findFirst();
 m.tx.coursePointCard.findFirst.mockResolvedValue({...card,planId:"late-plan"});
 await reserveCourse(actor,input);
 const captures=()=>m.tx.$executeRaw.mock.calls.filter(c=>c[0].join("").includes('UPDATE "CourseCompensationSnapshot"'));
 expect(captures()).toHaveLength(1);
 expect(captures()[0]).toEqual(expect.arrayContaining(["store-a",["session"],"late-plan"]));
 const saved={...m.tx.courseBooking.create.mock.calls[0][0].data,id:"booking"};
 m.tx.courseBooking.findUnique.mockResolvedValue(saved);
 await reserveCourse(actor,input);
 expect(captures()).toHaveLength(1);
});
it("captures the actual chargeable plan at attendance, but does not replay a completed debit",async()=>{
 const row={...reserved(),sessionId:"session",card:{...reserved().card,planId:"late-plan"}};
 m.tx.courseBooking.findFirst.mockResolvedValue(row);
 const manager={storeId:actor.storeId,userId:actor.userId,name:"店長"};
 await settleCourseBooking(tx,manager,"booking","ATTENDED");
 const captures=()=>m.tx.$executeRaw.mock.calls.filter(c=>c[0].join("").includes('UPDATE "CourseCompensationSnapshot"'));
 expect(captures()).toHaveLength(1);
 expect(captures()[0]).toEqual(expect.arrayContaining(["store-a",["session"],"late-plan"]));
 m.tx.courseBooking.findFirst.mockResolvedValue({...row,status:"ATTENDED"});
 await settleCourseBooking(tx,manager,"booking","ATTENDED");
 expect(captures()).toHaveLength(1);
 expect(m.tx.coursePointCard.updateMany).toHaveBeenCalledOnce();
});

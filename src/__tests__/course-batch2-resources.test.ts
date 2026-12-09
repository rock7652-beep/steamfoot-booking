import {beforeEach,expect,it,vi} from "vitest";
vi.mock("server-only",()=>({}));
import {assertCourseResources,assertNoCourseResourceUse,handleCourseActionError} from "@/server/services/course-resources";
const tx={courseRoom:{findFirst:vi.fn()},courseTemplate:{findFirst:vi.fn()},coursePointPlan:{findFirst:vi.fn()},courseSession:{findMany:vi.fn()},$queryRaw:vi.fn()};
const input={templateId:"t",roomId:"r",coachId:"c",capacity:5};
beforeEach(()=>{vi.resetAllMocks();tx.courseRoom.findFirst.mockResolvedValue({capacity:5});tx.courseTemplate.findFirst.mockResolvedValue({isActive:true,visibility:"PUBLIC"});tx.$queryRaw.mockResolvedValue([{courseCoachEnabled:true,courseQualificationsConfirmed:true,courseQualifiedTemplateIds:["t"]}]);});
it("new scheduling requires explicit qualification, while unchanged old resource edits tolerate pending qualification",async()=>{
 tx.$queryRaw.mockResolvedValue([{courseCoachEnabled:true,courseQualificationsConfirmed:false,courseQualifiedTemplateIds:[]}]);
 await expect(assertCourseResources(tx as never,"s",input)).rejects.toThrow("授課資格");
 await expect(assertCourseResources(tx as never,"s",input,{templateId:"t",coachId:"c"})).resolves.toBeUndefined();
 await expect(assertCourseResources(tx as never,"s",input,{templateId:"other",coachId:"c"})).rejects.toThrow("授課資格");
});
it("confirmed empty qualification is not a legacy exception",async()=>{tx.$queryRaw.mockResolvedValue([{courseCoachEnabled:true,courseQualificationsConfirmed:true,courseQualifiedTemplateIds:[]}]);await expect(assertCourseResources(tx as never,"s",input,input)).rejects.toThrow("授課資格");});
it("hidden permits manager scheduling; off only preserves old unchanged course",async()=>{tx.courseTemplate.findFirst.mockResolvedValue({isActive:true,visibility:"HIDDEN"});await expect(assertCourseResources(tx as never,"s",input)).resolves.toBeUndefined();tx.courseTemplate.findFirst.mockResolvedValue({isActive:false,visibility:"OFF"});await expect(assertCourseResources(tx as never,"s",input)).rejects.toThrow("下架");await expect(assertCourseResources(tx as never,"s",input,input)).resolves.toBeUndefined();});
it("legacy room chair counts do not limit classes; revoked coaches remain guarded",async()=>{await expect(assertCourseResources(tx as never,"s",{...input,capacity:6},input)).resolves.toBeUndefined();tx.$queryRaw.mockResolvedValue([{courseCoachEnabled:false}]);await expect(assertCourseResources(tx as never,"s",input,input)).rejects.toThrow("授課人員身分");});
it("resource conflicts include in-progress classes and exclude ended/cancelled at the boundary",async()=>{const now=new Date('2026-09-19T01:00:00Z');tx.courseSession.findMany.mockResolvedValue([{id:"one",nameSnapshot:"Class",startsAt:new Date('2026-09-19T00:30:00Z'),capacity:6}]);try{await assertNoCourseResourceUse(tx as never,"s",{roomId:"r",capacity:5},now);throw Error("expected rejection");}catch(e){const r=handleCourseActionError(e);expect(r.conflicts[0]).toMatchObject({id:"one",capacity:6});expect(r.success).toBe(false);}expect(tx.courseSession.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{storeId:"s",cancelledAt:null,endsAt:{gt:now},roomId:"r",capacity:{gt:5}}}));});
it("music subjects can use the same room above its old chair count",async()=>{tx.courseTemplate.findFirst.mockResolvedValue({isActive:true,visibility:"PUBLIC",musicSubject:{isActive:true}});await expect(assertCourseResources(tx as never,"s",{...input,capacity:15})).resolves.toBeUndefined();});

const savedTrialCharge = {
  planId: "trial-charge",
  name: "Trial",
  price: 800,
  isTrial: true,
  trialPrice: 700,
  settings: {
    kind: "single",
    durationMinutes: 50,
    trialPrice: 700,
    trialDuration: null,
    providerIds: ["original"],
  },
};
const previousTrial = { ...input, coachId: "original", chargeSnapshot: savedTrialCharge };
const currentQualifiedCharge = {
  chargeSettings: { ...savedTrialCharge.settings, providerScope: "QUALIFIED", providerIds: [] },
};

it("allows a qualified replacement on an existing trial whose active fee now uses subject qualifications", async () => {
  tx.coursePointPlan.findFirst.mockResolvedValue(currentQualifiedCharge);
  const originalSnapshot = structuredClone(savedTrialCharge);
  await expect(assertCourseResources(tx as never, "s", input, previousTrial)).resolves.toBeUndefined();
  expect(tx.coursePointPlan.findFirst).toHaveBeenCalledWith({
    where: { storeId: "s", id: "trial-charge", isActive: true },
    select: { chargeSettings: true },
  });
  expect(savedTrialCharge).toEqual(originalSnapshot);
  await expect(assertCourseResources(tx as never, "s", input, { ...previousTrial, coachId: input.coachId })).resolves.toBeUndefined();
});

it("still rejects an unqualified replacement after the trial fee switches to subject qualifications", async () => {
  tx.coursePointPlan.findFirst.mockResolvedValue(currentQualifiedCharge);
  tx.$queryRaw.mockResolvedValue([{ courseCoachEnabled: true, courseQualificationsConfirmed: true, courseQualifiedTemplateIds: [] }]);
  await expect(assertCourseResources(tx as never, "s", input, previousTrial)).rejects.toThrow("授課資格");
});

it.each([
  ["missing or inactive fee", null],
  ["legacy fee", { chargeSettings: savedTrialCharge.settings }],
  ["explicitly restricted fee", { chargeSettings: { ...savedTrialCharge.settings, providerScope: "SELECTED" } }],
])("preserves the saved restriction for a %s", async (_case, plan) => {
  tx.coursePointPlan.findFirst.mockResolvedValue(plan);
  await expect(assertCourseResources(tx as never, "s", input, previousTrial)).rejects.toThrow("此收費方式未開放所選授課人員");
});

it.each([
  ["explicitly restricted trial", { ...previousTrial, chargeSnapshot: { ...savedTrialCharge, settings: { ...savedTrialCharge.settings, providerScope: "SELECTED" } } }],
  ["ordinary class", { ...previousTrial, chargeSnapshot: { ...savedTrialCharge, isTrial: false } }],
  ["different teaching item", { ...previousTrial, templateId: "other" }],
])("preserves the saved restriction for a %s without consulting the catalog", async (_case, previous) => {
  await expect(assertCourseResources(tx as never, "s", input, previous)).rejects.toThrow("此收費方式未開放所選授課人員");
  expect(tx.coursePointPlan.findFirst).not.toHaveBeenCalled();
});

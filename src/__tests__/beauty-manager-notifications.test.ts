// Exercise retained transport contracts in isolation; production retirement is verified separately.
const retirement=vi.hoisted(()=>({notifications:true}));
vi.mock('@/lib/beauty/retired-settings',()=>({beautyRetiredSettings:retirement}));
import {afterEach,beforeEach,expect,it,vi} from "vitest";
const m=vi.hoisted(()=>({blocked:vi.fn(),store:vi.fn(),stores:vi.fn(),feature:vi.fn(),policy:vi.fn(),group:vi.fn(),source:vi.fn(),person:vi.fn(),order:vi.fn(),appointments:vi.fn(),booking:vi.fn(),count:vi.fn(),orders:vi.fn(),send:vi.fn()}));
vi.mock("@/lib/db",()=>({prisma:{store:{findFirst:m.store,findMany:m.stores},customer:{findFirst:m.person}}}));
vi.mock("@/lib/beauty-db",()=>({beautyPrisma:{beautySetting:{findUnique:m.policy},beautyGroup:{findFirst:m.group},beautyEvent:{findFirst:m.source},beautyAppointment:{findMany:m.appointments,findFirst:m.booking,count:m.count},beautyPurchase:{findFirst:m.order,count:m.orders}}}));
vi.mock("@/lib/runtime-env",()=>({isPreviewExternalIntegrationBlocked:m.blocked}));
vi.mock("@/lib/base-url",()=>({deriveBaseUrl:()=>"https://qa.invalid"}));
vi.mock("@/lib/feature-gate",()=>({hasStoreFeature:m.feature}));
vi.mock("@/server/services/manager-notification-delivery",()=>({deliverManagerNotification:m.send}));
// AI 數位店長日報 (P4-3) is the shared sender; its merge check is the shared per-recipient log.
const report=vi.hoisted(()=>({send:vi.fn(),carried:vi.fn()}));
vi.mock("@/server/services/daily-action-digest",()=>({sendStoreManagerReport:report.send,STORE_MANAGER_REPORT_TIME:"22:00",
  storeManagerReportEventKey:(storeId:string,day:string)=>`store-manager-report:${storeId}:${day}`,
  storeManagerReportEveningFrom:(day:string)=>new Date(`${day}T21:00:00+08:00`)}));
vi.mock("@/server/services/daily-report-merge",()=>({reportCarriedTodo:report.carried}));
import {beautyManagerDeliveryAllowed,notifyBeautyBookingManagers,notifyBeautyPurchaseManagers,runBeautyManagerReminders} from "@/server/beauty/manager-notifications";
const now=new Date("2026-10-22T01:05Z"),store={id:"s",slug:"beauty",name:"測試美業"};
const b={id:"b",storeId:"s",groupId:"g",personName:"同行者",serviceName:"按摩",status:"RESERVED",isTrial:true,startsAt:new Date("2026-10-22T06:00Z"),endsAt:new Date("2026-10-22T07:30Z")};
beforeEach(()=>{vi.resetAllMocks();vi.useFakeTimers();vi.setSystemTime(now);vi.stubEnv("BEAUTY_MODULE_ENABLED","1");vi.stubEnv("BEAUTY_NOTIFICATIONS_ENABLED","1");m.blocked.mockReturnValue(false);m.store.mockResolvedValue(store);m.stores.mockResolvedValue([store]);m.feature.mockResolvedValue(true);m.policy.mockResolvedValue({notifications:true});m.group.mockResolvedValue({id:"g",customerId:"c",contactName:"本人",startsAt:b.startsAt,createdAt:now,items:[b,{...b,id:"b2",serviceName:"做臉",endsAt:new Date("2026-10-22T07:00Z")}]});m.source.mockImplementation(async({where})=>({userId:"user",body:JSON.stringify(where.kind==="BOOK_GROUP"?{groupId:"g",managerNoticeEligible:true}:{orderId:"order",managerNoticeEligible:true})}));m.person.mockResolvedValue({id:"c",name:"本人"});m.order.mockResolvedValue({id:"order",customerId:"c",createdAt:now,snapshot:{name:"十次方案",price:8000},lastFour:"1234"});m.appointments.mockResolvedValue([]);m.booking.mockResolvedValue(b);m.count.mockResolvedValue(0);m.orders.mockResolvedValue(0);m.send.mockResolvedValue({status:"sent",sentCount:1,failedCount:0});report.send.mockResolvedValue({failed:false,eventKey:null});});
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers();});
it.each(["module","off","preview"])("%s prevents all observer/worker business reads and sending",async mode=>{if(mode==="module")vi.stubEnv("BEAUTY_MODULE_ENABLED","0");if(mode==="off")vi.stubEnv("BEAUTY_NOTIFICATIONS_ENABLED","0");if(mode==="preview")m.blocked.mockReturnValue(true);await notifyBeautyBookingManagers("s","g",now);await notifyBeautyPurchaseManagers("s","order",now);expect(await runBeautyManagerReminders(now)).toEqual({sent:0,skipped:0,failed:0});expect(m.store).not.toHaveBeenCalled();expect(m.stores).not.toHaveBeenCalled();expect(m.policy).not.toHaveBeenCalled();expect(m.send).not.toHaveBeenCalled();});
it.each(["inactive","feature","policy"])("%s prevents delivery before reading bookings",async reason=>{if(reason==="inactive")m.store.mockResolvedValue(null);if(reason==="feature")m.feature.mockResolvedValue(false);if(reason==="policy")m.policy.mockResolvedValue({notifications:false});expect(await beautyManagerDeliveryAllowed("s")).toBe(false);await notifyBeautyBookingManagers("s","g",now);await notifyBeautyPurchaseManagers("s","order",now);await runBeautyManagerReminders(now);expect(m.group).not.toHaveBeenCalled();expect(m.order).not.toHaveBeenCalled();expect(m.appointments).not.toHaveBeenCalled();expect(m.send).not.toHaveBeenCalled();});
it("groups different trial services into one common delivery and merges same-day preference",async()=>{await notifyBeautyBookingManagers("s","g",now);expect(m.send).toHaveBeenCalledTimes(1);const input=m.send.mock.calls[0][0];expect(input).toMatchObject({storeId:"s",eventKey:"beauty-booking-created:g",type:"PUBLIC_TRIAL_BOOKING_CREATED",sameDayTrial:true});expect(input.messages[0].text).toContain("按摩");expect(input.messages[0].text).toContain("做臉");expect(input.messages[0].text).toContain("14:00–15:30");expect(input.messages[0].text).toContain("/s/beauty/admin/dashboard/beauty?");expect(input.messages[0].text).not.toContain("/bookings");});
it("sends regular same-day customer bookings but excludes future ordinary service",async()=>{const group=await m.group();m.group.mockResolvedValue({...group,items:[{...b,isTrial:false}]});await notifyBeautyBookingManagers("s","g",now);expect(m.send).toHaveBeenCalledWith(expect.objectContaining({type:"SAME_DAY_BOOKING_CREATED"}));m.send.mockClear();m.group.mockResolvedValue({...group,items:[{...b,isTrial:false,startsAt:new Date("2026-10-23T06:00Z")}]});await notifyBeautyBookingManagers("s","g",now);expect(m.send).not.toHaveBeenCalled();});
it("keeps upcoming trial eligible but not the same-day preference",async()=>{const group=await m.group();m.group.mockResolvedValue({...group,items:[{...b,startsAt:new Date("2026-10-23T06:00Z")}]});await notifyBeautyBookingManagers("s","g",now);expect(m.send).toHaveBeenCalledWith(expect.objectContaining({sameDayTrial:false}));});
it("does not infer a manager-created regular booking as a customer action",async()=>{const group=await m.group();m.group.mockResolvedValue({...group,items:[{...b,isTrial:false}]});m.person.mockResolvedValue(null);await notifyBeautyBookingManagers("s","g",now);expect(m.send).not.toHaveBeenCalled();});
it("never backfills old groups, cancelled service or an unrelated audit subject",async()=>{const group=await m.group();for(const changed of [{createdAt:new Date("2026-10-21T01:00Z")},{items:[{...b,status:"CANCELLED"}]}]){m.group.mockResolvedValue({...group,...changed});await notifyBeautyBookingManagers("s","g",now);}m.group.mockResolvedValue(group);m.source.mockResolvedValue({body:'{"groupId":"other"}'});await notifyBeautyBookingManagers("s","g",now);expect(m.send).not.toHaveBeenCalled();});
it("rechecks a partially cancelled group before delivery",async()=>{await notifyBeautyBookingManagers("s","g",now);m.count.mockResolvedValue(1);expect(await m.send.mock.calls[0][0].beforeDeliver()).toBe(false);});
it("uses only the same-store pending Beauty purchase snapshot",async()=>{await notifyBeautyPurchaseManagers("s","order",now);const input=m.send.mock.calls[0][0];expect(input).toMatchObject({eventKey:"beauty-purchase-pending:order",type:"TRANSFER_PENDING_CONFIRMATION"});expect(input.messages[0].text).toContain("十次方案");expect(m.order.mock.calls[0][0].where).toEqual({id:"order",storeId:"s",status:"PENDING"});m.order.mockResolvedValue(null);expect(await input.beforeDeliver()).toBe(false);});
it("notification errors never reject a committed observer",async()=>{m.send.mockRejectedValue(new Error("transport"));const log=vi.spyOn(console,"error").mockImplementation(()=>{});await expect(notifyBeautyPurchaseManagers("s","order",now)).resolves.toBeUndefined();await expect(notifyBeautyBookingManagers("s","g",now)).resolves.toBeUndefined();log.mockRestore();});
it("incomplete reminders use actual endsAt plus an hour and recheck rescheduling/completion",async()=>{m.appointments.mockResolvedValue([b]);await runBeautyManagerReminders(now);expect(m.appointments.mock.calls[0][0].where.endsAt.lte).toEqual(new Date("2026-10-22T00:05Z"));const input=m.send.mock.calls[0][0];expect(input).toMatchObject({type:"INCOMPLETE_SERVICE_REMINDER",eventKey:"beauty-incomplete:b:2026-10-22T07:30:00.000Z"});m.booking.mockResolvedValue(null);expect(await input.beforeDeliver()).toBe(false);});
it("daily digest reads Beauty orders/actual prior-day service ends, stable Taiwan-date key",async()=>{m.orders.mockResolvedValue(2);m.count.mockResolvedValue(3);await runBeautyManagerReminders(now);expect(m.send).toHaveBeenCalledWith(expect.objectContaining({type:"DAILY_ACTION_DIGEST",eventKey:"beauty-digest:s:2026-10-22"}));expect(m.count.mock.calls[0][0].where.endsAt).toEqual({gte:new Date("2026-10-20T16:00Z"),lte:new Date("2026-10-21T15:59:59.999Z")});m.count.mockResolvedValue(0);expect(await m.send.mock.calls[0][0].beforeDeliver()).toBe(false);});
it("empty digests and missed 9am window do not send or catch up",async()=>{await runBeautyManagerReminders(now);m.orders.mockResolvedValue(2);await runBeautyManagerReminders(new Date("2026-10-22T03:00Z"));expect(m.send).not.toHaveBeenCalled();});

it("re-enabling never enrolls original off-period bookings or purchase requests",async()=>{m.source.mockResolvedValue({userId:"user",body:JSON.stringify({groupId:"g",orderId:"order",managerNoticeEligible:false})});await notifyBeautyBookingManagers("s","g",now);await notifyBeautyPurchaseManagers("s","order",now);expect(m.send).not.toHaveBeenCalled();});
it('never enrolls even fresh pre-activation manager events',async()=>{
 vi.stubEnv('BEAUTY_NOTIFICATIONS_ACTIVATED_AT','2026-10-22T01:04:00.000Z');
 m.group.mockResolvedValue({id:'g',storeId:'s',createdAt:new Date('2026-10-22T01:03Z')});
 m.order.mockResolvedValue({id:'order',storeId:'s',createdAt:new Date('2026-10-22T01:03Z')});
 await notifyBeautyBookingManagers('s','g',now);await notifyBeautyPurchaseManagers('s','order',now);
 expect(m.send).not.toHaveBeenCalled();
});
it('does not catch up the 9am digest or old incomplete services on activation',async()=>{
 vi.stubEnv('BEAUTY_NOTIFICATIONS_ACTIVATED_AT','2026-10-22T01:04:00.000Z');
 m.orders.mockResolvedValue(2);
 await runBeautyManagerReminders(now);
 expect(m.appointments.mock.calls[0][0].where.endsAt.gte).toEqual(new Date('2026-10-22T01:04Z'));
 expect(m.send).not.toHaveBeenCalled();
});

it('respects the store opt-in after restoring the notification capability',async()=>{
 m.policy.mockResolvedValue({notifications:false});
 try{expect(await beautyManagerDeliveryAllowed('s')).toBe(false);await notifyBeautyBookingManagers('s','g',now);await notifyBeautyPurchaseManagers('s','order',now);await runBeautyManagerReminders(now);expect(m.send).not.toHaveBeenCalled();expect(m.group).not.toHaveBeenCalled();expect(m.order).not.toHaveBeenCalled();}
 finally{retirement.notifications=true;}
});
it("sends the shared AI 數位店長日報 at 22:00 with today's to-dos, and the 9am digest skips recipients last night's report carried them to (P4-3)",async()=>{
  const evening=new Date("2026-10-22T14:05Z");vi.setSystemTime(evening);
  m.count.mockResolvedValue(1);
  await runBeautyManagerReminders(evening);
  // 22:00: the report only (no digest), with today's services that ended by now.
  expect(report.send).toHaveBeenCalledWith("s","beauty","2026-10-22",evening,{pendingPayment:0,incompleteService:1,waitingSupport:0,waitingSupportNames:[]},false);
  expect(m.count.mock.calls.at(-1)![0].where.endsAt).toEqual({gte:new Date("2026-10-21T16:00Z"),lte:evening});
  expect(m.send).not.toHaveBeenCalled();
  // 9am: the digest only (no report); it is skipped only for recipients last night's 22:00 report carried the to-dos to.
  vi.setSystemTime(now);report.send.mockClear();m.orders.mockResolvedValue(2);m.count.mockResolvedValue(0);
  await runBeautyManagerReminders(now);
  expect(report.send).not.toHaveBeenCalled();
  const digest=m.send.mock.calls[0][0];
  expect(digest).toMatchObject({type:"DAILY_ACTION_DIGEST",eventKey:"beauty-digest:s:2026-10-22"});
  report.carried.mockResolvedValue(true);
  expect(await digest.messagesFor({id:"r1"})).toEqual([]);
  expect(report.carried).toHaveBeenCalledWith("s","r1","store-manager-report:s:2026-10-21",undefined,new Date("2026-10-21T13:00Z"));
  report.carried.mockResolvedValue(false);
  expect(await digest.messagesFor({id:"r2"})).toBeNull();
  // Outside both windows nothing is sent or caught up.
  report.send.mockClear();m.send.mockClear();await runBeautyManagerReminders(new Date("2026-10-22T03:00Z"));
  expect(report.send).not.toHaveBeenCalled();expect(m.send).not.toHaveBeenCalled();
});

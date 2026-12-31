import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';

import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {isOwnedTestSocket} from "./helpers/owned-test-socket.mjs";
// Run only on the dedicated loopback fixture or the QA runner's private socket.
// The action authentication and outbound notification delivery are substituted;
// real Prisma clients, store lock, actions, intent state, card/ledger/payment,
// command replay, cashbook and activation audit execute against PostgreSQL.
const url=process.env.QA_BEAUTY_REAL_PG;
const allowed=!!url&&process.env.BEAUTY_DATABASE_MODE==='legacy'&&process.env.DATABASE_URL===url&&process.env.DIRECT_URL===url&&(()=>{try{const u=new URL(url);return u.protocol==='postgresql:'&&u.hostname==='127.0.0.1'&&u.port==='55441'&&u.pathname==='/beauty_service_qa'&&!u.search&&!u.hash;}catch{return false;}})();
const socket=process.env.QA_OWNED_PG_SOCKET;
const ownedUrl=socket && 'postgresql://postgres@localhost:5432/acceptance_test?host='+encodeURIComponent(socket);
const owned=!!socket && isOwnedTestSocket(socket,socket) && process.env.DATABASE_URL===ownedUrl &&
 process.env.DIRECT_URL===ownedUrl && process.env.BOOKING_CONCURRENCY_TEST_DATABASE_URL===ownedUrl &&
 (process.env.BEAUTY_DATABASE_MODE??'legacy')==='legacy';
const users=vi.hoisted(()=>({member:{storeId:'svc-qa-store',userId:'svc-qa-member',customerId:'svc-qa-customer'},manager:{storeId:'svc-qa-store',userId:'svc-qa-manager',manager:true}}));
vi.mock('server-only',()=>({}));
vi.mock('@/server/beauty/access',async(importOriginal)=>{const real=await importOriginal<typeof import('@/server/beauty/access')>();return {...real,beautyMember:vi.fn(async()=>users.member),beautyManager:vi.fn(async()=>users.manager)};});
vi.mock('@/lib/feature-gate',()=>({requireStoreFeature:vi.fn(async()=>{}),hasStoreFeature:vi.fn(async()=>true),getStoreLimitsByStoreId:vi.fn(async()=>({}))}));
vi.mock('@/lib/permissions',()=>({requirePermission:vi.fn(async()=>({id:users.manager.userId,role:'ADMIN'})),checkPermission:vi.fn(async()=>true),isOwner:vi.fn(()=>true)}));
vi.mock('@/lib/session',()=>({requireSession:vi.fn(async()=>({id:users.manager.userId,role:'ADMIN',staffId:null})),getCurrentUser:vi.fn(async()=>({id:users.manager.userId,role:'ADMIN',staffId:null}))}));
vi.mock('@/server/beauty/manager-notifications',()=>({notifyBeautyBookingManagers:vi.fn(),notifyBeautyPurchaseManagers:vi.fn()}));
vi.mock('@/server/services/plan-activation-notification-kick',()=>({kickPlanActivationNotifications:vi.fn()}));

import {prisma} from '@/lib/db';
import {beautyPrisma} from '@/lib/beauty-db';
import {beautyTransaction} from '@/server/beauty/access';
import {requestBeautyPlan} from '@/server/actions/beauty';
import {prepareBeautyMemberPurchaseIntent,readBeautyMemberPurchaseIntent,cancelBeautyMemberPurchaseIntent,acknowledgeBeautyMemberPurchaseIntent} from '@/server/actions/beauty-member-purchase-intent';
import {prepareBeautyOnlineConfirm,commitBeautyOnlineConfirm,acknowledgeBeautyOnlineConfirm} from '@/server/actions/beauty-online-confirm-intent';
import {assertOnlineConfirmationSettled} from '@/server/beauty/online-confirm-guard';
import {refund} from '@/server/beauty/commerce';
import {correctBeautyTransaction} from '@/server/beauty/transaction-correction';

const storeId=users.member.storeId,customerId=users.member.customerId;
const planId='svc-qa-plan';
const details={expectedStoreId:storeId,planId,lastFour:'1234',expectedName:'合成十次方案',expectedPrice:5000,expectedSessions:10,expectedRevision:0};
const newKey=()=>crypto.randomUUID();
describe.skipIf(!allowed&&!owned)('real isolated beauty purchase and accounting services',()=>{
 beforeAll(async()=>{
  if(owned){
   const {Client}=createRequire(import.meta.url)('pg');
   const db=new Client({host:socket,user:"postgres",database:"acceptance_test",port:5432});
   await db.connect();
   try{
    const {rows}=await db.query("SELECT current_setting('data_directory') AS directory,current_setting('listen_addresses') AS listeners");
    if(rows[0].directory!==socket!.replace(/\/socket$/,"/pg")||rows[0].listeners!=="")throw Error("Unowned test database");
    for(const name of ["20261028111327_beauty_plan_purchase_intents","20261028123112_beauty_member_purchase_intents"]){
     await db.query(readFileSync("supabase/migrations/"+name+".sql","utf8"));
    }
   }finally{await db.end();}
   vi.stubEnv("BEAUTY_PLAN_PURCHASE_INTENTS_ENABLED","1");
   vi.stubEnv("BEAUTY_MEMBER_PURCHASE_INTENTS_ENABLED","1");
   vi.stubEnv("AUTH_SECRET",crypto.randomUUID());
  }
  await prisma.user.createMany({data:[{id:users.member.userId,name:'合成會員',role:'CUSTOMER'},{id:users.manager.userId,name:'合成店長',role:'OWNER'}]});
  await prisma.store.create({data:{id:storeId,name:'合成美業店',slug:storeId,industryModule:'BEAUTY'}});
  await prisma.customer.create({data:{id:customerId,storeId,name:'合成顧客',phone:'0900000091'}});
  await prisma.shopConfig.create({data:{storeId,shopName:'合成美業店',bankName:'合成銀行',bankAccountNumber:'123456789'}});
  await beautyPrisma.beautySetting.create({data:{storeId,notifications:false}});
  await beautyPrisma.beautyPlan.create({data:{id:planId,storeId,name:details.expectedName,price:details.expectedPrice,sessions:details.expectedSessions,revision:details.expectedRevision,validDays:90,serviceIds:['svc-qa-service'],customerPurchasable:true}});
 });
 afterAll(async()=>{vi.unstubAllEnvs();await Promise.all([prisma.$disconnect(),beautyPrisma.$disconnect()]);});
 it('parallel bookings and cancellation replay',async()=>{
 const {reserveParty,transition}=await import('@/server/beauty/booking');
 const a=users.manager;
 await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "CourseRoom"(id text,name text,"storeId" text,"isActive" boolean)');
 await prisma.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS "CourseRental"(id text,"storeId" text,"roomId" text,"cancelledAt" timestamptz,"occupiedStartsAt" timestamptz,"occupiedEndsAt" timestamptz)');
 await prisma.$executeRaw`INSERT INTO "CourseRoom" (id,name,"storeId","isActive") VALUES ('room','room',${storeId},true)`;
 await prisma.businessHours.createMany({data:Array.from({length:7},(_,dayOfWeek)=>({storeId,dayOfWeek,openTime:"08:00",closeTime:"20:00"}))});
 await beautyPrisma.beautyService.create({data:{id:"s",storeId,name:"service",duration:60,price:500}});
 await beautyPrisma.beautyTechnician.create({data:{storeId,name:"tech",gender:"FEMALE",serviceIds:["s"],rates:{s:{mode:"FIXED",value:300}},weekly:Array.from({length:7},(_,day)=>({day,start:"08:00",end:"20:00"}))}});
 const input=(await import("@/lib/beauty/contracts")).partyInput.parse({date:new Date(Date.now()+7*86400000).toISOString().slice(0,10),time:"10:00",people:[{name:"test",phone:"0900000091",serviceId:"s",serviceRevision:0,customerId,preference:"ANY",specifiedTechnicianId:null,cardId:null,notes:""}],requestKey:newKey(),policyRevision:0,isTrial:false,contactName:"test",phone:"0900000091"});
 const reserve=()=>beautyTransaction(a,tx=>reserveParty(tx,a,structuredClone(input)));
 const receipts=await Promise.all(Array.from({length:6},reserve));
 expect(new Set(receipts.map(r=>r.ids[0])).size).toBe(1);
 expect(await beautyPrisma.beautyAppointment.count()).toBe(1);
 const cancel=()=>beautyTransaction(a,tx=>transition(tx,a,{id:receipts[0].ids[0],revision:0,target:"CANCELLED",reason:"QA"}));
 const results=await Promise.allSettled(Array.from({length:6},cancel));
 if(results[0].status==="rejected"&&results.every(x=>x.status==="rejected"))throw results[0].reason;
 expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
 expect(await beautyPrisma.beautyAppointment.count({where:{status:"CANCELLED"}})).toBe(1);
 expect(await beautyPrisma.beautyLedger.count()).toBe(0);
 });
 it('replays a lost member response, confirms once, and blocks refund until acknowledged',async()=>{
  const requestKey=newKey(),input={...details,requestKey};
  expect(await prepareBeautyMemberPurchaseIntent(input)).toMatchObject({success:true,data:{status:'PREPARED'}});
  const [first,retry]=await Promise.all([requestBeautyPlan(input),requestBeautyPlan(input)]);
  expect(first.success&&retry.success).toBe(true);
  if(!first.success||!retry.success)throw Error('member order failed');
  expect(retry.data.id).toBe(first.data.id);
  expect(await beautyPrisma.beautyPurchase.count({where:{storeId,customerId}})).toBe(1);
  expect(await readBeautyMemberPurchaseIntent({expectedStoreId:storeId,requestKey})).toMatchObject({success:true,data:{status:'COMMITTED',purchaseId:first.data.id}});
  expect(await acknowledgeBeautyMemberPurchaseIntent({expectedStoreId:storeId,requestKey,purchaseId:first.data.id})).toMatchObject({success:true});
  const confirm={expectedStoreId:storeId,orderId:first.data.id,requestKey:newKey()};
  expect(await prepareBeautyOnlineConfirm(confirm)).toMatchObject({success:true,data:{status:'PREPARED',amount:5000}});
  const [a,b]=await Promise.all([commitBeautyOnlineConfirm(confirm),commitBeautyOnlineConfirm(confirm)]);
  expect(a.success&&b.success).toBe(true);if(!a.success||!b.success)throw Error('confirmation failed');
  expect(a.data.purchaseId).toBe(b.data.purchaseId);
  const cardId=a.data.purchaseId!;
  expect(await beautyPrisma.beautyCard.count({where:{storeId,customerId}})).toBe(1);
  expect(await beautyPrisma.beautyLedger.count({where:{storeId,cardId,kind:'GRANT'}})).toBe(1);
  const sale=await beautyPrisma.beautyPayment.findMany({where:{storeId,cardId,kind:'SALE'}});
  expect(sale).toHaveLength(1);expect(sale[0].amount).toBe(5000);
  expect(await prisma.cashbookEntry.count({where:{storeId,id:`beauty:${sale[0].id}`}})).toBe(1);
  await expect(beautyTransaction(users.manager,tx=>assertOnlineConfirmationSettled(tx,storeId,{cardId}))).rejects.toThrow('尚未完成的核帳確認');
  await expect(beautyTransaction(users.manager,tx=>refund(tx,users.manager,{requestKey:newKey(),paymentId:sale[0].id,amount:5000,method:'OTHER',reason:'合成測試'}))).rejects.toThrow('尚未完成的核帳確認');
  // A verified, unused sale may be voided. Roll this isolated probe back to
  // independently verify the explicit acknowledgement path below.
  const rollback=new Error("QA rollback");
  await expect(beautyTransaction(users.manager,async tx=>{
   await correctBeautyTransaction(tx,users.manager,{requestKey:newKey(),purchaseId:sale[0].id,expectedRevision:0,reason:'合成測試',operation:'void'});
   await assertOnlineConfirmationSettled(tx,storeId,{cardId});
   throw rollback;
  })).rejects.toBe(rollback);
  expect(await acknowledgeBeautyOnlineConfirm(confirm)).toMatchObject({success:true,data:{status:'ACKNOWLEDGED'}});
  await expect(beautyTransaction(users.manager,tx=>assertOnlineConfirmationSettled(tx,storeId,{cardId}))).resolves.toBeUndefined();
 });
 it('honours the original snapshot when confirming a legacy pending order',async()=>{
  await beautyPrisma.beautyPlan.update({where:{id:planId},data:{price:7000,revision:1}});
  const order=await beautyPrisma.beautyPurchase.create({data:{storeId,customerId,planId,lastFour:'5678',snapshot:{id:planId,name:'舊方案快照',sessions:5,price:2300,validDays:90,serviceIds:['svc-qa-service'],revision:0,allowShared:false,active:true}}});
  const input={expectedStoreId:storeId,orderId:order.id,requestKey:newKey()};
  expect(await prepareBeautyOnlineConfirm(input)).toMatchObject({success:true,data:{amount:2300}});
  const result=await commitBeautyOnlineConfirm(input);expect(result.success).toBe(true);if(!result.success)throw Error('legacy confirm failed');
  const card=await beautyPrisma.beautyCard.findUniqueOrThrow({where:{id:result.data.purchaseId!}});
  expect(card).toMatchObject({name:'舊方案快照',sessions:5,paid:2300});
  expect(await acknowledgeBeautyOnlineConfirm(input)).toMatchObject({success:true});
 });
 it('rejects a changed plan and a request arriving after cancellation',async()=>{
  const changed={...details,requestKey:newKey()};
  expect(await prepareBeautyMemberPurchaseIntent(changed)).toMatchObject({success:true});
  const before=await beautyPrisma.beautyPurchase.count({where:{storeId,customerId}});
  expect(await requestBeautyPlan(changed)).toMatchObject({success:false,error:expect.stringContaining('變更')});
  expect(await cancelBeautyMemberPurchaseIntent({expectedStoreId:storeId,requestKey:changed.requestKey})).toMatchObject({success:true,data:{status:'CANCELLED'}});
  expect(await requestBeautyPlan(changed)).toMatchObject({success:false,error:expect.stringContaining('取消')});
  expect(await beautyPrisma.beautyPurchase.count({where:{storeId,customerId}})).toBe(before);
 });
 it.each([24,48])('purchases %i beauty services and preserves the real balance after reservation, attendance and cancellation',async(sessions)=>{
  const {reserveParty,transition}=await import('@/server/beauty/booking');
  const a=users.manager;
  const longCustomer='svc-qa-customer-'+sessions,longPlan='svc-qa-plan-'+sessions,phone='09000000'+sessions;
  await prisma.customer.create({data:{id:longCustomer,storeId,name:'合成長方案顧客',phone}});
  await beautyPrisma.beautyPlan.create({data:{id:longPlan,storeId,name:'合成長方案',price:5000,sessions,revision:0,validDays:365,serviceIds:['s'],customerPurchasable:true}});
  const originalCustomer=users.member.customerId;
  users.member.customerId=longCustomer;
  try{
   const purchase={...details,planId:longPlan,expectedName:'合成長方案',expectedSessions:sessions,requestKey:newKey()};
   expect(await prepareBeautyMemberPurchaseIntent(purchase)).toMatchObject({success:true});
   const order=await requestBeautyPlan(purchase);expect(order.success).toBe(true);if(!order.success)throw Error('long plan order failed');
   expect(await acknowledgeBeautyMemberPurchaseIntent({expectedStoreId:storeId,requestKey:purchase.requestKey,purchaseId:order.data.id})).toMatchObject({success:true});
   const confirm={expectedStoreId:storeId,orderId:order.data.id,requestKey:newKey()};
   expect(await prepareBeautyOnlineConfirm(confirm)).toMatchObject({success:true,data:{amount:5000}});
   const result=await commitBeautyOnlineConfirm(confirm);expect(result.success).toBe(true);if(!result.success)throw Error('long plan confirmation failed');
   const cardId=result.data.purchaseId!;
   expect(await acknowledgeBeautyOnlineConfirm(confirm)).toMatchObject({success:true});
   const card=()=>beautyPrisma.beautyCard.findUniqueOrThrow({where:{id:cardId}});
   expect(await card()).toMatchObject({sessions,remaining:sessions});
   expect(await beautyPrisma.beautyLedger.findMany({where:{storeId,cardId,kind:'GRANT'}})).toMatchObject([{delta:sessions}]);
   const booking=(await import('@/lib/beauty/contracts')).partyInput.parse({date:new Date(Date.now()+(sessions===24?8:9)*86400000).toISOString().slice(0,10),time:'10:00',people:[{name:'test',phone,serviceId:'s',serviceRevision:0,customerId:longCustomer,preference:'ANY',specifiedTechnicianId:null,cardId,notes:''}],requestKey:newKey(),policyRevision:0,isTrial:false,contactName:'test',phone});
   const reserve=()=>beautyTransaction(a,tx=>reserveParty(tx,a,structuredClone(booking)));
   const receipt=await reserve();expect((await reserve()).ids).toEqual(receipt.ids);
   expect(await card()).toMatchObject({remaining:sessions});
   expect(await beautyPrisma.beautyLedger.count({where:{storeId,cardId,kind:'RESERVE'}})).toBe(1);
   await beautyTransaction(a,tx=>transition(tx,a,{id:receipt.ids[0],revision:0,target:'COMPLETED',reason:'QA'}));
   expect(await card()).toMatchObject({sessions,remaining:sessions-1});
   await beautyTransaction(a,tx=>transition(tx,a,{id:receipt.ids[0],revision:1,target:'CANCELLED',reason:'QA'}));
   expect(await card()).toMatchObject({sessions,remaining:sessions});
   const entries=await beautyPrisma.beautyLedger.findMany({where:{storeId,cardId}});
   expect(entries.reduce((sum,e)=>sum+e.delta,0)).toBe(sessions);
  }finally{users.member.customerId=originalCustomer;}
 },30000);
});

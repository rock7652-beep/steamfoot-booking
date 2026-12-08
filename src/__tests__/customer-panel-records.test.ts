import {beforeEach,expect,it,vi} from "vitest";
const m=vi.hoisted(()=>({permission:vi.fn(),canReadBookings:vi.fn(),customer:vi.fn(),booking:vi.fn(),transaction:vi.fn(),cashbook:vi.fn(),wallet:vi.fn(),audit:vi.fn()}));
vi.mock("@/lib/db",()=>({prisma:{customer:{findFirst:m.customer},booking:{findMany:m.booking},transaction:{findMany:m.transaction},cashbookEntry:{findMany:m.cashbook},customerPlanWallet:{findFirst:m.wallet},auditLog:{findMany:m.audit}}}));
vi.mock("@/lib/permissions",()=>({requirePermission:m.permission,checkPermission:m.canReadBookings}));
vi.mock("@/lib/store",()=>({getActiveStoreForRead:async()=>"store-a"}));
vi.mock("@/lib/manager-visibility",()=>({getStoreFilter:()=>({storeId:"store-a"})}));
vi.mock("@/lib/store-view-context-server",()=>({resolveStoreViewContextFromCookie:async()=>null,storeIdForViewContext:(id:string)=>id,userForViewContext:(user:unknown)=>user}));
import {getCustomerPanelRecords,getCustomerPanelWalletSessions} from "@/server/actions/customer-panel-records";
import {steamDisplayFixture} from './fixtures/steam-makeup-display';
beforeEach(()=>{vi.clearAllMocks();m.permission.mockResolvedValue({role:"OWNER",staffId:"staff-a"});m.customer.mockResolvedValue({id:"customer-a",storeId:"store-a",user:null});});
it("rejects the wrong store without reading booking or consumption data",async()=>{
 m.customer.mockResolvedValue(null);expect((await getCustomerPanelRecords("customer-b","consumption")).success).toBe(false);
 expect(m.customer).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({id:"customer-b",storeId:"store-a",mergedIntoCustomerId:null})}));expect(m.transaction).not.toHaveBeenCalled();
});
it("requires transaction read even when customer read is allowed",async()=>{
 m.permission.mockImplementation(async(code:string)=>{if(code==="transaction.read")throw new Error("permission denied");return{role:"STAFF"};});
 expect((await getCustomerPanelRecords("customer-a","consumption")).success).toBe(false);expect(m.transaction).not.toHaveBeenCalled();
});
it("paginates the merged transaction and retail stream without dropping either source",async()=>{
 const tx=Array.from({length:21},(_,i)=>({id:`t${i}`,createdAt:new Date(Date.UTC(2026,9,30-i,12)),transactionType:"PACKAGE_PURCHASE",planNameSnapshot:"方案",paymentStatus:"CONFIRMED",amount:100,paymentMethod:"CASH",note:null}));
 const cash=Array.from({length:21},(_,i)=>({id:`c${i}`,entryDate:new Date(Date.UTC(2026,9,30-i)),category:"零售-商品",amount:50,paymentMethod:"CASH",note:null}));
 m.transaction.mockResolvedValue(tx);m.cashbook.mockResolvedValue(cash);
 const first=await getCustomerPanelRecords("customer-a","consumption",1),second=await getCustomerPanelRecords("customer-a","consumption",2);
 expect(first.success&&first.data.rows).toHaveLength(20);expect(second.success&&second.data.rows).toHaveLength(20);
 if(first.success&&second.success){expect(new Set([...first.data.rows,...second.data.rows].map(r=>r.id)).size).toBe(40);expect(first.data.rows[0].id).toBe("transaction:t0");expect(first.data.rows[1].id).toBe("cashbook:c0");}
});
it("keeps booking page queries bounded and scoped",async()=>{
 m.booking.mockResolvedValue([]);const result=await getCustomerPanelRecords("customer-a","bookings",3);expect(result.success).toBe(true);
 expect(m.booking).toHaveBeenCalledWith(expect.objectContaining({where:{customerId:"customer-a",storeId:"store-a"},skip:40,take:21}));expect(m.transaction).not.toHaveBeenCalled();
});

it("filters past bookings before pagination while retaining store scope",async()=>{
 m.booking.mockResolvedValue([]);
 expect((await getCustomerPanelRecords("customer-a","bookings",2,"past")).success).toBe(true);
 expect(m.booking).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({customerId:"customer-a",storeId:"store-a",OR:expect.arrayContaining([expect.objectContaining({bookingDate:expect.objectContaining({lt:expect.any(Date)})}),expect.objectContaining({slotTime:expect.objectContaining({lt:expect.any(String)})})])}),skip:20,take:21}));
});

it("applies item and business-date filters before database pagination",async()=>{
 m.booking.mockResolvedValue([]);m.transaction.mockResolvedValue([]);m.cashbook.mockResolvedValue([]);
 expect((await getCustomerPanelRecords("customer-a","bookings",2,"all",{from:"2026-11-01",to:"2026-11-02",item:"十堂"})).success).toBe(true);
 expect(m.booking.mock.calls[0][0]).toMatchObject({skip:20,take:21,where:{storeId:"store-a",customerId:"customer-a",bookingDate:{gte:new Date("2026-11-01T00:00:00Z"),lte:new Date("2026-11-02T00:00:00Z")},AND:[{OR:[{customerPlanWallet:{plan:{name:{contains:"十堂"}}}}]}]}});
 expect((await getCustomerPanelRecords("customer-a","consumption",1,"all",{from:"2026-11-01",to:"2026-11-02",item:"十堂"})).success).toBe(true);
 expect(m.transaction.mock.calls[0][0].where).toMatchObject({OR:[{planNameSnapshot:{contains:"十堂"}}],createdAt:{gte:new Date("2026-10-31T16:00:00Z"),lte:new Date("2026-11-02T15:59:59.999Z")}});
 expect(m.cashbook.mock.calls[0][0].where).toMatchObject({OR:[{category:{contains:"十堂"}}],entryDate:{gte:new Date("2026-11-01T00:00:00Z"),lte:new Date("2026-11-02T00:00:00Z")}});
});
it("rejects inverted dates before reading record sources",async()=>{
 expect((await getCustomerPanelRecords("customer-a","bookings",1,"all",{from:"2026-11-03",to:"2026-11-01"})).success).toBe(false);expect(m.booking).not.toHaveBeenCalled();
});


it.each([['單次服務','SINGLE'],['首次體驗','FIRST_TRIAL']])('finds walletless %s before pagination and keeps the past date scope',async(label,type)=>{
 m.booking.mockResolvedValue([{id:'walletless',bookingDate:new Date('2026-01-02T00:00:00Z'),slotTime:'11:00',bookingType:type,bookingStatus:'COMPLETED',people:1,notes:null}]);
 const result=await getCustomerPanelRecords('customer-a','bookings',2,'past',{from:'2026-01-01',to:'2026-01-31',item:label});
 expect(result.success&&result.data.rows[0].label).toContain(label);
 const query=m.booking.mock.calls[0][0];
 expect(query).toMatchObject({skip:20,take:21,where:{customerId:'customer-a',storeId:'store-a',bookingDate:{gte:new Date('2026-01-01T00:00:00Z'),lte:new Date('2026-01-31T00:00:00Z')},AND:[{OR:[{customerPlanWallet:{plan:{name:{contains:label}}}},{bookingType:{in:[type]}}]}]}});
 expect(query.where.OR).toHaveLength(2);
});


it.each([['單次消費','SINGLE_PURCHASE'],['體驗購買','TRIAL_PURCHASE']])('searches the displayed %s transaction label when no plan snapshot exists',async(label,type)=>{
 m.transaction.mockResolvedValue([]);m.cashbook.mockResolvedValue([]);
 expect((await getCustomerPanelRecords('customer-a','consumption',2,'all',{item:label})).success).toBe(true);
 expect(m.transaction.mock.calls[0][0]).toMatchObject({take:41,where:{customerId:'customer-a',storeId:'store-a',OR:[{planNameSnapshot:{contains:label}},{planNameSnapshot:null,transactionType:{in:[type]}},{planNameSnapshot:'',transactionType:{in:[type]}}]}});
});
it('can search the fallback retail label without dropping customer/store scope',async()=>{
 m.transaction.mockResolvedValue([]);m.cashbook.mockResolvedValue([]);
 await getCustomerPanelRecords('customer-a','consumption',1,'all',{item:'現場消費'});
 expect(m.cashbook.mock.calls[0][0].where).toMatchObject({customerId:'customer-a',storeId:'store-a',type:'INCOME',OR:[{category:{contains:'現場消費'}},{category:null},{category:''}]});
});

const walletRows=()=>[
 {id:'used',sessionNo:1,status:'COMPLETED',reservedAt:null,completedAt:new Date('2026-07-07'),voidedAt:null,voidReason:null,booking:{id:'source',storeId:'store-a',customerId:'customer-a',bookingDate:new Date('2026-07-07'),slotTime:'10:00',bookingStatus:'NO_SHOW',isMakeup:false,people:1,attendedPeople:0,generatedCredits:[{id:'credit',storeId:'store-a',customerId:'customer-a',originalBookingId:'source',isUsed:true,bookingLink:null,usedBooking:{id:'makeup',storeId:'store-a',customerId:'customer-a',bookingDate:new Date('2026-07-14'),slotTime:'10:00',bookingStatus:'COMPLETED',isMakeup:true,people:1,attendedPeople:1}}]}},
 {id:'available',sessionNo:2,status:'AVAILABLE',reservedAt:null,completedAt:null,voidedAt:null,voidReason:null,booking:null},
];
it('wallet detail display shares the stable per-cell count allocation and preserves genuine group sources',async()=>{
 const {wallet}=steamDisplayFixture(['UNARRANGED','SCHEDULED','COMPLETED']);
 m.customer.mockResolvedValue({id:wallet.customerId,storeId:wallet.storeId,user:null});
 m.canReadBookings.mockResolvedValue(true);m.audit.mockResolvedValue([]);
 m.wallet.mockResolvedValue({sessions:wallet.sessions.map((row,i)=>({...row,sessionNo:i+1,reservedAt:null,voidReason:null})).reverse()});
 const result=await getCustomerPanelWalletSessions(wallet.customerId,'wallet');
 expect(result.success).toBe(true);if(!result.success)return;
 const used=result.data.filter(row=>row.status==='COMPLETED').sort((a,b)=>a.id.localeCompare(b.id));
 expect(used.map(row=>row.makeup?.state)).toEqual(['COMPLETED','SCHEDULED',undefined]);
 expect(used.every(row=>JSON.stringify(row.makeup?.records)===JSON.stringify(used[0].makeup?.records))).toBe(true);
 expect(used[2].makeup?.group).toEqual({total:3,scheduled:1,completed:1,noShow:0,unarranged:1});
 expect(result.data.filter(row=>row.status==='AVAILABLE').every(row=>row.makeup===undefined)).toBe(true);
});
it.each([true,false])('wallet details/void rows remain readable with booking.read=%s, with no unauthorized booking fields',async canRead=>{
 m.permission.mockResolvedValue({role:'MANAGER',staffId:'staff-a'});
 m.canReadBookings.mockResolvedValue(canRead);
 m.wallet.mockResolvedValue({sessions:walletRows()});
 const correction={id:'correction',sessionId:'available',sessionNo:2,reason:'test correction'};
 m.audit.mockResolvedValue([{targetId:'available',afterJson:{record:correction}}]);
 const result=await getCustomerPanelWalletSessions('customer-a','wallet');
 expect(result.success).toBe(true);
 expect(m.permission.mock.calls.map(([code])=>code)).toEqual(['customer.read','wallet.read']);
 expect(m.canReadBookings).toHaveBeenCalledWith('MANAGER','staff-a','booking.read');
 const query=m.wallet.mock.calls[0][0];
 expect(query.where).toEqual({id:'wallet',customerId:'customer-a',storeId:'store-a'});
 expect(query.select.sessions.select.booking).toEqual(canRead?expect.objectContaining({select:expect.any(Object)}):undefined);
 if(!result.success)return;
 expect(result.data).toHaveLength(2);
 expect(result.data[1]).toMatchObject({id:'available',status:'AVAILABLE',corrections:[correction]});
 if(canRead){
  expect(result.data[0]).toMatchObject({booking:{bookingStatus:'NO_SHOW'},makeup:{state:'COMPLETED'}});
  expect(result.data[0].booking).not.toHaveProperty('generatedCredits');
 }else{
  for(const row of result.data){expect(row.booking).toBeNull();expect(row.makeup).toBeUndefined();}
  expect(JSON.stringify(result.data)).not.toContain('makeup');
  expect(JSON.stringify(result.data)).not.toContain('10:00');
 }
});
it.each(['customer.read','wallet.read'])('wallet sessions still require %s',async denied=>{
 m.permission.mockImplementation(async(code:string)=>{if(code===denied)throw new Error('denied');return{role:'MANAGER',staffId:'staff-a'};});
 expect((await getCustomerPanelWalletSessions('customer-a','wallet')).success).toBe(false);
 expect(m.wallet).not.toHaveBeenCalled();expect(m.audit).not.toHaveBeenCalled();
});
it.each(['foreign','suspended','missing-wallet'])('wallet sessions keep %s scope rejection',async kind=>{
 m.canReadBookings.mockResolvedValue(false);
 if(kind==='foreign')m.customer.mockResolvedValue(null);
 if(kind==='suspended')m.customer.mockResolvedValue({id:'customer-a',storeId:'store-a',user:{status:'SUSPENDED'}});
 m.wallet.mockResolvedValue(null);
 expect((await getCustomerPanelWalletSessions('customer-a','wallet')).success).toBe(false);
 expect(m.audit).not.toHaveBeenCalled();
 if(kind!=='missing-wallet')expect(m.wallet).not.toHaveBeenCalled();
});

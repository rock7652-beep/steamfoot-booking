vi.mock("@/app/(dashboard)/dashboard/courses/music-customer-attention",()=>({MusicCustomerAttention:()=>null}));
vi.mock("@/server/actions/music-student-makeups",()=>({loadMusicStudentMakeups:vi.fn().mockResolvedValue({success:true,data:null}),loadMusicMakeupScheduleOptions:vi.fn(),createMusicStudentMakeupSchedule:vi.fn()}));
vi.mock("@/lib/session",()=>({getCurrentUser:vi.fn(),requireSession:vi.fn()}));
vi.mock("@/app/(dashboard)/dashboard/courses/customer-transaction-action",()=>({CustomerTransactionAction:()=>null}));
vi.mock("@/components/admin/store-member-connection-panel", () => ({ StoreMemberConnectionPanel: () => null }));
// @vitest-environment jsdom
vi.mock("@/server/actions/course-phone-view",()=>({loadCoursePhoneConnection:vi.fn().mockResolvedValue({success:true,data:{anchorCustomerId:"person",learnerCount:1,grantId:null,linked:false,canConfirm:false,pending:[]}}),confirmCoursePhoneLogin:vi.fn(),confirmCoursePhoneView:vi.fn(),removeCoursePhoneView:vi.fn()}));

import {act,createElement,useState} from "react";
import {createRoot,type Root} from "react-dom/client";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
vi.mock("@/app/(dashboard)/dashboard/customers/_components/customer-panel-advanced",()=>({CustomerPanelAdvanced:()=>null}));
vi.mock("@/server/actions/music-student-workspace",()=>({loadMusicStudentWorkspace:vi.fn().mockResolvedValue({success:true,data:{balance:null,next:null,tuition:null,opening:null,canReadBookings:false}})}));
vi.mock("@/server/actions/course-batch",()=>({applyCourseBatchStatus:vi.fn(),courseStatusImpact:vi.fn()}));
vi.mock("@/components/customer-labels",()=>({CustomerLabels:()=>null}));
vi.mock("@/server/actions/course-customer-note", () => ({ saveCourseCustomerNote: vi.fn() }));
vi.mock("@/server/actions/course-card-reservations",()=>({loadCourseCardReservations:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false,scoped:false})}));
vi.mock("@/server/actions/course-browse",()=>({browseCourseCards:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),searchCourseCustomers:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),loadCourseCustomerSearchIndex:vi.fn().mockResolvedValue({success:true,rows:[],complete:true})}));
vi.mock("@/components/admin/course-batch-selection",()=>({CourseBatchBar:()=>null}));
vi.mock("@/server/actions/course-checkout-status",()=>({getCourseCheckoutCashStatus:vi.fn().mockResolvedValue({success:true,status:"OPEN"})}));
const m=vi.hoisted(()=>({query:"customerId=person",save:vi.fn(),refresh:vi.fn(),courseAssign:vi.fn(),sportsSave:vi.fn(),browse:vi.fn(),management:vi.fn(),adjust:vi.fn(),replace:vi.fn(),order:vi.fn()}));
vi.mock("next/navigation",()=>({usePathname:()=>"/dashboard/courses",useRouter:()=>({refresh:m.refresh,replace:m.replace}),useSearchParams:()=>new URLSearchParams(m.query)}));
vi.mock("@/components/admin/right-sheet",()=>({RightSheet:({children,width,fitContent,maxHeight}:{children:unknown;width:number;fitContent:boolean;maxHeight?:number})=>createElement("aside",{"data-width":width,"data-max-height":maxHeight,"data-fit-content":String(fitContent)},children as never)}));
vi.mock("@/components/customer-attribution-form",()=>({CustomerAttributionForm:()=>null}));
vi.mock("@/server/actions/course-customer-attribution",()=>({saveCourseCustomerAttribution:vi.fn(),searchCourseReferrerCandidates:vi.fn()}));
vi.mock("@/server/actions/course-members",()=>({saveCourseCustomer:m.save,saveCoursePointPlan:vi.fn(),assignCoursePointCard:m.courseAssign,setCourseCardMembers:vi.fn(),loadCourseCustomerBookings:vi.fn().mockResolvedValue({success:true,data:[],hasMore:false}),loadMusicJoinOptions:vi.fn().mockResolvedValue({success:true,options:[]})}));
vi.mock("@/server/actions/course-purchase-intent",()=>({prepareCoursePurchaseIntent:vi.fn(),getCoursePurchaseIntent:vi.fn(),getPendingCoursePurchaseIntent:vi.fn(),cancelCoursePurchaseIntent:vi.fn(),acknowledgeCoursePurchaseIntent:vi.fn()}));
vi.mock("@/server/actions/course-display-order",()=>({saveCourseDisplayOrder:m.order}));
vi.mock("@/server/actions/music-student-workspace",()=>({loadMusicStudentWorkspace:vi.fn().mockResolvedValue({success:true,data:{balance:null,next:null,canReadBookings:true}})}));
vi.mock("@/server/actions/course-staff",()=>({saveCourseStaff:vi.fn()}));
vi.mock("@/app/(dashboard)/dashboard/courses/customer-purchases",()=>({CourseCustomerPurchases:()=>{const [value,setValue]=useState("");return createElement("input",{"aria-label":"測試收款篩選",value,onChange:(event:{target:{value:string}})=>setValue(event.target.value)});}}));
vi.mock("@/app/(dashboard)/dashboard/courses/customer-bookings",()=>({CourseCustomerBookings:()=>null}));
vi.mock("@/app/(dashboard)/dashboard/courses/customer-list",()=>({CourseCustomerList:()=>null}));
vi.mock("@/app/(dashboard)/dashboard/courses/customer-health",()=>({CourseCustomerHealth:()=>createElement("p",null,"量測管理內容")}));
vi.mock("@/server/actions/sports-staging",()=>({saveSportsFee:m.sportsSave}));
vi.mock('@/lib/customer-primary-snapshot',()=>({readCustomerPrimary:async(input:{customerId:string;storeId:string;dataScope?:'operational'|'legacy'})=>{
 const cards=await m.browse({customerId:input.customerId,dataScope:input.dataScope,search:'',history:false,page:0},input.storeId);
 return {success:true,cards:{...cards,progress:cards.rows.map((card:{id:string})=>({cardId:card.id,result:{success:true,data:{available:true,total:10,completed:[],voided:[]}}}))},next:{success:true,data:[],hasMore:false}};
}}));
vi.mock('@/lib/course-card-read-client',()=>({readNativeCourseCards:(...args:unknown[])=>m.browse(...args),readCourseCardProgress:vi.fn().mockResolvedValue({success:true,data:{total:10,completed:[]}})}));
vi.mock('@/app/(dashboard)/dashboard/courses/card-progress',()=>({CourseCardProgress:()=>createElement('div',{'data-grid':true},'方案日期格')}));
vi.mock('@/server/actions/course-card-management',()=>({saveCourseCardManagement:m.management}));
vi.mock('@/server/actions/course-session-adjustment',()=>({saveCourseSessionAdjustment:m.adjust}));
import {browseCourseCards} from '@/server/actions/course-browse';
import {CourseMemberWorkspace} from "@/app/(dashboard)/dashboard/courses/member-workspace";
import {CoursePurchaseIntentProvider} from "@/app/(dashboard)/dashboard/courses/purchase-recovery";
let host:HTMLDivElement,root:Root;
const props={view:"customers" as const,templates:[],people:[{id:"person",name:"測試學員",phone:"0900000000",email:null,gender:null,birthday:"",height:null,lineName:null,serviceNote:null,address:null,notes:null,emergencyContactName:null,emergencyContactPhone:null}],plans:[],cards:[],canEdit:true,canCreate:true,canManageStaff:false,canAssign:true,canReadBookings:true,canReadTransactions:true,healthEnabled:true,customerRows:[],canReadCards:true,assignmentStaff:[],canAssignManager:false};
const click=async(text:string)=>{const find=()=>[...host.querySelectorAll("button")].find(b=>b.textContent===text||b.getAttribute("aria-label")===text);await vi.waitFor(()=>expect(find(),text).toBeTruthy());await act(async()=>find()!.click());};
beforeEach(()=>{m.query="customerId=person";vi.clearAllMocks();
 // Match the router contract: replacing a URL updates the next rendered search params.
 window.history.replaceState(null,"","/dashboard/courses?"+m.query);
 m.replace.mockImplementation((href:string)=>{const url=new URL(href,window.location.href);m.query=url.search.slice(1);window.history.replaceState(null,"",url.pathname+url.search+url.hash);});
m.browse.mockResolvedValue({success:true,rows:[],hasMore:false});vi.mocked(browseCourseCards).mockResolvedValue({success:true,rows:[],hasMore:false,totals:[]});Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});host=document.createElement("div");document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();});
it("preserves the edit draft across tabs and closes without redundant confirmation",async()=>{
 await act(async()=>root.render(createElement(CourseMemberWorkspace,props)));
 await click("編輯顧客資料");
 const input=host.querySelector('input[name="name"]') as HTMLInputElement;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"尚未儲存姓名");input.dispatchEvent(new Event("input",{bubbles:true}));});
 await click("總覽");await click("全部紀錄");await click("總覽");await click("編輯顧客資料");
 expect((host.querySelector('input[name="name"]') as HTMLInputElement).value).toBe("尚未儲存姓名");
 vi.spyOn(window,"confirm").mockReturnValue(false);await click("關閉顧客資料");
 expect(window.confirm).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled();expect(host.querySelector("aside")).toBeNull();
});
it("does not show unauthorized wallet, record, health, or edit controls",async()=>{
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,canEdit:false,canCreate:false,canAssign:false,canReadCards:false,canReadBookings:false,canReadTransactions:false,healthEnabled:false})));
 const buttons=[...host.querySelectorAll("button")].map(b=>b.getAttribute("aria-label")??b.textContent);
 for(const label of ["購買方案","新增方案","購課／續購","全部紀錄","健康追蹤","編輯顧客資料","儲存"])expect(buttons).not.toContain(label);
});

it("opens measurement management from a music customer's profile when health is enabled", async () => {
 await act(async () => root.render(createElement(CourseMemberWorkspace, { ...props, music: true })));
 await click("健康追蹤");
 expect(host.textContent).toContain("量測管理內容");
 await click("總覽");
 expect(host.textContent).not.toContain("量測管理內容");
});
it("separates plan products and held plans into compact views",async()=>{
 const plans=[{id:"plan",name:"運動十點方案",points:10,price:1000,validDays:30,isActive:true,unit:"POINT",templateIds:[]}];
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,view:"plans",plans})));
 expect(host.textContent).toContain("方案商品");
 expect(host.textContent).toContain("NT$ 100／點");
 expect(host.textContent).not.toContain("搜尋方案／共卡成員");
 await click("顧客持有方案");
 expect(host.querySelector('input[placeholder="搜尋方案／共卡成員"]')).not.toBeNull();
 expect([...host.querySelectorAll("button")].map(button=>button.textContent)).toContain("購買方案");
 expect(host.textContent).not.toContain("單位價格");
});

it.each([false,true])("opens plan checkout without preloaded customers (music=%s)",async music=>{
 const plans=[{id:"plan",name:"驗收方案",points:10,price:100,validDays:90,isActive:true,unit:music?"SESSION":"POINT",templateIds:[]}];
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,view:"plans",sportsNative:!music,music,people:[],plans})));
 await click("顧客持有方案");
 const purchase=[...host.querySelectorAll("button")].find(b=>b.textContent===(music?"購課／續購":"購買方案"))!;
 expect(purchase.disabled).toBe(false);
 await click(music?"購課／續購":"購買方案");
 expect(host.querySelector('input[aria-label="搜尋顧客姓名、電話或 LINE 名稱"]')).not.toBeNull();
 const form=host.querySelector<HTMLFormElement>('#course-member-form')!;
 expect(form).not.toBeNull();
 expect(form.checkValidity()).toBe(false);
});

it("keeps checkout disabled when there are no active plans",async()=>{
 const plans=[{id:"plan",name:"下架方案",points:10,price:100,validDays:90,isActive:false,unit:"POINT",templateIds:[]}];
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,view:"plans",sportsNative:true,people:[],plans})));
 await click("顧客持有方案");
 expect([...host.querySelectorAll("button")].find(b=>b.textContent==="購買方案")!.disabled).toBe(true);
});

it("does not expose plan checkout without assignment permission",async()=>{
 const plans=[{id:"plan",name:"驗收方案",points:10,price:100,validDays:90,isActive:true,unit:"POINT",templateIds:[]}];
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,view:"plans",people:[],plans,canAssign:false})));
 await click("顧客持有方案");
 expect([...host.querySelectorAll("button")].some(b=>b.textContent==="購買方案")).toBe(false);
});

it("keeps the customer shell and navigation stable across internal pages",async()=>{
 await act(async()=>root.render(createElement(CourseMemberWorkspace,props)));
 const shell=host.querySelector("aside");
 expect(shell?.getAttribute("data-width")).toBe("1100");
 expect(shell?.getAttribute("data-fit-content")).toBe("false");
 expect(shell?.getAttribute("data-max-height")).toBe("900");
 for(const label of ["購買方案","總覽","健康追蹤","總覽","全部紀錄","總覽"]){
  await click(label);
  expect(host.querySelector("aside")).toBe(shell);
  expect(shell?.getAttribute("data-width")).toBe("1100");
  expect(shell?.getAttribute("data-fit-content")).toBe("false");
  expect(host.querySelector("h2")?.textContent).toBe("測試學員");
  expect(host.querySelector('nav[aria-label="顧客資料分區"]')).not.toBeNull();
 }
 await click("編輯顧客資料");
 expect(host.querySelector('input[name="name"]')).not.toBeNull();
 await click("返回總覽");
 expect([...host.querySelectorAll("button")].map(b=>b.getAttribute("aria-label")??b.textContent)).toContain("編輯顧客資料");
 expect(host.querySelector("aside")).toBe(shell);
});

it("combines purchase and shared-card filters immediately without changing purchase settings", async () => {
 const base={points:10,price:1000,validDays:90,isActive:true,unit:"POINT" as const,templateIds:[]};
 const plans=[{...base,id:"public",name:"公開共卡",customerPurchasable:true,allowShared:true},{...base,id:"internal",name:"後台個人",customerPurchasable:false,allowShared:false},{...base,id:"legacy",name:"舊方案",allowShared:false}];
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,view:"plans",plans})));
 const names=()=>[...host.querySelectorAll("tbody tr td:first-child button[data-plan-name]")].map(b=>b.getAttribute("aria-label"));
 const filter=async(label:string,value:string)=>{const el=host.querySelector<HTMLSelectElement>(`[aria-label="${label}"]`)!;await act(async()=>{el.value=value;el.dispatchEvent(new Event("change",{bubbles:true}));});};
 await filter("購買方式篩選","backend");expect(names()).toEqual(["後台個人"]);
 await filter("共卡篩選","allowed");expect(names()).toEqual([]);
 await filter("購買方式篩選","customer");expect(names()).toEqual(["公開共卡"]);
 await filter("共卡篩選","disabled");expect(names()).toEqual(["舊方案"]);
 expect(plans[0]).toMatchObject({customerPurchasable:true});
});

it('closes a saved sports fee and immediately shows its confirmed name and purchase mode',async()=>{
 const plan={id:'fee',name:'原收費名稱',points:10,price:5800,storeCost:0,validDays:90,isActive:true,unit:'SESSION',templateIds:['template'],sportsMode:'LEGACY',chargeSettings:null,customerPurchasable:true,allowShared:false};
 const sportsData={storeId:'store',date:'2026-11-06',subjects:[],coaches:[],rooms:[],lessons:[],students:[],customers:[],fees:[{id:plan.id,subject:'subject',name:plan.name,unit:'堂數',amount:10,price:5800,days:90,cost:1,shared:false,templateId:'template',snapshot:JSON.stringify(plan)}]};
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,view:'plans',people:[],sportsNative:true,previewStoreId:'store',sportsData,plans:[plan]})));
 await act(async()=>host.querySelector<HTMLButtonElement>('[data-plan-name="原收費名稱"]')!.click());
 const input=host.querySelector<HTMLInputElement>('input[name="name"]')!;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'更新後收費名稱');input.dispatchEvent(new Event('input',{bubbles:true}));host.querySelector<HTMLInputElement>('input[name="purchaseMode"][value="backend"]')!.click();});
 m.sportsSave.mockResolvedValue({success:true,data:{...plan,name:'更新後收費名稱',customerPurchasable:false}});
 await act(async()=>host.querySelector<HTMLFormElement>('#course-member-form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true})));
 expect(m.sportsSave).toHaveBeenCalledWith(expect.objectContaining({name:'更新後收費名稱',customerPurchasable:false}));
 expect(host.querySelector('aside')).toBeNull();
 expect(host.querySelector('[data-plan-name="原收費名稱"]')).toBeNull();
 const row=host.querySelector<HTMLButtonElement>('[data-plan-name="更新後收費名稱"]')!;
 expect(row.closest('tr')!.textContent).toContain('僅後台指派');
 await act(async()=>row.click());
 expect(host.querySelector<HTMLInputElement>('input[name="name"]')!.value).toBe('更新後收費名稱');
 expect(host.querySelector<HTMLInputElement>('input[name="purchaseMode"][value="backend"]')!.checked).toBe(true);
});

it("keeps exactly one music summary when entering and leaving checkout repeatedly",async()=>{
 const errors=vi.spyOn(console,"error");
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,music:true})));
 for(let i=0;i<3;i++){
  const add=[...host.querySelectorAll("aside button")].find(button=>button.textContent==="購課／續購");
  await act(async()=>{(add as HTMLButtonElement).click();});
  await click("‹ 返回 測試學員 詳情");
  expect(host.querySelectorAll('[aria-label="顧客總覽"]').length).toBe(1);expect([...host.querySelectorAll('nav[aria-label="顧客資料分區"] button')].map(b=>b.textContent)).toEqual(["總覽","健康追蹤"]);
 }
 expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key|Encountered two children/);
});


it("uses scheduling flags without fee-editor data when deciding whether staff can purchase",async()=>{
 const plans=[{id:"plan",name:"已關閉通用卡",points:10,price:100,validDays:90,isActive:true,unit:"POINT",templateIds:[],sportsMode:"OPEN"}];
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,view:"plans",sportsNative:true,schedulingModes:{selfBookingEnabled:false,assignedSchedulingEnabled:true},people:[],plans})));
 await click("顧客持有方案");
 expect([...host.querySelectorAll("button")].find(b=>b.textContent==="購買方案")!.disabled).toBe(true);
});
it('offers a service purchase slot without changing the original plan form for other modules',async()=>{
 const source={purchaseService:({customerId}:{customerId?:string})=>createElement('p',null,'單次服務顧客 '+customerId),browseCards:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),cashStatus:vi.fn().mockResolvedValue({success:true,status:'OPEN'}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty',canManageMembers:true} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource;
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,source,initialCustomerId:'person',initialAction:'assign'})));
 const select=host.querySelector<HTMLSelectElement>('[aria-label="消費類型"]')!;expect(select).toBeTruthy();expect(select.textContent).toContain('多次方案');expect(select.textContent).toContain('單次／體驗');
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')!.set!.call(select,'service');select.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(host.textContent).toContain('單次服務顧客 person');expect(host.querySelector('form#course-member-form')).toBeNull();expect([...host.querySelectorAll('button')].some(b=>b.textContent==='確認結帳')).toBe(false);
});

it('beauty-source checkout discovers a previously committed purchase and requires explicit acknowledgement',async()=>{
 sessionStorage.clear();const key='11111111-1111-4111-8111-111111111111',done={status:'COMMITTED' as const,requestKey:key,purchaseId:'card-1'};
 const transport={prepare:vi.fn(),get:vi.fn().mockResolvedValue({success:true,data:done}),getPending:vi.fn().mockResolvedValue({success:true,data:done}),cancel:vi.fn(),acknowledge:vi.fn().mockResolvedValue({success:true,data:done})};
 const assign=vi.fn(),source={assign,browseCards:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),cashStatus:vi.fn().mockResolvedValue({success:true,status:'OPEN'}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty'} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource;
 await act(async()=>root.render(createElement(CoursePurchaseIntentProvider,{enabled:true,storeId:'beauty-test',family:'beauty-plan',transport},createElement(CourseMemberWorkspace,{...props,source,initialCustomerId:'person',initialAction:'assign'}))));
 expect(transport.getPending).toHaveBeenCalledWith('person');expect(host.textContent).toContain('這筆購買已完成');expect(transport.acknowledge).not.toHaveBeenCalled();expect(assign).not.toHaveBeenCalled();
 await click('確認完成並繼續購買');expect(transport.acknowledge).toHaveBeenCalledWith('person',key);expect(assign).not.toHaveBeenCalled();expect(host.textContent).not.toContain('這筆購買已完成');
});

it('beauty-source checkout blocks an unknown prior outcome and does not submit a purchase',async()=>{
 sessionStorage.clear();const transport={prepare:vi.fn(),get:vi.fn(),getPending:vi.fn().mockRejectedValue(new Error('offline')),cancel:vi.fn(),acknowledge:vi.fn()};
 const assign=vi.fn(),source={assign,browseCards:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),cashStatus:vi.fn().mockResolvedValue({success:true,status:'OPEN'}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty'} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource;
 await act(async()=>root.render(createElement(CoursePurchaseIntentProvider,{enabled:true,storeId:'beauty-test',family:'beauty-plan',transport},createElement(CourseMemberWorkspace,{...props,source,initialCustomerId:'person',initialAction:'assign'}))));
 expect(host.textContent).toContain('購買結果尚未確認');expect(host.textContent).toContain('請勿再次收款');expect(assign).not.toHaveBeenCalled();expect(transport.prepare).not.toHaveBeenCalled();
 const submit=host.querySelector<HTMLButtonElement>('button[form="course-member-form"]');expect(submit?.disabled).toBe(true);
});

it.each(['beauty','course'])('%s checkout submits once and requires acknowledgement before another purchase',async family=>{
 sessionStorage.clear();const key='11111111-1111-4111-8111-111111111111',prepared={status:'PREPARED' as const,requestKey:key,purchaseId:null},done={status:'COMMITTED' as const,requestKey:key,purchaseId:'purchase-1'};
 vi.spyOn(crypto,'randomUUID').mockReturnValue(key);const transport={prepare:vi.fn().mockResolvedValue({success:true,data:prepared}),get:vi.fn().mockResolvedValue({success:true,data:done}),getPending:vi.fn().mockResolvedValue({success:true,data:null}),cancel:vi.fn(),acknowledge:vi.fn().mockResolvedValue({success:true,data:done})};
 const assign=vi.fn().mockResolvedValue({success:true}),purchaseCompleted=vi.fn();m.courseAssign.mockResolvedValue({success:true});
 const source=family==='beauty'?{assign,purchaseCompleted,browseCards:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),cashStatus:vi.fn().mockResolvedValue({success:true,status:'OPEN'}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty'} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource:undefined;
 const plan={id:'plan',name:'測試方案',points:10,price:1000,validDays:90,isActive:true,unit:'POINT',templateIds:[]};
 await act(async()=>root.render(createElement(CoursePurchaseIntentProvider,{enabled:true,storeId:'test-store',family,transport},createElement(CourseMemberWorkspace,{...props,source,plans:[plan],initialCustomerId:'person',initialAction:'assign'}))));
 const method=host.querySelector<HTMLSelectElement>('select[name="paymentMethod"]')!;expect(method).toBeTruthy();await act(async()=>{method.value='CARD';method.dispatchEvent(new Event('change',{bubbles:true}));});
 const form=host.querySelector<HTMLFormElement>('#course-member-form')!;expect(form).toBeTruthy();await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
 expect(transport.prepare).toHaveBeenCalledOnce();expect((family==='beauty'?assign:m.courseAssign)).toHaveBeenCalledOnce();expect(host.textContent).toContain('這筆購買已完成');expect(transport.acknowledge).not.toHaveBeenCalled();expect(purchaseCompleted).not.toHaveBeenCalled();
 await click('確認完成並繼續購買');expect(transport.acknowledge).toHaveBeenCalledWith('person',key);expect(host.textContent).not.toContain('這筆購買已完成');if(family==='beauty')expect(purchaseCompleted).toHaveBeenCalledOnce();else expect(host.querySelector('#course-member-form')).not.toBeNull();
});

it('does not enable beauty recovery when the server rollout flag is off',async()=>{
 sessionStorage.clear();const transport={prepare:vi.fn(),get:vi.fn(),getPending:vi.fn(),cancel:vi.fn(),acknowledge:vi.fn()};
 const source={assign:vi.fn(),browseCards:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),cashStatus:vi.fn().mockResolvedValue({success:true,status:'OPEN'}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty'} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource;
 await act(async()=>root.render(createElement(CoursePurchaseIntentProvider,{enabled:false,storeId:'beauty-test',family:'beauty-plan',transport},createElement(CourseMemberWorkspace,{...props,source,initialCustomerId:'person',initialAction:'assign'}))));
 expect(transport.getPending).not.toHaveBeenCalled();expect(host.textContent).not.toContain('購買結果尚未確認');
});

it('beauty-source late status for a previous customer cannot appear in the next customer window',async()=>{
 sessionStorage.clear();let release!:(v:{success:true;data:{status:'COMMITTED';requestKey:string;purchaseId:string}})=>void;
 const prior=new Promise<{success:true;data:{status:'COMMITTED';requestKey:string;purchaseId:string}}>(resolve=>{release=resolve});
 const transport={prepare:vi.fn(),get:vi.fn(),getPending:vi.fn((id:string)=>id==='person'?prior:Promise.resolve({success:true as const,data:null})),cancel:vi.fn(),acknowledge:vi.fn()};
 const source={assign:vi.fn(),browseCards:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),cashStatus:vi.fn().mockResolvedValue({success:true,status:'OPEN'}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty'} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource;
 const people=[...props.people,{...props.people[0],id:'other',name:'另一位顧客'}];
 const view=(id:string)=>createElement(CoursePurchaseIntentProvider,{enabled:true,storeId:'beauty-test',family:'beauty-plan',transport},createElement(CourseMemberWorkspace,{...props,key:id,people,source,initialCustomerId:id,initialAction:'assign'}));
 await act(async()=>root.render(view('person')));await act(async()=>root.render(view('other')));
 await act(async()=>release({success:true,data:{status:'COMMITTED',requestKey:'11111111-1111-4111-8111-111111111111',purchaseId:'old-card'}}));
 expect(transport.getPending).toHaveBeenCalledWith('other');expect(host.textContent).not.toContain('這筆購買已完成');expect(host.textContent).toContain('另一位顧客');expect(transport.acknowledge).not.toHaveBeenCalled();
});

it('opens the module staff entry instead of the generic course staff action',async()=>{
 const open=vi.fn(),source={staffAction:{label:'加入為技師',available:(id:string)=>id==='person',open},browseCards:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),bookings:vi.fn().mockResolvedValue({success:true,data:[],hasMore:false}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty'} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource;
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,source,canManageStaff:false})));
 expect([...host.querySelectorAll('header button')].some(button=>button.textContent==='加入為技師')).toBe(true);
 await click('加入為技師');expect(open).toHaveBeenCalledWith('person');expect(host.textContent).not.toContain('加入為教練');
});

it.each(['調整期限','註銷方案'])('opens %s in the same selected-card context without replacing the customer shell or route',async action=>{
 const card={id:'inline-card-'+action,name:'鋼琴十堂',unit:'SESSION',remaining:10,held:0,available:10,expiresAt:'2027-12-31T15:59:59.999Z',closed:false,expired:false,members:[{id:'person',name:'測試學員'}],entries:[],templateIds:[],sessionAdjustments:[]};
 m.browse.mockResolvedValue({success:true,rows:[card],hasMore:false});vi.mocked(browseCourseCards).mockResolvedValue({success:true,rows:[card],hasMore:false} as never);
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,previewStoreId:'store',canManageCards:true})));
 m.replace.mockClear();const url=window.location.href,panels=host.querySelectorAll('aside').length;
 await click('鋼琴十堂 更多操作');
 await act(async()=>[...document.querySelectorAll('button')].find(button=>button.textContent===action)!.click());
 expect(host.querySelector('[aria-label="方案管理"]')).not.toBeNull();expect(host.querySelector('[data-grid]')).not.toBeNull();expect(host.querySelectorAll('aside')).toHaveLength(panels);
 if(action==='調整期限')expect(host.querySelector('[aria-label="新到期日"]')).not.toBeNull();else expect(host.textContent).toContain('收回剩餘 10 堂');
 expect(m.replace).not.toHaveBeenCalled();expect(m.refresh).not.toHaveBeenCalled();expect(window.location.href).toBe(url);expect(m.management).not.toHaveBeenCalled();expect(m.adjust).not.toHaveBeenCalled();
 await click('取消');expect(host.querySelector('[aria-label="新到期日"]')).toBeNull();expect(host.querySelector('[data-grid]')).not.toBeNull();
});

it('rechecks the current card status before exposing an inline financial form',async()=>{
 const card={id:'now-closed-card',name:'已更新方案',unit:'SESSION',remaining:10,held:0,available:10,expiresAt:null,closed:false,expired:false,members:[{id:'person',name:'測試學員'}],entries:[],templateIds:[]};
 m.browse.mockImplementation(async(args:{cardId?:string})=>({success:true,rows:[args.cardId?{...card,closed:true}:card],hasMore:false}));vi.mocked(browseCourseCards).mockResolvedValue({success:true,rows:[{...card,closed:true}],hasMore:false,totals:[]} as never);
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,previewStoreId:'store',canManageCards:true})));
 await click('已更新方案 更多操作');
 await act(async()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='調整期限')!.click());
 expect(host.textContent).toContain('方案狀態已變更');expect(host.querySelector('[aria-label="新到期日"]')).toBeNull();expect(m.management).not.toHaveBeenCalled();expect(m.adjust).not.toHaveBeenCalled();
});

it('uses the native module progress reader in the customer overview instead of the course reader',async()=>{
 const card={id:'beauty-progress',name:'護理十次',unit:'SESSION',remaining:10,held:0,available:10,expiresAt:'2027-12-31T15:59:59.999Z',closed:false,expired:false,members:[{id:'person',name:'測試學員'}],entries:[],templateIds:[],sessionAdjustments:[]};
 const progress=vi.fn(()=>createElement('p',null,'美業完整方案格子'));
 const source={cardProgress:progress,browseCards:vi.fn().mockResolvedValue({success:true,rows:[card],hasMore:false}),bookings:vi.fn().mockResolvedValue({success:true,data:[],hasMore:false}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty'} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource;
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,source,previewStoreId:'beauty-store'})));
 await vi.waitFor(()=>expect(host.textContent).toContain('美業完整方案格子')); expect(progress).toHaveBeenCalledWith(expect.objectContaining({id:'beauty-progress'}),expect.objectContaining({customerId:'person'}));
});

it('paginates active and inactive plans together, and expands all filtered rows for cross-page ordering',async()=>{
 const plans=Array.from({length:22},(_,i)=>({id:`page-${i}`,name:`正式課程${String(i+1).padStart(2,'0')}`,points:4,price:3200,validDays:90,isActive:i<21,unit:'SESSION',templateIds:[]}));
 m.order.mockResolvedValue({success:true,revision:1});
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,view:'plans',music:true,plans,people:[]})));
 expect(host.querySelectorAll('[data-course-order="plan"]')).toHaveLength(20);
 expect(host.textContent).not.toContain('下架方案');expect(host.textContent).toContain('共 22 筆');
 await click('下一頁');expect(host.querySelectorAll('[data-course-order="plan"]')).toHaveLength(2);expect(host.textContent).toContain('下架方案');
 await click('調整順序');expect(host.querySelectorAll('[data-course-order="plan"]')).toHaveLength(22);expect(host.querySelector('[aria-label="清單分頁"]')).toBeNull();
 const handle=host.querySelector<HTMLButtonElement>('[data-row-id="page-20"] button')!;
 await act(async()=>handle.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true})));
 await vi.waitFor(()=>expect(m.order).toHaveBeenCalledOnce());const ids=m.order.mock.calls[0][0].ids;expect(ids).toHaveLength(22);expect(ids.indexOf('page-20')).toBeLessThan(ids.indexOf('page-19'));
 await click('完成排序');expect(host.textContent).toContain('第 2／2 頁');expect(host.querySelectorAll('[data-course-order="plan"]')).toHaveLength(2);
});
it('allows ordering within a search and preserves hidden plan identities',async()=>{
 const plans=['指定甲','隱藏中間','指定乙'].map((name,i)=>({id:`filter-${i}`,name,points:4,price:3200,validDays:90,isActive:true,unit:'SESSION',templateIds:[]}));
 m.order.mockResolvedValue({success:true,revision:1});
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,view:'plans',music:true,plans,people:[]})));
 const search=host.querySelector<HTMLInputElement>('input[aria-label="搜尋"]')!;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(search,'指定');search.dispatchEvent(new Event('input',{bubbles:true}));});
 expect(host.querySelectorAll('[data-course-order="plan"]')).toHaveLength(2);
 await act(async()=>host.querySelector<HTMLButtonElement>('[data-row-id="filter-2"] button')!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true})));
 expect(m.order).toHaveBeenCalledWith(expect.objectContaining({ids:['filter-2','filter-0','filter-1']}));
});
it.each([{scope:[]},{scope:['verified-item']}])('only asks to review an OPEN card when its resolved plan scope is absent (%j)',async({scope})=>{
 const card={id:'open-card',name:'通用課卡',unit:'SESSION',remaining:19,held:0,available:19,expiresAt:'2027-05-09T15:59:59Z',members:[{id:'person',name:'測試學員'}],templateIds:[],openScopeTemplateIds:scope,sportsMode:'OPEN',entries:[],allowShared:false};
 m.browse.mockResolvedValue({success:true,rows:[card],hasMore:false});
 vi.mocked(browseCourseCards).mockResolvedValue({success:true,rows:[card],hasMore:false} as never);
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,previewStoreId:'store',sportsNative:true,cards:[card] as never,initialCustomerId:'person',initialCardId:'open-card'})));
 await vi.waitFor(()=>expect(document.body.textContent).not.toContain('讀取方案詳細資料中'));
 expect(document.body.textContent?.includes('此已購方案科目待核對')).toBe(scope.length===0);
});

it('opens Beauty plan management from the overview menu with the selected operation',async()=>{
 const card={id:'beauty-menu-card',name:'護理六次',unit:'SESSION',remaining:6,held:0,available:6,expiresAt:'2027-12-31T15:59:59.999Z',closed:false,expired:false,members:[{id:'person',name:'測試學員'}],entries:[],templateIds:[],sessionAdjustments:[]};
 const management=vi.fn((_card:unknown,callbacks:{initialAction?:string})=>createElement('p',null,`美業管理 ${callbacks.initialAction??''}`));
 const source={cardManagement:management,cardProgress:()=>createElement('p',null,'美業日期格'),browseCards:vi.fn().mockResolvedValue({success:true,rows:[card],hasMore:false}),bookings:vi.fn().mockResolvedValue({success:true,data:[],hasMore:false}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty'} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource;
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,source,previewStoreId:'beauty-store',canManageCards:false})));
 await click('護理六次 更多操作');
 await act(async()=>[...document.querySelectorAll('button')].find(button=>button.textContent==='調整期限')!.click());
 await vi.waitFor(()=>expect(management).toHaveBeenCalledWith(expect.objectContaining({id:card.id}),expect.objectContaining({initialAction:'expiry'})));
 expect(m.management).not.toHaveBeenCalled();expect(m.adjust).not.toHaveBeenCalled();expect(m.courseAssign).not.toHaveBeenCalled();
});

it.each([true,false])('keeps the native staff entry in the profile header (music=%s)',async music=>{
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,music,canManageStaff:true})));
 const label=music?'加入為教師':'加入為教練';
 expect([...host.querySelectorAll('header button')].some(button=>button.textContent===label)).toBe(true);
 expect([...host.querySelectorAll('button')].filter(button=>button.textContent===label)).toHaveLength(1);
 await click(label);expect(host.querySelector('#course-member-form')).not.toBeNull();
 const {saveCourseStaff}=await import('@/server/actions/course-staff');expect(saveCourseStaff).not.toHaveBeenCalled();
});

it.each([['payments','purchases'],['bookings','bookings']])('keeps the legacy music %s link at the matching records destination',async(tab,kind)=>{
 m.query='customerId=person&studentTab='+tab;
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,music:true})));
 expect(host.querySelector<HTMLSelectElement>('[aria-label="紀錄類型"]')?.value).toBe(kind);
 expect([...host.querySelectorAll('nav[aria-label="顧客資料分區"] button')].map(button=>button.textContent)).toEqual(["總覽","健康追蹤"]);
 expect(host.querySelector('h3')?.textContent).toBe('全部紀錄');
});

it('retains record filters through the data view and switching record types',async()=>{
 await act(async()=>root.render(createElement(CourseMemberWorkspace,props)));
 await click('全部紀錄');
 const input=host.querySelector<HTMLInputElement>('[aria-label="測試收款篩選"]')!;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,'原查詢條件');input.dispatchEvent(new Event('input',{bubbles:true}));});
 await click('總覽');await click('總覽');await click('全部紀錄');
 expect(host.querySelector<HTMLInputElement>('[aria-label="測試收款篩選"]')?.value).toBe('原查詢條件');
 const select=host.querySelector<HTMLSelectElement>('[aria-label="紀錄類型"]')!;
 await act(async()=>{select.value='bookings';select.dispatchEvent(new Event('change',{bubbles:true}));});
 await act(async()=>{select.value='purchases';select.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(host.querySelector<HTMLInputElement>('[aria-label="測試收款篩選"]')?.value).toBe('原查詢條件');
});


it.each([false,true])('keeps both overview cards, their DOM and scroll position while switching every menu action (music=%s)',async music=>{
 const card={id:'retained-card',name:'保留原卡片',unit:'SESSION',remaining:8,held:0,available:8,expiresAt:'2027-12-31T15:59:59.999Z',closed:false,expired:false,members:[{id:'person',name:'測試學員'}],entries:[],templateIds:[],sessionAdjustments:[]};
 const other={...card,id:'other-card',name:'另一份方案'};
 m.browse.mockImplementation(async(args:{cardId?:string})=>({success:true,rows:args.cardId?[card,other].filter(row=>row.id===args.cardId):[card,other],hasMore:false}));
 vi.mocked(browseCourseCards).mockResolvedValue({success:true,rows:[card,other],hasMore:false} as never);
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,music,previewStoreId:'store',canManageCards:true})));
 await vi.waitFor(()=>expect(host.querySelectorAll('[aria-label="方案摘要"]')).toHaveLength(2));
 const overview=host.querySelector('[aria-label="顧客總覽"]'),cards=[...host.querySelectorAll('[aria-label="方案摘要"]')],scroller=host.querySelector<HTMLDivElement>('[data-course-person-scroll]')!;
 scroller.scrollTop=320;const url=window.location.href;
 for(const action of ['補登已上課','註銷堂數','調整期限','使用紀錄','註銷方案','補登已上課']){
  await click('保留原卡片 更多操作');await act(async()=>[...document.querySelectorAll<HTMLButtonElement>('button')].find(button=>button.textContent===action)!.click());
  expect(host.querySelector('[aria-label="顧客總覽"]')).toBe(overview);expect([...host.querySelectorAll('[aria-label="方案摘要"]')]).toEqual(cards);
  expect(scroller.scrollTop).toBe(320);expect(window.location.href).toBe(url);
 }
 expect(host.querySelector('[aria-label="補登已上課"]')).not.toBeNull();expect(m.management).not.toHaveBeenCalled();expect(m.adjust).not.toHaveBeenCalled();
});

it('normalizes an old data-tab link to the visible overview with one attribution row',async()=>{
 m.query='customerId=person&studentTab=data';
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,people:[{...props.people[0],email:'qa@example.invalid',birthday:'1990-01-01'}]})));
 expect(host.querySelector('[aria-label="顧客總覽"]')).not.toBeNull();expect(host.querySelectorAll('[aria-label="歸屬設定"]')).toHaveLength(1);expect(host.textContent).toContain('qa@example.invalid');
 expect([...host.querySelectorAll('nav button')].some(button=>button.textContent==='資料')).toBe(false);
});


it.each(['music','sports','beauty'])('places %s attribution with identity before plans and keeps the original edit flow',async module=>{
 const source=module==='beauty'?{browseCards:vi.fn().mockResolvedValue({success:true,rows:[],hasMore:false}),bookings:vi.fn().mockResolvedValue({success:true,data:[],hasMore:false}),choices:[],sessionUnitLabel:'次',basePath:'/dashboard/beauty'} as unknown as import('@/app/(dashboard)/dashboard/courses/member-source').CourseCustomerSource:undefined;
 await act(async()=>root.render(createElement(CourseMemberWorkspace,{...props,music:module==='music',source,canAssignManager:true,people:[{...props.people[0],email:'qa@example.invalid'}]})));
 const identity=host.querySelector('[aria-label="顧客聯絡與常用操作"]')!,attribution=host.querySelector('[aria-label="歸屬設定"]')!,overview=host.querySelector('[aria-label="顧客總覽"]')!;
 expect(identity.contains(attribution)).toBe(true);expect(host.querySelector('header')?.contains(identity)).toBe(false);expect(identity.closest('[data-course-person-scroll]')).not.toBeNull();expect(attribution.compareDocumentPosition(overview)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();expect(host.querySelectorAll('[aria-label="歸屬設定"]')).toHaveLength(1);expect(identity.textContent).toContain('qa@example.invalid');
 await click('修改歸屬');expect(attribution.textContent).toContain('取消修改');expect(host.querySelector('[aria-label="顧客總覽"]')).toBe(overview);
});

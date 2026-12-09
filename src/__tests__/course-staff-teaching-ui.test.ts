// @vitest-environment jsdom
import {act,createElement} from "react";
import {createRoot,type Root} from "react-dom/client";
import {renderToString} from "react-dom/server";
import {beforeEach,afterEach,it,expect,vi} from "vitest";
const m=vi.hoisted(()=>({read:vi.fn(),save:vi.fn(),refresh:vi.fn(),search:vi.fn(),income:vi.fn(),setupQuery:""}));
vi.mock('@/server/actions/course-fee-history-correction',()=>({previewCourseFeeCorrection:vi.fn(),applyCourseFeeCorrection:vi.fn()}));
vi.mock("@/server/actions/course-availability",()=>({getCourseStaffAvailability:async()=>({inheritStoreHours:true,weekly:[],exceptions:[]}),saveCourseStaffAvailabilityException:vi.fn(),saveCourseStaffWeeklyAvailability:vi.fn()}));
vi.mock("@/server/actions/course-browse",()=>({searchCourseCustomers:m.search,loadCourseCustomerSearchIndex:async()=>({success:true,rows:[]})}));
vi.mock("next/navigation",()=>({useRouter:()=>({refresh:m.refresh}),usePathname:()=>"/dashboard/staff",useSearchParams:()=>new URLSearchParams(m.setupQuery)}));
vi.mock("@/lib/course-staff-teaching-read-client",()=>({readNativeCourseStaffTeaching:m.read}));
vi.mock("@/server/actions/course-staff",()=>({readCourseStaffTeaching:m.read,saveCourseStaff:m.save}));
vi.mock("@/lib/course-work-permission-client",()=>({saveCourseOwnIncomeAccess:m.income}));
vi.mock("@/components/admin/course-batch-selection",()=>({CourseBatchBar:()=>null}));
vi.mock("@/server/actions/course-status",()=>({setCourseStatus:vi.fn()}));
vi.mock("@/server/actions/course-batch",()=>({applyCourseBatchStatus:vi.fn(),courseStatusImpact:vi.fn()}));
vi.mock("@/components/admin/course-status-button",async(importOriginal)=>{const actual=await importOriginal<typeof import("@/components/admin/course-status-button")>();return {...actual,CourseStatusButton:()=>null};});
vi.mock("@/components/admin/course-display-order",()=>({useCourseDisplayOrder:()=>({compare:()=>0,rowProps:()=>({}),handle:()=>null})}));
import {CourseStaffWorkspace} from "@/app/(dashboard)/dashboard/courses/staff-workspace";
let host:HTMLDivElement,root:Root;
const staff={updatedAt:"2026-09-21T00:00:00.000Z",id:"t",name:"老師",kind:"coach" as const,coachEnabled:true,qualificationIds:["y"],qualificationsConfirmed:true,coachLoginReady:false,birthday:"",emergencyContactRelation:"家人",assignments:[],email:"",phone:"0900000000",emergencyContactName:"聯絡人",emergencyContactPhone:"0900000001",active:true,memberEnabled:true,permissions:[],customerId:""};
beforeEach(()=>{m.setupQuery="";vi.resetAllMocks();vi.stubGlobal("fetch",vi.fn(async(_url,init)=>{
 const body=JSON.parse(init.body);const result=await m.save({teachingFees:undefined,musicSettings:undefined,defaultClassFee:undefined,...body.values});
 return {json:async()=>result.success?{success:true,storeId:"s",data:{rows:[{...staff,...body.values,id:body.values.id??"new",name:body.values.name,role:"CUSTOMER",canEdit:true,linkedStaffId:"",linkedStaffName:"",financeTeacherIds:null,contactEmail:"",notificationsEnabled:false,defaultClassFee:"",updatedAt:"2026-09-22T00:00:00.000Z"}]}}:result};
}));m.search.mockResolvedValue({success:true,rows:[],hasMore:false});Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});host=document.createElement("div");document.body.append(host);root=createRoot(host);m.read.mockResolvedValue({success:true,version:"2026-09-21T00:00:00.000Z",qualificationIds:["y"],fees:[{templateId:"y",rules:[{mode:"CLASS",value:500}],revision:2}]});m.save.mockResolvedValue({success:false,error:"儲存失敗，請重試"});});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
async function render(canManage=true){await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",staff:[staff],maxStaff:10,templates:[{id:"y",name:"瑜珈"},{id:"s",name:"肌力"}],customers:[],canManage,feeEnabled:canManage,permissionGroups:[]})));}
it("server-renders the direct create entry without document and opens its form after mounting",async()=>{
 const props={initialCreate:true,previewStoreId:"s",staff:[],maxStaff:10,templates:[],customers:[],canManage:true,permissionGroups:[]};
 const browserDocument=globalThis.document;
 vi.stubGlobal("document",undefined);
 try {expect(renderToString(createElement(CourseStaffWorkspace,props))).not.toContain('id="course-staff-form"');}
 finally {vi.stubGlobal("document",browserDocument);}
 await act(async()=>root.render(createElement(CourseStaffWorkspace,props)));
 expect(document.getElementById("course-staff-form")).not.toBeNull();
});
it("switching back to Owner immediately checks every permission and preserves the lower-role draft",async()=>{
 const manager={...staff,id:"manager",name:"驗收帳號",kind:"manager" as const,role:"STAFF",coachEnabled:false,email:"qa@example.invalid",permissions:["customer.read"]};
 const codes=[{code:"customer.read",label:"查看顧客"},{code:"customer.update",label:"編輯顧客"},{code:"teacher.compensation.read",label:"查看教師拆帳"}];
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",accountKind:"manager",staff:[manager],maxStaff:10,templates:[],customers:[],canManage:true,canAssignRoles:true,permissionGroups:[{label:"功能",codes}]})));
 await click("驗收帳號");await click("後台帳號／權限");
 const role=document.body.querySelector('[aria-label="後台角色"]') as HTMLSelectElement;
 const change=async(value:string)=>{await act(async()=>{role.value=value;role.dispatchEvent(new Event("change",{bubbles:true}));});};
 for(const lower of ["STAFF","MANAGER"]){
   await change(lower);expect(document.body.textContent).toContain("進階權限・已開啟 1／3 項");
   await change("OWNER");expect(document.body.textContent).toContain("進階權限・已開啟 3／3 項");
   const boxes=Array.from(document.body.querySelectorAll('[data-staff-tab="permissions"] input[type="checkbox"]')) as HTMLInputElement[];
   expect(boxes.length).toBeGreaterThan(0);expect(boxes.every(box=>box.checked&&box.matches(":disabled"))).toBe(true);
 }
 await change("STAFF");expect(document.body.textContent).toContain("進階權限・已開啟 1／3 項");
});
it("owner edits the instructor income grant in the work tab and reopening retains saved state",async()=>{
 m.income.mockResolvedValue({success:true,data:{enabled:true,updatedAt:"2026-10-11T14:00:00.000Z"}});
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",accountKind:"coach",staff:[staff],maxStaff:10,templates:[],customers:[],canManage:true,canManageOwnIncome:true,personalIncomeEnabled:true,permissionGroups:[]})));
 await click("編輯");await click("LINE 與權限");
 const switchButton=document.body.querySelector<HTMLButtonElement>('[role="switch"][aria-label="查看自己的薪酬"]')!;
 expect(switchButton.getAttribute("aria-checked")).toBe("false");
 await act(async()=>switchButton.click());expect(switchButton.getAttribute("aria-checked")).toBe("true");
 await click("取消");await click("編輯");await click("LINE 與權限");
 expect(document.body.querySelector('[role="switch"][aria-label="查看自己的薪酬"]')?.getAttribute("aria-checked")).toBe("true");
 expect(m.save).not.toHaveBeenCalled();expect(m.refresh).not.toHaveBeenCalled();
});
async function click(text:string){
 let b=[...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),...document.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent===text&&!b.closest("[hidden]"));
 if(!b){const menu=document.body.querySelector<HTMLButtonElement>('button[aria-label$="操作"]');if(menu)await act(async()=>menu.click());b=[...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),...document.querySelectorAll<HTMLButtonElement>("button")].find(b=>b.textContent===text&&!b.closest("[hidden]"));}
 expect(b).toBeTruthy();await act(async()=>b!.click());
}
it("opens teaching directly with inline fee and one save, disabled before changes",async()=>{await render();await click("授課設定");expect(m.read).toHaveBeenCalledTimes(1);expect((document.body.querySelector('[aria-label="瑜珈每堂授課費"]') as HTMLInputElement).value).toBe("500");expect(document.body.querySelectorAll('button[type="submit"]')).toHaveLength(1);expect((document.body.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);expect(document.body.querySelector('[aria-label="瑜珈每堂授課費"]')?.closest("details")).toBeNull();});
it("opens and saves basic data without loading or resending teaching fees",async()=>{m.save.mockResolvedValue({success:true});await render();await click("編輯");expect(m.read).not.toHaveBeenCalled();const phone=document.body.querySelector('input[name="phone"]') as HTMLInputElement;await inputValue(phone,"0911222333");await click("儲存");expect(m.save).toHaveBeenCalledWith(expect.objectContaining({phone:"0911222333",teachingFees:undefined,musicSettings:undefined,defaultClassFee:undefined}));});
it("submits qualifications and optional fees once without silently treating blank as zero",async()=>{await render();await click("授課設定");const label=Array.from(document.body.querySelectorAll("label")).find(l=>l.textContent==="肌力")!;await act(async()=>(label.querySelector("input") as HTMLInputElement).click());await click("儲存");expect(m.save).toHaveBeenCalledTimes(1);expect(m.save).toHaveBeenCalledWith(expect.objectContaining({qualificationIds:["y","s"],teachingFees:[{templateId:"y",value:{mode:"CLASS",value:500},revision:2},{templateId:"s",value:null,revision:0}]}));expect(document.body.textContent).toContain("儲存失敗");expect((document.body.querySelector('[aria-label="瑜珈每堂授課費"]') as HTMLInputElement).value).toBe("500");});
it("keeps an unset coach default distinct from an explicit zero",async()=>{await render();await click("授課設定");const input=document.body.querySelector('input[name="defaultClassFee"]') as HTMLInputElement;expect(input.value).toBe("");await inputValue(input,"0");await click("儲存");expect(m.save).toHaveBeenCalledWith(expect.objectContaining({defaultClassFee:0}));});
it("does not allow saving when fee loading fails",async()=>{m.read.mockResolvedValue({success:false,error:"無法讀取"});await render();await click("授課設定");expect((document.body.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);expect(document.body.textContent).toContain("無法讀取");expect(m.save).not.toHaveBeenCalled();});
it("read-only accounts cannot load or edit compensation",async()=>{await render(false);await click("查看");expect(m.read).not.toHaveBeenCalled();expect(document.body.querySelector('button[type="submit"]')).toBeNull();});

async function inputValue(input:HTMLInputElement,value:string){await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,value);input.dispatchEvent(new Event("input",{bubbles:true}));});}
it("preserves fee edits across 100 courses and includes selections from other pages in one save",async()=>{
 const templates=[{id:"y",name:"瑜珈"},...Array.from({length:99},(_,i)=>({id:`course-${i}`,name:`課程${i}`}))];
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",staff:[staff],maxStaff:10,templates,customers:[],canManage:true,permissionGroups:[]})));
 await click("授課設定");
 await inputValue(document.body.querySelector('[aria-label="瑜珈每堂授課費"]') as HTMLInputElement,"650");
 await click("下一頁");
 expect(document.body.querySelector('[aria-label="瑜珈每堂授課費"]')).toBeNull();
 const label=Array.from(document.body.querySelectorAll("label")).find(l=>l.textContent==="課程9")!;
 await act(async()=>(label.querySelector("input") as HTMLInputElement).click());
 await inputValue(document.body.querySelector('[aria-label="課程9每堂授課費"]') as HTMLInputElement,"800");
 await click("上一頁");expect((document.body.querySelector('[aria-label="瑜珈每堂授課費"]') as HTMLInputElement).value).toBe("650");
 await click("儲存");expect(m.save).toHaveBeenCalledWith(expect.objectContaining({qualificationIds:["y","course-9"],teachingFees:[{templateId:"y",value:{mode:"CLASS",value:650},revision:2},{templateId:"course-9",value:{mode:"CLASS",value:800},revision:0}]}));
});
it("blocks a negative fee on another page and reveals the course",async()=>{
 const templates=[{id:"y",name:"瑜珈"},...Array.from({length:30},(_,i)=>({id:`course-${i}`,name:`課程${i}`}))];
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",staff:[staff],maxStaff:10,templates,customers:[],canManage:true,permissionGroups:[]})));
 await click("授課設定");await inputValue(document.body.querySelector('[aria-label="瑜珈每堂授課費"]') as HTMLInputElement,"-1");await click("下一頁");await click("儲存");
 expect(m.save).not.toHaveBeenCalled();expect(document.body.textContent).toContain("請填寫「瑜珈」");expect(document.body.querySelector('[aria-label="瑜珈每堂授課費"]')).not.toBeNull();
});

it("filters legacy permissions so renaming a manager can be saved from the compact editor",async()=>{
 const manager={...staff,id:"manager",name:"蔡店長",kind:"manager" as const,coachEnabled:false,email:"manager@example.test",permissions:["customer.read","talent.read"]};
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",staff:[manager],maxStaff:10,templates:[],customers:[],canManage:true,permissionGroups:[{label:"顧客管理",codes:[{code:"customer.read",label:"查看顧客"},{code:"customer.update",label:"編輯顧客"}]}]})));
 await click("編輯");
 const name=document.body.querySelector('input[name="name"]') as HTMLInputElement;
 await inputValue(name,"蔡店長（新）");
 expect(document.body.textContent).toContain("後台帳號／權限");
 await click("後台帳號／權限");
 expect(document.body.textContent).toContain("已開啟 1／2 項");
 expect(document.body.querySelector('[aria-label="搜尋權限"]')).not.toBeNull();
 await click("儲存");
 expect(m.save).toHaveBeenCalledWith(expect.objectContaining({name:"蔡店長（新）",permissions:["customer.read"]}));
});

it("music qualification editors with read-only pay access can change qualifications without changing fees",async()=>{
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",staff:[staff],maxStaff:10,templates:[{id:"y",name:"吉他"},{id:"s",name:"鋼琴"}],customers:[],canManage:true,music:true,feeEnabled:true,canEditFees:false,permissionGroups:[]})));
 await click("編輯");
 const phone=document.body.querySelector('input[name="phone"]') as HTMLInputElement;
 await inputValue(phone,"0912345678");
 await click("授課與拆帳");
 await click("工作權限與 LINE");
 await click("基本資料");
 expect(phone.value).toBe("0912345678");
 await click("授課與拆帳");
 await act(async()=>{await new Promise(resolve=>setTimeout(resolve,0));});
 expect(document.body.textContent).toContain("各收費方案計酬");
 const qualification=Array.from(document.body.querySelectorAll("label")).find(l=>l.textContent==="鋼琴")!.querySelector("input")!;
 expect(qualification.disabled).toBe(false);
 await act(async()=>qualification.click());
 await click("儲存");
 expect(m.save).toHaveBeenCalledWith(expect.objectContaining({qualificationIds:["y","s"],teachingFees:undefined,musicSettings:undefined}));
});

it("finds a coach by their contact email and keeps the direct-call link", async () => {
 const coach={...staff,contactEmail:"coach@example.test"};
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",staff:[coach],maxStaff:10,templates:[],customers:[],canManage:true,permissionGroups:[]})));
 await inputValue(document.body.querySelector('[aria-label="搜尋人員"]') as HTMLInputElement," COACH@EXAMPLE.TEST ");
 expect(document.body.querySelector('a[href="tel:0900000000"]')?.textContent).toBe("0900000000");
 expect(document.body.textContent).toContain("coach@example.test");
 await inputValue(document.body.querySelector('[aria-label="搜尋人員"]') as HTMLInputElement,"no-match@example.test");
 expect(document.body.querySelector('a[href="tel:0900000000"]')).toBeNull();
});

it("fitness coach keeps unsaved fees while switching the separate work tabs",async()=>{
 await render();await click("授課設定");
 await inputValue(document.body.querySelector('[aria-label="瑜珈每堂授課費"]') as HTMLInputElement,"680");
 await click("LINE 與權限");await click("課表與時間");await click("授課設定");
 expect((document.body.querySelector('[aria-label="瑜珈每堂授課費"]') as HTMLInputElement).value).toBe("680");
 await click("儲存");expect(m.save).toHaveBeenCalledWith(expect.objectContaining({teachingFees:[{templateId:"y",value:{mode:"CLASS",value:680},revision:2}]}));
});

it("view-only permission preset removes write access and respects allowed permissions",async()=>{
 const manager={...staff,id:"manager",name:"蔡店長",kind:"manager" as const,coachEnabled:false,email:"manager@example.test",permissions:["customer.read","customer.update","staff.manage"]};
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",staff:[manager],maxStaff:10,templates:[],customers:[],canManage:true,permissionGroups:[{label:"顧客管理",codes:[{code:"customer.read",label:"查看顧客"},{code:"customer.update",label:"編輯顧客"}]},{label:"人員管理",codes:[{code:"staff.view",label:"查看人員"},{code:"staff.manage",label:"管理人員"}]}]})));
 await click("編輯");await click("後台帳號／權限");await click("套用僅查看");await click("儲存");
 expect(m.save).toHaveBeenCalledWith(expect.objectContaining({permissions:["customer.read","staff.view"]}));
});

it("saves the single coach contact email field without a duplicate stale value",async()=>{
 await render();await click("編輯");
 expect(document.body.querySelectorAll('input[name="contactEmail"]')).toHaveLength(1);
 await inputValue(document.body.querySelector('input[name="contactEmail"]') as HTMLInputElement,"new@example.test");
 await click("儲存");
 expect(m.save).toHaveBeenCalledWith(expect.objectContaining({contactEmail:"new@example.test"}));
});

it("shares one footer save across schedule and basic tabs without losing edits",async()=>{
 await render();await click("編輯");await inputValue(document.body.querySelector('input[name="phone"]') as HTMLInputElement,"0911222444");
 await click("課表與時間");expect(document.body.querySelectorAll('footer button[type="submit"]')).toHaveLength(1);
 expect(Array.from(document.body.querySelectorAll('button')).filter(b=>b.textContent==="儲存時間")).toHaveLength(0);
 await click("基本資料");await click("儲存");expect(m.save).toHaveBeenCalledWith(expect.objectContaining({phone:"0911222444"}));
});

it("shows assigned course dates, times and actual booking counts in a compact table",async()=>{
 const coach={...staff,assignments:[{id:"session",name:"肌力",startsAt:"2026-10-03T04:00:00.000Z",endsAt:"2026-10-03T04:30:00.000Z",capacity:10,bookedCount:3}]};
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",staff:[coach],maxStaff:10,templates:[],customers:[],canManage:true,permissionGroups:[]})));
 await click("編輯");await click("課表與時間");
 const table=document.body.querySelector('table[aria-label="已排課程"]');
 expect(table?.textContent).toContain("3／10");expect(table?.textContent).toContain("12:00–12:30");
 expect(table?.querySelector('a')?.getAttribute('href')).toContain("session=session");
});

it("adopts the confirmed server row immediately, without refresh, and keeps it through stale props",async()=>{
 const saved={...staff,id:"t",name:"伺服器確認教師",role:"CUSTOMER",canEdit:true,linkedStaffId:"",linkedStaffName:"",financeTeacherIds:null,contactEmail:"",notificationsEnabled:false,defaultClassFee:"",updatedAt:"2026-10-10T00:00:00.000Z"};
 vi.stubGlobal("fetch",vi.fn(async()=>({json:async()=>({success:true,storeId:"s",data:{rows:[saved]}})})));
 await render();await click("編輯");await inputValue(document.body.querySelector('input[name="name"]') as HTMLInputElement,"輸入名稱");await click("儲存");
 expect(host.textContent).toContain("伺服器確認教師");expect(host.textContent).not.toContain("輸入名稱");expect(m.refresh).not.toHaveBeenCalled();
 await render();expect(host.textContent).toContain("伺服器確認教師");
});

it("music hides LINE permissions until a customer is selected without changing saved member access",async()=>{
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",staff:[staff],maxStaff:10,templates:[],customers:[],canManage:true,music:true,permissionGroups:[]})));
 await click("編輯");await click("工作權限與 LINE");
 expect((document.body.querySelector('select[name="memberEnabled"]') as HTMLSelectElement).closest('label')!.hidden).toBe(true);
 expect((document.body.querySelector('select[name="memberEnabled"]') as HTMLSelectElement).value).toBe("yes");
});

it("adding a coach stays in the same editor and offers saved-person tabs",async()=>{
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",accountKind:"coach",staff:[],maxStaff:10,templates:[],customers:[],canManage:true,permissionGroups:[]})));m.save.mockResolvedValue({success:true});
 await click("新增教練");
 await inputValue(document.body.querySelector('input[name="name"]') as HTMLInputElement,"新教練");
 await click("新增教練");
 expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
 expect(document.body.textContent).toContain("課表與時間");
 expect((document.body.querySelector('input[name="name"]') as HTMLInputElement).value).toBe("新教練");
 expect(m.refresh).not.toHaveBeenCalled();
});
it("keeps permission save feedback in the fixed footer instead of changing the cards",async()=>{
 let finish!:(value:unknown)=>void;m.income.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",accountKind:"coach",staff:[staff],maxStaff:10,templates:[],customers:[],canManage:true,canManageOwnIncome:true,personalIncomeEnabled:false,permissionGroups:[]})));
 await click("編輯");await click("LINE 與權限");
 const control=document.body.querySelector<HTMLInputElement>('[role="switch"][aria-label="代學員請假"]')!;
 const cards=Array.from(document.body.querySelectorAll('section[aria-label="我的工作權限"]'));
 const footer=()=>document.body.querySelector('[data-course-permission-feedback]')!;
 await act(async()=>control.click());
 expect(footer().textContent).toContain("代學員請假・儲存中…");
 expect(cards.every(card=>!card.textContent?.includes("儲存中")&&!card.textContent?.includes("待綁定"))).toBe(true);
 await act(async()=>finish({success:true,data:{enabled:true,updatedAt:"2026-10-12T03:00:00.000Z"}}));
 expect(footer().textContent).toContain("代學員請假・已儲存 ✓");
 expect(cards.every(card=>!card.textContent?.includes("已儲存"))).toBe(true);
 expect(document.body.textContent).toContain("門市尚未開放本人薪酬查詢");
 expect(m.refresh).not.toHaveBeenCalled();
});
it("collapsing a bound LINE picker keeps its submitted identity and switching tabs retains it",async()=>{
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:"s",accountKind:"coach",staff:[{...staff,customerId:"member-a",coachLoginReady:true}],maxStaff:10,templates:[],customers:[{id:"member-a",name:"驗收會員"}],canManage:true,feeEnabled:false,permissionGroups:[]})));
 await click("老師");await click("LINE 與權限");
 expect(document.querySelector('#course-staff-title')?.textContent).toContain("老師");
 expect(new FormData(document.querySelector('#course-staff-form') as HTMLFormElement).get("customerId")).toBe("member-a");
 const control=Array.from(document.querySelectorAll('button')).find(b=>b.textContent==="更換綁定")!;
 expect(control.getAttribute("aria-expanded")).toBe("false");
 await click("更換綁定");expect(control.getAttribute("aria-expanded")).toBe("true");
 await click("基本資料");await click("LINE 與權限");
 expect(new FormData(document.querySelector('#course-staff-form') as HTMLFormElement).get("customerId")).toBe("member-a");
});
it("sports availability opens independently and keeps its unsaved draft across assignment tabs",async()=>{
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{sportsNative:true,previewStoreId:"s",staff:[staff],maxStaff:10,templates:[],customers:[],canManage:true,permissionGroups:[]})));
 await click("編輯");await click("授課時間與課表");expect(document.querySelector('[data-staff-tab="schedule"]')).toBeNull();
 const box=document.querySelector<HTMLInputElement>('[data-staff-tab="availability"] input[type="checkbox"]')!;expect(box.checked).toBe(true);await act(async()=>box.click());expect(box.checked).toBe(false);
 await click("工作權限與 LINE");expect(document.querySelector('[data-staff-tab="availability"]')?.hasAttribute('hidden')).toBe(true);await click("授課時間與課表");expect(document.querySelector('[data-staff-tab="availability"] input[type="checkbox"]')).toBe(box);expect(box.checked).toBe(false);expect(m.save).not.toHaveBeenCalled();
});

it("sports coach onboarding closes a confirmed new coach and updates only its store guide",async()=>{
 m.setupQuery="setupStep=coach&setupFlow=sports";
 const {SETTINGS_SAVED}=await import("@/lib/music-subject-save");
 const progress=vi.fn();window.addEventListener(SETTINGS_SAVED,progress);
 try{
  await act(async()=>root.render(createElement(CourseStaffWorkspace,{sportsNative:true,previewStoreId:"s",accountKind:"coach",initialCreate:true,staff:[],maxStaff:10,templates:[],customers:[],canManage:true,permissionGroups:[]})));
  m.save.mockResolvedValue({success:true});
  await inputValue(document.body.querySelector('input[name="name"]') as HTMLInputElement,"引導教練");await click("新增教練");
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  expect(progress).toHaveBeenCalledTimes(1);expect(progress.mock.calls[0][0].detail).toEqual({storeId:"s"});
  expect(m.refresh).not.toHaveBeenCalled();
 }finally{window.removeEventListener(SETTINGS_SAVED,progress);}
});

it("運動教練依收費方案調整比例或固定費用，清除後沿用項目預設",async()=>{
 m.read.mockResolvedValue({success:true,version:staff.updatedAt,qualificationIds:["y"],fees:[],musicSettings:{defaultRatio:null,subjectRules:{"plan:A1":{mode:"CLASS",value:600}},revision:4}});
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{sportsNative:true,previewStoreId:"s",staff:[staff],maxStaff:10,templates:[{id:"y",name:"瑜珈",musicSubjectId:"A",subjectName:"瑜珈"}],teachingPlans:[{id:"A1",name:"瑜珈十堂",subjectIds:["A"],active:true,defaults:{A:{mode:"SHARE",value:60}}}],customers:[],canManage:true,feeEnabled:true,permissionGroups:[]})));
 await click("授課設定");await click("方案計酬");await click("修改");
 const select=()=>document.body.querySelector('[aria-label="瑜珈十堂計酬方式"]') as HTMLSelectElement;
 expect(select().value).toBe("CLASS");
 await act(async()=>{select().value="SHARE";select().dispatchEvent(new Event("change",{bubbles:true}));});
 await inputValue(document.body.querySelector('[aria-label="瑜珈十堂計酬數值"]') as HTMLInputElement,"70");
 await click("儲存");expect(m.save).toHaveBeenLastCalledWith(expect.objectContaining({teachingFees:undefined,musicSettings:{defaultRatio:null,subjectRules:{"plan:A1":{mode:"SHARE",value:70}},revision:4}}));
 await act(async()=>{select().value="INHERIT";select().dispatchEvent(new Event("change",{bubbles:true}));});
 expect(document.body.textContent).toContain("比例拆帳 60%");
 await click("儲存");expect(m.save).toHaveBeenLastCalledWith(expect.objectContaining({musicSettings:{defaultRatio:null,subjectRules:{},revision:4}}));
});
it('Beauty account roles immediately apply allowed preset permissions and close without discard confirmation',async()=>{
 const {z}=await import('zod');
 const manager={...staff,id:'manager',name:'美業帳號',kind:'manager' as const,role:'STAFF',coachEnabled:false,email:'qa@example.invalid',permissions:['customer.read']};
 const codes=[{code:'customer.read',label:'查看顧客'},{code:'customer.update',label:'編輯顧客'},{code:'report.read',label:'查看分析'}];
 const source={autoRolePermissions:true,confirmDiscard:false,editablePermissions:['customer.read','customer.update'],save:m.save,savedSchema:z.any(),readTeaching:m.read,status:{impact:vi.fn(),apply:vi.fn()},order:vi.fn(),personLabel:'人員',assignmentHref:()=>'',basicFields:()=>null,extraValues:()=>({}),customerChoices:[],workPermissions:[],savePermission:vi.fn()};
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{source,previewStoreId:'s',accountKind:'manager',staff:[manager],maxStaff:10,templates:[],customers:[],canManage:true,canAssignRoles:true,rolePresets:{STAFF:['customer.read'],MANAGER:['customer.read','customer.update','report.read']},permissionGroups:[{label:'功能',codes}]})));
 await click('美業帳號');await click('後台帳號／權限');
 const role=document.body.querySelector<HTMLSelectElement>('[aria-label="後台角色"]')!;
 await act(async()=>{role.value='MANAGER';role.dispatchEvent(new Event('change',{bubbles:true}));});
 expect(document.body.textContent).toContain('進階權限・已開啟 2／3 項');expect(document.body.textContent).toContain('新增 1 項');
 expect(document.body.textContent).not.toContain('套用角色預設權限');
 const read=document.body.querySelector<HTMLInputElement>('input[name=permission][value="customer.read"]')!,update=document.body.querySelector<HTMLInputElement>('input[name=permission][value="customer.update"]')!,report=document.body.querySelector<HTMLInputElement>('input[name=permission][value="report.read"]')!;
 expect(read.checked&&update.checked).toBe(true);expect(report.checked).toBe(false);
 await act(async()=>{role.value='STAFF';role.dispatchEvent(new Event('change',{bubbles:true}));});expect(update.checked).toBe(false);
 await click('取消');expect(document.getElementById('course-staff-form')).toBeNull();expect(confirm).not.toHaveBeenCalled();expect(m.save).not.toHaveBeenCalled();confirm.mockRestore();
});
it("closes a changed music teacher without a leave-confirmation popup or save",async()=>{
 const confirm=vi.spyOn(window,"confirm").mockReturnValue(false);
 try {
  await act(async()=>root.render(createElement(CourseStaffWorkspace,{staff:[staff],maxStaff:10,templates:[],customers:[],canManage:true,music:true,permissionGroups:[]})));
  await click("老師");
  await click("編輯資料");
  await inputValue(document.body.querySelector('input[name="phone"]') as HTMLInputElement,"0911222333");
  await click("取消");
  expect(confirm).not.toHaveBeenCalled();
  expect(document.body.querySelector('[aria-labelledby="course-staff-title"]')).toBeNull();
  expect(m.save).not.toHaveBeenCalled();
 } finally { confirm.mockRestore(); }
});

it('prefills a customer in the original staff form and confirms unsaved return without submitting',async()=>{
 const onPanelClose=vi.fn(),initialCustomer={id:'customer',name:'顧客轉技師',phone:'0912345678',email:'customer@example.invalid',birthday:'1990-01-02',emergencyContactName:'家人',emergencyContactPhone:'0999999999',linkMember:true};
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{initialCreate:true,initialCustomer,onPanelClose,previewStoreId:'s',staff:[],maxStaff:null,templates:[],customers:[{id:'customer',name:initialCustomer.name}],canManage:true,permissionGroups:[]})));
 const form=document.getElementById('course-staff-form')!;
 expect((form.querySelector('[name="name"]') as HTMLInputElement).value).toBe(initialCustomer.name);
 expect((form.querySelector('[name="phone"]') as HTMLInputElement).value).toBe(initialCustomer.phone);
 expect((form.querySelector('[name="customerId"]') as HTMLInputElement).value).toBe('customer');
 const name=form.querySelector('[name="name"]') as HTMLInputElement;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(name,'未儲存姓名');name.dispatchEvent(new Event('input',{bubbles:true}));});
 const confirm=vi.spyOn(window,'confirm').mockReturnValue(false);
 await click('取消');expect(confirm).toHaveBeenCalled();expect(onPanelClose).not.toHaveBeenCalled();expect(document.getElementById('course-staff-form')).not.toBeNull();
 confirm.mockReturnValue(true);await click('取消');expect(onPanelClose).toHaveBeenCalledTimes(1);expect(m.save).not.toHaveBeenCalled();confirm.mockRestore();
});

it('opens music teaching reads from the basic tab and keeps time settings out of the work tab',async()=>{
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{previewStoreId:'s',accountKind:'coach',staff:[staff],maxStaff:10,templates:[],customers:[],canManage:true,music:true,feeEnabled:true,permissionGroups:[]})));
 await click('老師');expect(m.read).toHaveBeenCalledOnce();
 const tabs=Array.from(document.body.querySelectorAll('nav[aria-label="人員編輯分類"] button')).map(tab=>tab.textContent);
 expect(tabs).toEqual(['基本資料','授課與拆帳','授課時間與課表','工作權限與 LINE']);
 await click('工作權限與 LINE');expect(document.body.querySelector('[data-staff-tab="work"] [aria-label="可授課時間"]')).toBeNull();
 expect(document.body.textContent).not.toContain('工作與授課安排');
});

it('keeps the Beauty adapter assignment and availability tabs on its original ports',async()=>{
 const {z}=await import('zod');
 const source={confirmDiscard:false,save:m.save,savedSchema:z.any(),readTeaching:m.read,status:{impact:vi.fn(),apply:vi.fn()},order:vi.fn(),personLabel:'技師',assignmentHref:()=>'',basicFields:()=>null,extraValues:()=>({}),customerChoices:[],workPermissions:[],savePermission:vi.fn()};
 await act(async()=>root.render(createElement(CourseStaffWorkspace,{source,sportsNative:true,previewStoreId:'s',accountKind:'coach',staff:[staff],maxStaff:10,templates:[],customers:[],canManage:true,permissionGroups:[]})));
 await click('老師');
 expect(Array.from(document.body.querySelectorAll('nav[aria-label="人員編輯分類"] button')).map(tab=>tab.textContent)).toEqual(['基本資料','服務設定','LINE 與權限','服務明細','服務時間']);
 await click('服務時間');expect(document.body.querySelector('[data-staff-tab="availability"] input[type="checkbox"]')).not.toBeNull();
});

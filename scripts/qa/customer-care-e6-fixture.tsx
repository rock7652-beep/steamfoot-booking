// Synthetic preview of E6 回店關懷: 提醒管理 setting rows, 顧客經營 confirm-send rows, member consent card.
// Synthetic data only; no authentication, production data, business writes or LINE.
import {createRoot} from 'react-dom/client';
import {PanelReadProvider} from '@/components/operations/panel-read-cache';
import {ReminderSettingsScope, ReminderSettingsList} from '@/components/admin/reminder-settings-list';
import {CareWorkspace, type CareSectionData} from '@/app/(dashboard)/dashboard/growth/_components/care-workspace';
import type {CareItem} from '@/app/(dashboard)/dashboard/growth/_components/care-section';
import {ReturnCareCard} from '@/app/(dashboard)/dashboard/reminders/return-care-card';
import {CareConsentCard} from '@/app/(customer)/profile/care-consent-card';
import '@/app/globals.css';
const preview=(name:string)=>`${name} 您好，這裡是合成門市。好一陣子沒見到您了，最近還好嗎？想再來放鬆時，直接回覆這則訊息，我們幫您安排時間。`;
const base=(id:string,name:string,extra:Partial<CareItem>={}):CareItem=>({customerId:id,name,phoneLabel:'0900-000-00'+id.length,staffName:'合成店長',lastFollowUpText:null,script:'好久不見～最近還好嗎？',module:'steamfoot',canFollowUp:true,canBook:false,careYear:2026,state:'pending',label:'待關懷',activity:null,nextBooking:null,meta:'平常約 7 天來一次｜最後到店 2026/11/20',reason:'已 20 天未到店,套票已用完未續',careReason:'inactive',...extra});
const offer=(id:string,name:string,blocked:string|null=null)=>({storeId:'qa-store',kind:'inactive' as const,episodeKey:`inactive:2026-11-${id}`,preview:preview(name),blocked});
const sections:CareSectionData[]=[{reason:'inactive',title:'好久不見',description:'',emptyText:'',items:[
  base('a','合成顧客甲',{autoCare:offer('20','合成顧客甲')}),
  base('b','合成顧客乙・名字很長的測試顧客用來檢查換行與版面不溢出',{autoCare:offer('15','合成顧客乙')}),
  base('c','合成顧客丙',{autoCare:offer('05','合成顧客丙','顧客尚未同意接收關懷訊息')}),
  base('d','合成顧客丁'),
]}];
const params=new URLSearchParams(location.search);
createRoot(document.getElementById('root')!).render(<PanelReadProvider><main className="min-w-0 space-y-6 p-4">
  <p className="text-sm">隔離預覽 · E6 回店關懷 · 合成資料</p>
  {params.get('view')!=='member'&&<>
    <section aria-label="提醒管理 回店關懷"><ReminderSettingsScope><ReminderSettingsList><ReturnCareCard storeId="qa-store" storeName="合成門市" kinds={[{kind:'cancelled',mode:'OFF',body:null,sent:0,stopped:0},{kind:'inactive',mode:'CONFIRM',body:null,sent:12,stopped:1}]} logs={[{id:'l1',kind:'inactive',status:'SENT',reason:null,createdAt:'2026-12-09T04:00:00Z',customerName:'合成顧客戊'},{id:'l2',kind:'cancelled',status:'SKIPPED',reason:'顧客已有預約',createdAt:'2026-12-08T04:00:00Z',customerName:'合成顧客己'}]}/></ReminderSettingsList></ReminderSettingsScope></section>
    <CareWorkspace sections={sections} history={[]} today="2026-12-10"/>
  </>}
  {params.get('view')==='member'&&<div className="mx-auto max-w-2xl"><CareConsentCard storeName="合成門市" initialConsent={false}/></div>}
</main></PanelReadProvider>);

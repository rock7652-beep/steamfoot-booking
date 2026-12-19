// Synthetic preview of E6-AI 自動關懷: 提醒管理 single switch, 顧客經營 read-only status lines, member care switch.
// Synthetic data only; no authentication, production data, business writes or LINE.
import {createRoot} from 'react-dom/client';
import {PanelReadProvider} from '@/components/operations/panel-read-cache';
import {ReminderSettingsScope, ReminderSettingsList} from '@/components/admin/reminder-settings-list';
import {CareWorkspace, type CareSectionData} from '@/app/(dashboard)/dashboard/growth/_components/care-workspace';
import type {CareItem} from '@/app/(dashboard)/dashboard/growth/_components/care-section';
import {ReturnCareCard} from '@/app/(dashboard)/dashboard/reminders/return-care-card';
import {ProfileReadyView} from '@/app/(liff)/liff/profile/profile-view';
import '@/app/globals.css';
const base=(id:string,name:string,extra:Partial<CareItem>={}):CareItem=>({customerId:id,name,phoneLabel:'0900-000-00'+id.length,staffName:'合成店長',lastFollowUpText:null,script:'好久不見～最近還好嗎？',module:'steamfoot',canFollowUp:true,canBook:false,careYear:2026,state:'pending',label:'待關懷',activity:null,nextBooking:null,meta:'平常約 7 天來一次｜最後到店 2026/11/20',reason:'已 20 天未到店,套票已用完未續',careReason:'inactive',...extra});
const sections:CareSectionData[]=[{reason:'inactive',title:'好久不見',description:'',emptyText:'',items:[
  base('a','合成顧客甲',{autoCare:{status:'needs_you',sentDate:'2026/12/08'}}),
  base('b','合成顧客乙・名字很長的測試顧客用來檢查換行與版面不溢出',{autoCare:{status:'replied',sentDate:'2026/12/09'}}),
  base('c','合成顧客丙',{autoCare:{status:'sent',sentDate:'2026/12/03'}}),
  base('d','合成顧客丁'),
]}];
// 已購新方案、不再符合提醒，但 AI 仍在追蹤的顧客。
const tracked:CareItem[]=[base('e','合成顧客庚',{reason:'回店關懷・提醒條件已解除',meta:null,state:'pending',label:'',autoCare:{status:'needs_you',sentDate:'2026/12/07'}})];
const params=new URLSearchParams(location.search);
const on=params.get('on')==='1';
const panel={available:params.get('locked')!=='1',hidden:false,on:on&&params.get('locked')!=='1',aiWriter:true,observing:true,dailyCap:5,sentToday:2,counts:{sent:6,ai:5,template:1,unknownWriter:0,replied:2,booked:1,visited:1,repurchased:0,stopped:0,skipped:1,failed:0,needsYou:1},stopped:1,logs:[
  {id:'l1',kind:'inactive' as const,status:'SENT',reason:null,body:'合成顧客戊您好～這裡是合成門市，好一陣子沒見到您，天氣轉涼了，最近還好嗎？想來放鬆時直接回覆這則訊息，我們幫您安排時間 😊',createdAt:'2026-12-09T04:00:00Z',customerName:'合成顧客戊'},
  {id:'l2',kind:'inactive' as const,status:'SKIPPED',reason:'發送前顧客狀態已變更',body:null,createdAt:'2026-12-08T04:00:00Z',customerName:'合成顧客己'}]};
createRoot(document.getElementById('root')!).render(<PanelReadProvider><main className="min-w-0 space-y-6 p-4">
  <p className="text-sm">隔離預覽 · E6-AI 自動關懷 · 合成資料</p>
  {params.get('view')!=='member'&&<>
    <section aria-label="提醒管理 AI 自動關懷"><ReminderSettingsScope><ReminderSettingsList><ReturnCareCard storeId="qa-store" storeName="合成門市" panel={panel}/></ReminderSettingsList></ReminderSettingsScope></section>
    <CareWorkspace sections={sections} history={[]} tracked={tracked} today="2026-12-10"/>
  </>}
  {params.get('view')==='member'&&<div className="mx-auto flex max-w-md flex-col gap-3">{/* LINE「我的」：與正式頁同一個元件 */}<ProfileReadyView profile={{id:'qa',name:'合成會員',phone:'0900000000',email:null,lineStatus:'linked',lineName:'合成',lineUserIdMasked:'U******0000',storeName:'合成門市',storeSlug:'qa',...(params.get('consent')==='hidden'?{careConsent:{show:false,on:false}}:{careConsent:{show:true,on:params.get('consent')!=='off'}})}}/></div>}
</main></PanelReadProvider>);

// Synthetic preview of #1729 AI 自主關懷（蒸足）：顧客經營頁首摘要與三個工作區、首頁摘要卡。
// Synthetic data only; no authentication, production data, business writes or LINE.
import {createRoot} from 'react-dom/client';
import {PanelReadProvider} from '@/components/operations/panel-read-cache';
import {CareWorkspace, type CareSectionData} from '@/app/(dashboard)/dashboard/growth/_components/care-workspace';
import type {CareItem} from '@/app/(dashboard)/dashboard/growth/_components/care-section';
import {CustomerCareSummaryCard} from '@/app/(dashboard)/dashboard/customer-care-summary-card';
import '@/app/globals.css';
const base=(id:string,name:string,extra:Partial<CareItem>={}):CareItem=>({customerId:id,name,phoneLabel:'0900-000-0'+id.padStart(2,'0'),staffName:'合成店長',lastFollowUpText:null,script:'好久不見～最近還好嗎？',module:'steamfoot',canFollowUp:true,canBook:false,careYear:2026,state:'pending',label:'待關懷',activity:null,nextBooking:null,meta:'最後到店 2026/11/05',reason:'已 40 天未到店，仍有 5 堂',careReason:'inactive',...extra});
const sections:CareSectionData[]=[
  {reason:'birthday',title:'本月生日',description:'',emptyText:'',items:[base('20','合成顧客生日',{careReason:'birthday',reason:'本月生日，適合送上祝福',meta:'生日 12/20',state:'handled',label:'已祝福',activity:{id:'f20',reason:'birthday',year:2026,result:'CONTACTED',note:null,date:'2026/12/01',by:'合成店長',nextDate:null}})]},
  {reason:'inactive',title:'好久不見',description:'',emptyText:'',items:[
    base('20','合成顧客生日'),
    base('1','合成顧客甲',{autoCare:{status:'needs_you',sentDate:'2026/12/12'}}),
    base('2','合成顧客乙・名字很長的測試顧客用來檢查換行與版面不溢出',{autoCare:{status:'replied',sentDate:'2026/12/13'}}),
    base('3','合成顧客丙',{autoCare:{status:'visited',sentDate:'2026/12/11'}}),
    base('4','合成顧客丁',{autoCare:{status:'queued',sentDate:''}}),
    base('5','合成顧客戊',{reason:'平常約 7 天來一次，已 21 天未到店',meta:'套票已用完｜最後到店 2026/11/24',autoCare:{status:'skipped',sentDate:'2026/12/13',note:'本店 LINE 綁定尚未確認或無法傳送'}}),
    base('6','合成顧客己',{autoCare:{status:'sent',sentDate:'2026/12/14'}}),
    base('7','合成顧客庚'),
  ]},
  {reason:'trial',title:'歷史體驗未購買方案',description:'',emptyText:'',items:[1,2,3,4,5,6].map(i=>base(`3${i}`,`合成體驗顧客${i}`,{careReason:'trial',reason:'體驗後尚未轉正式方案',meta:'體驗 2026/0'+i+'/10｜NT$ 600'}))},
];
const tracked:CareItem[]=[base('9','合成顧客辛',{reason:'回店關懷・提醒條件已解除',meta:null,label:'',autoCare:{status:'booked',sentDate:'2026/12/10'}})];
createRoot(document.getElementById('root')!).render(<PanelReadProvider><main className="min-w-0 space-y-6 p-4">
  <p className="text-sm">隔離預覽 · #1729 AI 自主關懷 · 合成資料</p>
  <section aria-label="首頁摘要" className="max-w-xl"><CustomerCareSummaryCard summary={{birthdayCustomers:1,monthlyUnconvertedCustomers:2,inactiveCustomers:7,lowSessionCustomers:3,expiringPlanCustomers:1,totalReminders:14}} aiCare={{needsYou:1,cared:6,visited:1,days:14}}/></section>
  <section aria-label="顧客經營" className="space-y-3"><CareWorkspace sections={sections} history={[]} tracked={tracked} today="2026-12-15" aiCare={{on:true,days:14,needsYou:1,cared:6,visited:1}}/></section>
</main></PanelReadProvider>);

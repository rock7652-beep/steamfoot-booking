// Synthetic preview of 好久不見 with E4 (套票用完／方案到期未續, personal visit cycle).
// Synthetic data only; no authentication, production data, business writes or LINE.
import {createRoot} from 'react-dom/client';
import {PanelReadProvider} from '@/components/operations/panel-read-cache';
import {CareWorkspace, type CareSectionData} from '@/app/(dashboard)/dashboard/growth/_components/care-workspace';
import type {CareItem} from '@/app/(dashboard)/dashboard/growth/_components/care-section';
import {inactiveCareText} from '@/app/(dashboard)/dashboard/growth/_components/inactive-care-text';
import '@/app/globals.css';
const base=(id:string,name:string):CareItem=>({customerId:id,name,phoneLabel:'0900-000-00'+id.length,staffName:'合成店長',lastFollowUpText:null,script:'好久不見～最近還好嗎？',module:'steamfoot',canFollowUp:true,canBook:false,careYear:2026,state:'pending',label:'待關懷',activity:null,nextBooking:null,meta:null,reason:'',careReason:'inactive'});
const row=(id:string,name:string,r:Parameters<typeof inactiveCareText>[0],last:string,extra:Partial<CareItem>={}):CareItem=>{const t=inactiveCareText(r,last);return {...base(id,name),reason:t.reason,meta:t.meta,...extra};};
const sections:CareSectionData[]=[
 {reason:'inactive',title:'好久不見',description:'有方案超過 30 天未到店；套票用完或到期的熟客，依平常到店週期提早提醒（14～30 天）。',emptyText:'',items:[
  row('a','合成顧客甲',{planState:'usedUp',daysSinceLastVisit:20,validPackageSessions:0,usualGapDays:7,cycleStable:true},'2026/11/20'),
  row('b','合成顧客乙・名字很長的測試顧客用來檢查換行與版面不溢出',{planState:'expired',daysSinceLastVisit:25,validPackageSessions:0,usualGapDays:10,cycleStable:true},'2026/11/15',{notices:{notices:[{label:'方案到期提醒',date:'2026/11/25 18:00',at:'2026-11-25T10:00:00Z'}],stopped:[]}}),
  row('c','合成顧客丙',{planState:'usedUp',daysSinceLastVisit:35,validPackageSessions:0,usualGapDays:9,cycleStable:false},'2026/11/05'),
  row('d','合成顧客丁',{planState:'active',daysSinceLastVisit:41,validPackageSessions:3,usualGapDays:null,cycleStable:false},'2026/10/30'),
  row('e','合成顧客戊',{planState:'usedUp',daysSinceLastVisit:22,validPackageSessions:0,usualGapDays:7,cycleStable:true},'2026/11/18',{state:'handled',label:'已預約',nextBooking:'2026/12/12 14:00'}),
 ]},
];
createRoot(document.getElementById('root')!).render(<PanelReadProvider><main className="min-w-0 p-4"><p className="text-sm">隔離預覽 · 蒸足顧客經營 · 合成資料</p><CareWorkspace sections={sections} history={[]} today="2026-12-10"/></main></PanelReadProvider>);

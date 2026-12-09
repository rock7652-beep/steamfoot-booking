// Synthetic preview of the 顧客經營 care list: 取消後未再預約 (E1) and shared care notices (E2).
// Synthetic data only; no authentication, production data, business writes or LINE.
import {createRoot} from 'react-dom/client';
import {PanelReadProvider} from '@/components/operations/panel-read-cache';
import {CareWorkspace, type CareSectionData} from '@/app/(dashboard)/dashboard/growth/_components/care-workspace';
import type {CareItem} from '@/app/(dashboard)/dashboard/growth/_components/care-section';
import '@/app/globals.css';
const longName='合成顧客・名字很長的測試顧客用來檢查換行與版面不溢出';
const base=(id:string,name:string):CareItem=>({customerId:id,name,phoneLabel:'0900-000-00'+id.length,staffName:'合成店長',lastFollowUpText:null,script:'您好～前陣子的預約取消了，想關心您最近還好嗎？',module:'steamfoot',canFollowUp:true,canBook:false,careYear:2026,state:'pending',label:'待關懷',activity:null,nextBooking:null,meta:null,reason:''});
const sections:CareSectionData[]=[
 {reason:'inactive',title:'好久不見',description:'超過 30 天未到店。',emptyText:'',items:[{...base('a',longName),careReason:'inactive',reason:'已 45 天未到店,仍有 2 堂',meta:'最後到店 2026/10/25',notices:{notices:[{label:'剩最後 1 堂通知',date:'2026/12/01 18:00',at:'2026-12-01T10:00:00Z',response:'顧客點選：之後再看看'},{label:'方案到期提醒',date:'2026/11/25 18:00',at:'2026-11-25T10:00:00Z'}],stopped:[]}}]},
 {reason:'cancelled',title:'取消後未再預約',description:'原預約日已過 7 天仍未再預約。',emptyText:'目前沒有取消後未再預約的顧客。',items:[
  {...base('b','合成顧客乙'),careReason:'cancelled',reason:'體驗預約取消後未再預約，尚未到店',meta:'原預約 2026/11/20 14:00｜顧客取消',notices:{notices:[{label:'體驗後關懷・體驗後關心',date:'2026/12/05 10:00',at:'2026-12-05T02:00:00Z'}],stopped:['體驗後關懷']}},
  {...base('c','合成顧客丙'),careReason:'cancelled',reason:'取消後未再預約，目前沒有可用方案',meta:'原預約 2026/11/18 10:00｜取消來源未記錄｜近 60 天取消 2 次',notices:null},
  {...base('a',longName),careReason:'cancelled',reason:'取消後未再預約，目前沒有可用方案',meta:'原預約 2026/11/22 16:00｜門市取消'},
 ]},
 {reason:'low',title:'額度快用完',description:'確認剩餘堂數。',emptyText:'',items:[{...base('a',longName),careReason:'low',reason:'剩 2 堂,可提前安排後續'},{...base('d','合成顧客丁'),careReason:'low',reason:'剩 1 堂,建議提前關心續約',state:'handled',label:'2026-12-16 再追蹤',activity:{id:'f',reason:'low',year:null,result:'CONTACTED',note:null,date:'2026/12/08 15:00',by:'合成店長',nextDate:'2026-12-16'}}]},
];
createRoot(document.getElementById('root')!).render(<PanelReadProvider><main className="min-w-0 p-4"><p className="text-sm">隔離預覽 · 蒸足顧客經營 · 合成資料</p><CareWorkspace sections={sections} history={[]} today="2026-12-09"/></main></PanelReadProvider>);

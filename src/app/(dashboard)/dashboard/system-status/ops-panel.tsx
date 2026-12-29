"use client";
import {useRouter} from "next/navigation";
import {useLayoutEffect,useRef,useState,useTransition} from "react";
import {collectorState,firstCase,followsAnother,groupOps,incidentStatus,opsTitle,queueFor,playbookOf,reviewable,type OpsRow,type opsStats} from "@/lib/ops-incident";
import type {OpsRead} from "@/server/services/ops-incident";
import {formatTWDateTime} from "@/lib/date-utils";
import {reviewOpsIncidentAction} from "@/server/actions/ops-incident";

const tones={
 "待處理":"bg-rose-50 text-rose-800",
 "修復中":"bg-amber-50 text-amber-900",
 "觀察中":"bg-sky-50 text-sky-800",
 "已結案":"bg-emerald-50 text-emerald-800",
};
type Group=keyof typeof tones;
const groups=Object.keys(tones) as Group[];
const certainty={confirmed:"已確認",suspected:"推測，未確認",unknown:"證據不足"};
const levels={L0:"通知店長處理，系統持續觀察。",L1:"可自動重試。",L2:"需要修正程式。修正須通過審查與發布授權。",L3:"需要人工決定，系統不自行處理。"};
const keyOf=(r:OpsRow)=>JSON.stringify([r.source,r.code,r.scope]);

function Stats({label,value}:{label:string;value:ReturnType<typeof opsStats>}){
 return <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-earth-600">
  <span className="font-medium text-earth-800">{label}</span>
  <span>系統修復 {value.auto} 件{value.rate!==null&&`（成功率 ${value.rate}%）`}</span>
  <span>自行恢復 {value.natural} 件</span><span>人工結案 {value.review} 件</span><span>復發 {value.recurred} 件</span>
  {value.minutes!==null&&<span>平均修復 {value.minutes<60?`${value.minutes} 分鐘`:`${Math.round(value.minutes/60)} 小時`}</span>}
 </p>;
}

export function OpsPanel({rows:all,available,heartbeat,stats,coreIssues,checkedAt}:OpsRead&{coreIssues:string[];checkedAt:number}){
 const drawer=useRef<HTMLDialogElement>(null);
 const [selected,setSelected]=useState<OpsRow|null>(null);
 const [filter,setFilter]=useState<Group|null>(null);
 const [confirming,setConfirming]=useState(false);
 const [error,setError]=useState<string|null>(null);
 const router=useRouter();
 const [pending,setPending]=useState(false);
 const [refreshing,start]=useTransition();
 const [saved,setSaved]=useState<{base:OpsRow[];keys:string[];at:Date}|null>(null);
 const applied=saved?.base===all?saved.keys:[];
 // Only the isolated preview action returns timings. No identifiers, storage or telemetry.
 const timings=useRef<HTMLParagraphElement>(null);
 const run=useRef<{start:number;feedback?:number;reply?:number;closed?:number;server?:string;rendered?:number;sync?:number}|null>(null);
 useLayoutEffect(()=>{
   const r=run.current;
   if(!r)return;
   const elapsed=Math.round(performance.now()-r.start);
   if(pending){r.feedback??=elapsed;return;}
   if(!r.server||!timings.current)return;
   r.rendered??=elapsed;
   if(saved&&saved.base!==all&&available)r.sync??=elapsed;
   timings.current.textContent=`預覽計時（毫秒）｜按鈕更新 ${r.feedback??"—"} · 取得回覆 ${r.reply} · 關閉抽屜 ${r.closed} · 清單更新 ${r.rendered} · 背景同步 ${r.sync??"等待中"}｜${r.server}`;
 },[pending,saved,all,available]);
 const [notice,setNotice]=useState("");
 const queue=(r:OpsRow)=>queueFor(r,checkedAt);
 const status=(r:OpsRow)=>r.closed?incidentStatus(r,checkedAt):queue(r);
 // Incidents that only repeat an open cause are shown inside it, not as extra work.
 const current=all.map(r=>saved&&applied.includes(keyOf(r))?{...r,closed:saved.at,how:"review" as const}:r);
 const rows=current.filter(r=>!followsAnother(r,current));
 const group=(r:OpsRow)=>groupOps(r,checkedAt);
 const todo=rows.filter(r=>group(r)==="待處理");
 const mine=todo.filter(r=>queue(r)==="需要你確認");
 const hq=mine.length;
 const open=rows.filter(r=>!r.closed).length;
 const filtered=filter?rows.filter(r=>group(r)===filter):mine;
 const blind=!available||collectorState(heartbeat,checkedAt)==="stopped";
 const [tone,headline]=blind?["border-red-200 bg-red-50 text-red-800","監控中斷，無法確認系統狀態"]
  :coreIssues.length?["border-red-200 bg-red-50 text-red-800",`${coreIssues.join("、")}異常`]
  :hq?["border-amber-200 bg-amber-50 text-amber-900",`${hq} 件需要你確認`]
  :open?["border-sky-200 bg-sky-50 text-sky-900","目前不需要你確認"]:["border-green-200 bg-green-50 text-green-800","系統正常，沒有未結案事件"];
 function show(row:OpsRow){drawer.current?.querySelectorAll("details").forEach(el=>el.open=false);setNotice("");setSelected(row);setConfirming(false);setError(null);drawer.current?.showModal();drawer.current?.scrollTo(0,0);}
 async function review(row:OpsRow){
   if(pending)return;
   const measurement={start:performance.now()};
   run.current=measurement;
   setPending(true);
   const result=await reviewOpsIncidentAction({scope:row.scope,source:row.source,code:row.code,last:row.last})
    .catch(()=>({success:false as const,error:"連線中斷，請重新整理確認結果"}));
   setPending(false);
   if(result.success){
    if(result.data){
     const {authMs,lookupMs,writeMs}=result.data;
     Object.assign(measurement,{reply:Math.round(performance.now()-measurement.start),
      server:`伺服器授權 ${authMs} · 查核 ${lookupMs} · 寫入含稽核 ${writeMs}`});
    }else run.current=null;
    setSaved({base:all,keys:[...applied,keyOf(row)],at:new Date()});
    setNotice("已確認結案，未補發訊息。");
    drawer.current?.close();
    if(run.current)run.current.closed=Math.round(performance.now()-measurement.start);
    start(()=>router.refresh());
   }
   else{run.current=null;setError(result.error);setConfirming(false);}
 }
 const reviewControls=selected&&reviewable(selected,checkedAt)&&<div className="space-y-2 rounded-xl bg-earth-50 p-4">
     {confirming?<><p>結案不會重送訊息或重做操作。同樣問題再次發生時會重新開案。</p>
      <div className="flex gap-2">
       <button type="button" disabled={pending} onClick={()=>review(selected)} className="min-h-11 rounded-lg bg-earth-800 px-4 font-medium text-white disabled:opacity-60">{pending?"處理中…":"確認結案"}</button>
       <button type="button" disabled={pending} onClick={()=>setConfirming(false)} className="min-h-11 rounded-lg border border-earth-200 bg-white px-4">取消</button>
      </div></>:<button type="button" onClick={()=>setConfirming(true)} className="min-h-11 rounded-lg border border-earth-200 bg-white px-4 font-medium">已確認，結案</button>}
     {error&&<p role="alert" className="text-red-700">{error}</p>}
    </div>;
 const book=selected&&playbookOf(selected);
 const decision=selected&&queue(selected)==="需要你確認";
 function progress(row:OpsRow){
  if(row.closed||row.verified)return status(row);
  if(row.cause==="CARD_NOTICE_POOL")return "提醒未送出，程式待修正。過期提醒不會補發。";
  if(queue(row)==="系統追蹤")return "系統會追蹤後續結果，目前尚未確認恢復。";
  if(queue(row)==="待技術處理")return "待技術人員查核，尚未確認修復。";
  if(row.cause==="LINE_QUOTA")return row.scope?"待門市核對 LINE 額度。":"總部 LINE 額度已用完。";
  if(row.cause==="PERMISSION")return "操作遭拒，系統未變更任何權限。";
  return "訊息尚未確認送達。結案時不會重送。";
 }
 function nextStep(row:OpsRow){
  if(queue(row)!=="需要你確認")return "目前不需你操作。";
  if(row.cause==="LINE_QUOTA")return "請核對總部 LINE 額度，確認恢復發送後再結案。";
  if(row.cause==="PERMISSION")return "請確認使用者是否應有這項權限，核對完再結案。";
  return "請確認是否需要另外聯繫顧客，處理完再結案。";
 }
 const same=selected?current.filter(r=>keyOf(r)!==keyOf(selected)&&selected.code==="LINE_QUOTA"&&followsAnother(r,current)):[];
 return <section className="space-y-4 rounded-xl border border-earth-200 bg-white p-4">
  <div role={blind?"alert":"status"} className={"rounded-xl border p-4 "+tone}>
   <h2 className="text-lg font-semibold">{headline}</h2>
   <p className="mt-1 text-sm">{!available?"暫時無法讀取事件，請稍後重新整理。":blind?
     `${heartbeat?`最後檢查 ${formatTWDateTime(heartbeat)}。`:"尚無檢查紀錄。"}請核對 Vercel 排程與最近一次部署。`
     :<>最後檢查 {formatTWDateTime(heartbeat!)}</>}</p>
  </div>
  {available&&<>
   {notice&&<><p role="status" className="text-sm">{notice}</p>
    <p ref={timings} className="text-sm tabular-nums empty:hidden" /></>}
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    {groups.map(g=><button type="button" key={g} aria-pressed={filter===g} onClick={()=>setFilter(filter===g?null:g)}
      className={"min-h-11 rounded-xl p-3 text-left text-sm aria-pressed:ring-2 aria-pressed:ring-inset "+tones[g]}>
      {g==="修復中"?"系統追蹤":g}<strong className="mt-1 block text-2xl tabular-nums">{rows.filter(r=>group(r)===g).length}</strong>
    </button>)}
   </div>
   <div className="flex items-center justify-between text-sm">
    <h3 className="font-semibold">{filter==="待處理"?"全部待處理":filter==="修復中"?"系統追蹤":filter??"需要你確認"}</h3>
    {filter&&<button type="button" className="min-h-11 underline" onClick={()=>setFilter(null)}>回到需要你確認</button>}
   </div>
   <div className="max-h-96 overflow-y-auto">
   {!filtered.length&&<p className="py-3 text-sm text-earth-600">{filter?`沒有符合條件的事件。`:"目前沒有需要你確認的事件。"}</p>}
   {filtered.map(r=><button key={keyOf(r)} type="button" onClick={()=>show(r)} className="admin-striped-row flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 py-3 text-left text-sm">
    <span className="min-w-0 break-words font-medium">{opsTitle(r)}<span className="mt-1 block text-xs font-normal text-earth-600">{r.store??"共用服務"}{r.industry&&` · ${r.industry}`} · {r.count} 筆 · {formatTWDateTime(r.last)}</span></span>
    <span className={"shrink-0 rounded-full px-2 py-1 text-xs font-medium "+tones[group(r)]}>{filter?status(r):"查看"} ›</span>
   </button>)}</div>
   <details><summary className="cursor-pointer py-3 text-sm font-semibold">歷史報表</summary>
    {refreshing?"統計更新中…":applied.length?"統計尚未同步，請重新整理。":null}
   {!refreshing&&!applied.length&&stats&&<div className="space-y-1"><Stats label="近 7 天" value={stats.week}/><Stats label="近 30 天" value={stats.month}/></div>}
   </details>
  </>}
  <dialog ref={drawer} onCancel={e=>{if(pending)e.preventDefault();}} aria-labelledby="ops-title" className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-dvh w-full max-w-md overflow-y-auto p-5 text-sm leading-relaxed text-earth-800 backdrop:bg-black/30">
   <form method="dialog" className="text-right"><button disabled={pending} className="min-h-11 px-3">關閉</button></form>
   {selected&&book&&<div className="space-y-4 break-words">
    <div>
     <h3 id="ops-title" className="text-lg font-semibold">{opsTitle(selected)}</h3>
     <p className="mt-1 text-earth-600">{selected.store??"共用服務"}{selected.industry&&` · ${selected.industry}`} · {status(selected)}</p>
     <p className="text-earth-600">{selected.count} 筆，{formatTWDateTime(selected.first)} 至 {formatTWDateTime(selected.last)}</p>
     {(selected.cycle>1)&&<p className="text-earth-600">第 {selected.cycle} 次發生</p>}
    </div>
    <div><h4 className="font-semibold">發生什麼事</h4><p>{book.symptom}</p>
     {!!selected.repeats&&<p>之後另有 {selected.repeats} 則回覆出現同樣問題，送出前已修正。</p>}
     {same.length>0&&<p>同一原因也影響：{same.map(opsTitle).join("、")}。</p>}</div>
    <div><h4 className="font-semibold">目前進度</h4>
     <p>{progress(selected)}</p></div>
    <div><h4 className="font-semibold">我需要做什麼？</h4><p>{nextStep(selected)}</p></div>
    {decision&&reviewControls}
    <details><summary className="cursor-pointer py-3 font-semibold">原因與技術資訊</summary>
    <div><h4 className="font-semibold">原因（{certainty[book.certainty]}）</h4><p>{book.cause}</p></div>
    <div><h4 className="font-semibold">處理方式</h4><p>{levels[book.level]}{book.repair}</p></div>
    <div><h4 className="font-semibold">結案條件</h4><p>{book.proof}</p>
     {selected.verified&&!selected.closed&&<p>第一次成功：{formatTWDateTime(selected.verified)}。</p>}
     {selected.closures?.map(t=><p key={t.toISOString()}>結案：{formatTWDateTime(t)}。</p>)}</div>
     {!decision&&reviewControls}
     <dl className="space-y-1 break-words text-earth-600">
      <div>原因代碼：{selected.cause}</div>
      {selected.operation&&<div>資料操作：{selected.operation}</div>}
      {selected.release&&<div>發生版本：{selected.release}</div>}
      {book.files&&<div>相關程式：{book.files.join("、")}</div>}
      {book.tests&&<div>測試：{book.tests.join("、")}</div>}
      {book.rollback&&<div>還原方式：{book.rollback}</div>}
      {selected.recent&&<div>最近紀錄：{selected.recent.map(t=>formatTWDateTime(t)).join("、")}</div>}
     </dl>
     {book.pr&&<a className="block py-3 underline" href={`https://github.com/rock7652-beep/steamfoot-booking/pull/${book.pr}`} target="_blank" rel="noreferrer">{selected.source===firstCase.id?`${firstCase.id} 修復紀錄`:"修復紀錄"} #{book.pr}</a>}
     {selected.source==="排程 · reminders"&&<a className="block py-3 underline" href="https://github.com/rock7652-beep/steamfoot-booking/issues/1796" target="_blank" rel="noreferrer">提醒主批與備援追蹤 #1796</a>}
    </details>
   </div>}
  </dialog>
 </section>;
}

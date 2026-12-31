"use client";
import {useRef,useState,useTransition} from "react";
import {collectorState,firstCase,followsAnother,groupOps,incidentStatus,opsTitle,ownerOf,playbookOf,reviewable,type OpsRow,type opsStats} from "@/lib/ops-incident";
import {describeFailure} from "@/lib/ops-run";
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
const levels={L0:"通知店長處理，系統持續觀察。",L1:"系統自動處理。",L2:"需要修正程式。修正須通過審查與發布授權。",L3:"需要人工決定，系統不自行處理。"};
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
 const [pending,start]=useTransition();
 // Incidents that only repeat an open cause are shown inside it, not as extra work.
 const rows=all.filter(r=>!followsAnother(r,all));
 const group=(r:OpsRow)=>groupOps(r,checkedAt);
 const todo=rows.filter(r=>group(r)==="待處理");
 const store=todo.filter(r=>ownerOf(r)==="門市處理").length,hq=todo.length-store;
 const open=rows.filter(r=>!r.closed).length;
 const filtered=rows.filter(r=>filter?group(r)===filter:!r.closed).sort((a,b)=>groups.indexOf(group(a))-groups.indexOf(group(b)));
 const blind=!available||collectorState(heartbeat,checkedAt)==="stopped";
 const [tone,headline]=blind?["border-red-200 bg-red-50 text-red-800","監控中斷，無法確認系統狀態"]
  :coreIssues.length?["border-red-200 bg-red-50 text-red-800",`${coreIssues.join("、")}異常`]
  :hq?["border-amber-200 bg-amber-50 text-amber-900",`${hq} 件需要你處理`]
  :open?["border-sky-200 bg-sky-50 text-sky-900","目前不需要你處理"]:["border-green-200 bg-green-50 text-green-800","系統正常，沒有未結案事件"];
 function show(row:OpsRow){setSelected(row);setConfirming(false);setError(null);drawer.current?.showModal();}
 function review(row:OpsRow){
  start(async()=>{
   const result=await reviewOpsIncidentAction({scope:row.scope,source:row.source,code:row.code,last:row.last})
    .catch(()=>({success:false as const,error:"連線中斷，請重新整理確認結果"}));
   if(result.success)drawer.current?.close();
   else{setError(result.error);setConfirming(false);}
  });
 }
 const book=selected&&playbookOf(selected);
 const same=selected?all.filter(r=>r!==selected&&selected.code==="LINE_QUOTA"&&followsAnother(r,all)):[];
 return <section className="space-y-4 rounded-xl border border-earth-200 bg-white p-4">
  <div role={blind?"alert":"status"} className={"rounded-xl border p-4 "+tone}>
   <h2 className="text-lg font-semibold">{headline}</h2>
   <p className="mt-1 text-sm">{!available?"暫時無法讀取事件，請稍後重新整理。":blind?
     `${heartbeat?`最後檢查 ${formatTWDateTime(heartbeat)}。`:"尚無檢查紀錄。"}請核對 Vercel 排程與最近一次部署。`
     :<>未結案 {open} 件{store>0&&` · 待店長處理 ${store} 件`} · 最後檢查 {formatTWDateTime(heartbeat!)}</>}</p>
  </div>
  {available&&<>
   {stats&&<div className="space-y-1"><Stats label="近 7 天" value={stats.week}/><Stats label="近 30 天" value={stats.month}/></div>}
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    {groups.map(g=><button type="button" key={g} aria-pressed={filter===g} onClick={()=>setFilter(filter===g?null:g)}
      className={"min-h-11 rounded-xl p-3 text-left text-sm aria-pressed:ring-2 aria-pressed:ring-inset "+tones[g]}>
      {g}<strong className="mt-1 block text-2xl tabular-nums">{rows.filter(r=>group(r)===g).length}</strong>
    </button>)}
   </div>
   <div className="max-h-96 overflow-y-auto">
   {!filtered.length&&<p className="py-3 text-sm text-earth-600">{filter?`沒有${filter}的事件。`:"沒有未結案事件。"}</p>}
   {filtered.map(r=><button key={keyOf(r)} type="button" onClick={()=>show(r)} className="admin-striped-row flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2 py-3 text-left text-sm">
    <span className="min-w-0 break-words font-medium">{opsTitle(r)}<span className="mt-1 block text-xs font-normal text-earth-600">{r.store??"共用服務"}{r.industry&&` · ${r.industry}`} · {r.count} 筆 · {formatTWDateTime(r.last)}</span></span>
    <span className={"shrink-0 rounded-full px-2 py-1 text-xs font-medium "+tones[group(r)]}>{incidentStatus(r,checkedAt)} ›</span>
   </button>)}</div>
  </>}
  <dialog ref={drawer} aria-labelledby="ops-title" className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-dvh w-full max-w-md overflow-y-auto p-5 text-sm leading-relaxed text-earth-800 backdrop:bg-black/30">
   <form method="dialog" className="text-right"><button className="min-h-11 px-3">關閉</button></form>
   {selected&&book&&<div className="space-y-4">
    <div>
     <h3 id="ops-title" className="text-lg font-semibold">{opsTitle(selected)}</h3>
     <p className="mt-1 text-earth-600">{selected.store??"共用服務"}{selected.industry&&` · ${selected.industry}`} · {incidentStatus(selected,checkedAt)}</p>
     <p className="text-earth-600">{selected.count} 筆，{formatTWDateTime(selected.first)} 至 {formatTWDateTime(selected.last)}</p>
     {(selected.cycle>1)&&<p className="text-earth-600">第 {selected.cycle} 次發生</p>}
    </div>
    <div><h4 className="font-semibold">發生什麼事</h4><p>{book.symptom}</p>
     {!!selected.repeats&&<p>之後另有 {selected.repeats} 則回覆出現同樣問題，送出前已修正。</p>}
     {same.length>0&&<p>同一原因也影響：{same.map(opsTitle).join("、")}。</p>}</div>
    <div><h4 className="font-semibold">原因（{certainty[book.certainty]}）</h4><p>{book.cause}</p>
     {selected.run&&<div className="mt-2 rounded-xl bg-earth-50 p-3">
      {selected.run.sent!==null&&<p>最近一次：{selected.run.sent>0?"部分完成":"未完成"}，完成 {selected.run.sent} 筆、略過 {selected.run.skipped??0} 筆。</p>}
      {selected.run.failures.length?<ul className="list-disc pl-5">{selected.run.failures.map(f=><li key={f.stage+f.code}>{describeFailure(f)}</li>)}</ul>
       :<p>這次執行沒有留下失敗原因。</p>}
     </div>}</div>
    <div><h4 className="font-semibold">處理方式</h4>
     {selected.auditRetry==="stopped"
      ?<p>至少一筆紀錄已達重試上限。請由總部核對原操作與稽核紀錄，依查核結果處理。</p>
      :<p>{selected.auditRetry==="daily"
       ?"快速重試已結束，仍會每天補寫一次。總部可先核對原操作與稽核紀錄。"
       :levels[book.level]+book.repair}</p>}
    </div>
    <div><h4 className="font-semibold">結案條件</h4><p>{book.proof}</p>
     {selected.verified&&!selected.closed&&<p>第一次成功：{formatTWDateTime(selected.verified)}。</p>}
     {selected.closures?.map(t=><p key={t.toISOString()}>結案：{formatTWDateTime(t)}。</p>)}</div>
    {reviewable(selected,checkedAt)&&<div className="space-y-2 rounded-xl bg-earth-50 p-4">
     {confirming?<><p>結案不會重送訊息或重做操作。同樣問題再次發生時會重新開案。</p>
      <div className="flex gap-2">
       <button type="button" disabled={pending} onClick={()=>review(selected)} className="min-h-11 rounded-lg bg-earth-800 px-4 font-medium text-white disabled:opacity-60">{pending?"處理中…":"確認結案"}</button>
       <button type="button" disabled={pending} onClick={()=>setConfirming(false)} className="min-h-11 rounded-lg border border-earth-200 bg-white px-4">取消</button>
      </div></>:<button type="button" onClick={()=>setConfirming(true)} className="min-h-11 rounded-lg border border-earth-200 bg-white px-4 font-medium">已查核，結案</button>}
     {error&&<p role="alert" className="text-red-700">{error}</p>}
    </div>}
    <details><summary className="cursor-pointer py-3 font-semibold">技術資訊</summary>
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

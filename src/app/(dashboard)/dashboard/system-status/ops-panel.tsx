"use client";
import {useRef,useState} from "react";
import {firstCase,incidentStatus,labels,classify,type OpsRow} from "@/lib/ops-incident";

const date=new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
export function OpsPanel({rows,available}:{rows:OpsRow[];available:boolean}){
 const drawer=useRef<HTMLDialogElement>(null);
 const [selected,setSelected]=useState<OpsRow|null>(null);
 const [filter,setFilter]=useState("未結案");
 const filtered=rows.filter(row=>filter==="已結案"?!!row.closed:!row.closed&&(filter==="未結案"||classify(row).owner===filter));
 const title=(r:OpsRow)=>r.source+" · "+(labels[r.code]??"待核對");
 function open(row:OpsRow|null){setSelected(row);drawer.current?.showModal();}
 const matches=rows.filter(r=>classify(r).candidate);
 return <section className="space-y-3 rounded-xl border border-earth-200 bg-white p-4">
  <h2 className="font-semibold text-earth-800">異常事件追蹤</h2>
  <p className="text-xs text-earth-500">依門市、來源及類型追蹤。最後異常滿 24 小時後須再成功，且與前一次成功至少相隔 1 小時才結案。缺少證據則保留。</p>
  {!available?<p role="alert">暫時無法讀取事件，請稍後重新整理。</p>:<>
   <div className="flex flex-wrap gap-1">{["未結案","總部查核","門市處理","已結案"].map(x=>
   <button type="button" key={x} aria-pressed={filter===x} onClick={()=>setFilter(x)} className="rounded-lg px-3 py-3 text-sm aria-pressed:bg-earth-800 aria-pressed:text-white">{x}</button>)}</div>
   <div className="max-h-80 divide-y divide-earth-100 overflow-y-auto">
   {!filtered.length&&<p className="py-3 text-sm">目前篩選範圍內沒有異常紀錄。</p>}
   {filtered.map(r=><button key={JSON.stringify([r.source,r.code,r.scope])} type="button" onClick={()=>open(r)} className="flex w-full items-center justify-between gap-2 py-3 text-left text-sm">
    <span className="min-w-0 break-words">{title(r)}<small className="block text-earth-500">{r.store??"未指定門市"} · {date.format(r.last)}</small></span>
    <span className="shrink-0">{incidentStatus(r)} · {r.count} 筆 ›</span>
   </button>)}</div>
  </>}
  <dialog ref={drawer} aria-labelledby="ops-title" className="fixed inset-y-0 left-auto right-0 m-0 h-dvh max-h-dvh w-full max-w-md space-y-4 overflow-y-auto p-5 text-earth-800 backdrop:bg-black/30">
   <form method="dialog" className="text-right"><button className="p-3">關閉</button></form>
   <h3 id="ops-title" className="font-semibold">{selected&&title(selected)}</h3>
   {selected?<><p>{selected.store??"未指定門市"} · {selected.industry??"共用服務"} · {classify(selected).owner}</p>
   <p>{selected.count} 筆，首次 {date.format(selected.first)}，最近 {date.format(selected.last)}</p>
   <p>{incidentStatus(selected)} · 第 {selected.cycle??1} 次開案</p>
   {selected.verified&&<p>首次確認成功 {date.format(selected.verified)}</p>}
   {selected.closures?.map(t=><p key={t.toISOString()}>結案 {date.format(t)}</p>)}
   {!selected.closed&&<p>{classify(selected).advice}</p>}
   {selected.source===firstCase.id&&<>
   <p>{firstCase.evidence}</p>
   <p>12/28 上線 · {firstCase.repair} · 同店展課後核對課次及名單。</p>
   {matches.length>0&&<p>另有 {matches.length} 組相似訊號，尚未確認相關。</p>}
   <a className="block py-3 underline" href="https://github.com/rock7652-beep/steamfoot-booking/pull/1800" target="_blank" rel="noreferrer">查看修復紀錄 #1800</a>
   </>}
   {selected.source==="排程 · reminders"&&<a className="block underline" href="https://github.com/rock7652-beep/steamfoot-booking/issues/1796" target="_blank" rel="noreferrer">查看主批與備援追蹤 #1796</a>}
   {selected.recent&&selected.count>1&&<details><summary className="cursor-pointer py-3">最近 {selected.recent.length} 筆紀錄</summary>
    <ol>{selected.recent.map((t,i)=><li key={i} className="py-1">{t.toLocaleString("zh-TW",{timeZone:"Asia/Taipei"})} · {title(selected)}</li>)}</ol>
   </details>}</>:null}

  </dialog>
 </section>;
}

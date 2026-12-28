"use client";
import {useRef,useState} from "react";
import {firstCase,explainOps,groupOps,incidentStatus,labels,classify,type OpsRow} from "@/lib/ops-incident";

const tones={
 "待處理":"bg-rose-50 text-rose-800",
 "修復中":"bg-amber-50 text-amber-900",
 "觀察中":"bg-sky-50 text-sky-800",
 "已結案":"bg-emerald-50 text-emerald-800",
};
const groups=Object.keys(tones) as Array<keyof typeof tones>;
const date=new Intl.DateTimeFormat("zh-TW",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false});
export function OpsPanel({rows,available}:{rows:OpsRow[];available:boolean}){
 const drawer=useRef<HTMLDialogElement>(null);
 const [selected,setSelected]=useState<OpsRow|null>(null);
 const [filter,setFilter]=useState("未結案");
 const filtered=rows.filter(row=>groups.some(g=>g===filter)?groupOps(row)===filter:!row.closed&&(filter==="未結案"||classify(row).owner===filter));
 const title=(r:OpsRow)=>(r.code==="LINE_QUOTA"?"":r.source==="排程 · reminders"?"提醒 · ":r.source+" · ")+(labels[r.code]??"待核對");
 function open(row:OpsRow|null){setSelected(row);drawer.current?.showModal();}
 const matches=rows.filter(r=>classify(r).candidate);
 return <section className="space-y-3 rounded-xl border border-earth-200 bg-white p-4">
  <div className="flex flex-wrap items-center justify-between gap-2">
   <h2 className="text-lg font-semibold text-earth-800">AI 維運中心</h2>
   {available&&<span className="text-sm text-earth-600">未結案 {rows.filter(r=>!r.closed).length} 件 · 門市待處理 {rows.filter(r=>!r.closed&&!r.verified&&r.code==="LINE_QUOTA").length} 件</span>}
  </div>
  {!available?<p role="alert">暫時無法讀取事件，請稍後重新整理。</p>:<>
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
    {groups.map(g=><button type="button" key={g} aria-pressed={filter===g} onClick={()=>setFilter(filter===g?"未結案":g)}
      className={"rounded-xl p-3 text-left text-sm aria-pressed:ring-2 aria-pressed:ring-inset "+tones[g]}>
      {g}<strong className="mt-1 block text-2xl tabular-nums">{rows.filter(r=>groupOps(r)===g).length}</strong>
    </button>)}
   </div>
   <div className="flex flex-wrap items-center gap-1 border-b border-earth-100 pb-2">{["未結案","總部查核","門市處理"].map(x=>
    <button type="button" key={x} aria-pressed={filter===x} onClick={()=>setFilter(x)} className="rounded-full px-3 py-3 text-sm aria-pressed:bg-earth-800 aria-pressed:text-white">{x}</button>)}</div>
   <div className="max-h-96 divide-y divide-earth-100 overflow-y-auto">
   {!filtered.length&&<p className="py-3 text-sm">目前篩選範圍內沒有異常紀錄。</p>}
   {filtered.map(r=><button key={JSON.stringify([r.source,r.code,r.scope])} type="button" onClick={()=>open(r)} className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-4 hover:bg-earth-50 text-left text-sm">
    <span className="min-w-0 break-words font-medium">{title(r)}<small className="mt-1 block font-normal text-earth-600">{r.store??"共用服務"} · {r.industry&&r.industry+" · "}{r.count} 筆 · {date.format(r.last)}</small></span>
    <span className={"shrink-0 rounded-full px-2 py-1 text-xs font-medium "+tones[groupOps(r)]}>{incidentStatus(r)} ›</span>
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
   <div className="space-y-2 rounded-xl bg-earth-50 p-4 text-sm leading-relaxed">
    <h4 className="font-semibold">診斷依據</h4><p>{explainOps(selected).reason}</p>
    <h4 className="font-semibold">處理方式</h4><p>{explainOps(selected).action}</p>
    <h4 className="font-semibold">自動驗收</h4>
    <p>{selected.closed?"已通過兩次驗證並結案。":selected.verified?"已確認成功，等待後續驗證。":"尚無足夠的恢復證據。"}</p>
    <p className="text-xs text-earth-600">最後一次異常後須兩次成功，相隔至少 1 小時，且後一次距異常至少 24 小時。</p>
   </div>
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

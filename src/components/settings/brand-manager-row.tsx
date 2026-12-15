"use client";
import {useEffect,useState} from "react";
async function managerLinkAction(action:"status"|"start"|"confirm"|"remove",value="") {
  const actions=await import("@/server/actions/brand-manager-link");
  return actions.managerLinkAction(action,value);
}
import type {LinkView} from "@/server/services/brand-manager-link";
import {prefix} from "@/lib/brand-manager-policy";

export function BrandManagerRow() {
  const [view,setView]=useState<LinkView>({state:"hidden"});
  const [busy,setBusy]=useState(false);
  const [proof,setProof]=useState("");
  const [copied,setCopied]=useState(false);
  useEffect(()=>{
    let live=true;
    managerLinkAction("status").then(v=>{if(live)setView(v)}).catch(()=>{});
    return ()=>{live=false};
  },[]);
  async function run(action:Parameters<typeof managerLinkAction>[0]) {
    if (busy || (action==="remove" && !window.confirm("確定解除品牌 LINE 連結？門市通知不受影響。"))) return;
    setBusy(true);
    try {
      setView(await managerLinkAction(action,proof));
      setProof(""); setCopied(false);
    } catch {setView({state:"error",message:"請重新登入再試。"})}
    finally {setBusy(false)}
  }
  if(view.state==="hidden")return null;
  const button="min-h-11 rounded-lg border border-earth-200 px-3 text-primary-800 disabled:opacity-50";
  const command=prefix+" "+view.code;
  return <section className="mt-3 min-w-0 rounded-xl border border-earth-200 bg-white p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold text-earth-900">我的品牌 LINE</h3>
      {view.state==="linked"?<div className="flex items-center gap-3">已連結<button type="button" className={button} disabled={busy} onClick={()=>run("remove")}>解除連結</button></div>
        :view.state==="locked"?<span>尚未開通</span>
        :<button type="button" className={button} disabled={busy} onClick={()=>run(view.state==="error"?"status":"start")}>
          {view.state==="pending"?"重新取得連結碼":view.state==="error"?"重試":"連結管理者帳號"}</button>}
    </div>
    {view.state==="pending" && <div className="mt-3 grid min-w-0 gap-3">
      {view.code && <>
        <p>請在 5 分鐘內將整行傳到「蒸管家」品牌官方 LINE 私訊，請勿轉傳。</p>
        <code className="break-all select-all">{command}</code>
        <button type="button" disabled={busy} className={button} onClick={async()=>{
          try {await navigator.clipboard.writeText(command);setCopied(true)}
          catch {window.prompt("請複製這行文字",command)}
        }}>{copied?"已複製":"複製連結指令"}</button>
      </>}
      <label>輸入本人 LINE 收到的確認碼
        <input className="mt-1 block min-h-11 w-full rounded-lg border p-2" maxLength={12} autoComplete="off"
          value={proof} onChange={e=>setProof(e.target.value.trim())}/>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy||proof.length!==12} onClick={()=>run("confirm")}>確認連結</button>
        <button type="button" className={button} disabled={busy} onClick={()=>run("remove")}>取消</button>
      </div>
    </div>}
    <p role="status" className="mt-1 text-earth-600">{view.message ?? (view.state==="linked"?"在蒸管家 LINE 輸入「管理者身分」或「切換門市」。":view.state==="ready"?"連結本人帳號後，即可在蒸管家官方 LINE 確認身分與切換門市。":"")}</p>
  </section>;
}

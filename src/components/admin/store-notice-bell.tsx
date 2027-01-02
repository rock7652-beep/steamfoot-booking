"use client";
import {useCallback,useEffect,useId,useRef,useState} from "react";
import {createPortal} from "react-dom";
import {RightSheet} from "./right-sheet";
import {rosterStatusButtonClassName} from "./roster-primitives";
import {STORE_NOTICE_LABELS,type StoreNoticeItem,type StoreNoticeLoadResult,type StoreNoticeMarkResult,type InitialStoreNoticeSummary,type StoreNoticeRequestStatus,type StoreNoticeRequestOutcome,type StoreNoticeRequestStatusResult} from "@/lib/store-notices";
import {formatTWDateTime} from "@/lib/date-utils";
import {usePanelReader} from "@/components/operations/panel-read-cache";
import {NotificationSwitch} from "./notification-switch";
import {DigitalManagerIcon} from "./digital-manager-icon";
import {playStoreNoticeSound} from "@/lib/store-notice-sound";
import {NOTICE_RETENTION_TEXT,noticeSection} from "@/lib/store-notice-lifecycle";
import {markNoticeRead} from '@/lib/notice-read-performance';
import {isStaleRequest,sortOpenRequests,splitNoticeName,STALE_REQUEST_HOURS} from "@/lib/store-notice-requests";
const REQUEST_NOTICE_TEXT="一般通知已讀後移至歷史，顧客需求保留至結案。";
const NOTICE_TITLE="數位店長｜門市提醒";
function noticeTime(value:string){return formatTWDateTime(new Date(value));}
const REQUEST_STATUS_TEXT:Record<StoreNoticeRequestStatus,string>={PENDING:"待處理",IN_PROGRESS:"處理中",DONE:"已處理"};
const REQUEST_STATUS_CLASS:Record<StoreNoticeRequestStatus,string>={PENDING:"bg-amber-100 text-amber-900",IN_PROGRESS:"bg-sky-100 text-sky-900",DONE:"bg-earth-100 text-earth-700"};
function requestStatusText(n:StoreNoticeItem){return n.requestStatus==="DONE"&&n.requestOutcome==="DISMISSED"?"無需處理":REQUEST_STATUS_TEXT[n.requestStatus??"PENDING"];}
type RequestAction={to:StoreNoticeRequestStatus;outcome?:StoreNoticeRequestOutcome;label:string};
/** Next steps offered for a customer request, by its current status. Closing needs no reason or confirmation: 復原 undoes it. */
const CLOSE_ACTIONS:RequestAction[]=[{to:"DONE",outcome:"HANDLED",label:"已處理"},{to:"DONE",outcome:"DISMISSED",label:"無需處理"}];
function requestActions(n:StoreNoticeItem):RequestAction[]{
 if(n.requestStatus==="DONE")return [{to:n.requestRestoreTo??"PENDING",label:"復原"}];
 return n.requestStatus==="IN_PROGRESS"?[...CLOSE_ACTIONS,{to:"PENDING",label:"改回待處理"}]:[{to:"IN_PROGRESS",label:"開始處理"},...CLOSE_ACTIONS];
}
/** The LINE daily report's 「查看待辦」 opens this panel directly (?notices=open); the parameter is removed once read. */
function takeOpenRequest(){
 try{const url=new URL(window.location.href);if(url.searchParams.get("notices")!=="open")return false;url.searchParams.delete("notices");window.history.replaceState(window.history.state,"",url.pathname+url.search+url.hash);return true;}catch{return false;}
}
/** A customer request's place follows its status, never its read state: open ones stay in 最新消息 (and the count), completed ones in history. */
function statusPlacedRequest(n:StoreNoticeItem){return n.kind==="REQUEST"&&!!n.requestStatus;}
function compactNotice(n:StoreNoticeItem){return n.kind==="RECEIVABLE"||n.kind==="PAYMENT"||n.kind==="LEAD"||n.kind==="SUPPORT"||n.kind==="VIP"||n.kind==="REMINDER"||n.kind==="DIGEST"||n.kind==="REQUEST";}
export function StoreNoticeBell({storeId,namespace,initialEnabled=false,initialSummary,loadNotices,markNotice,markAllNotices,setRequestStatus,onViewTarget,closeOnViewTarget=false,targetLabel="查看預約",refreshKey=0,labels=STORE_NOTICE_LABELS}:{
 storeId:string;namespace:"course"|"steamfoot"|"beauty";initialEnabled?:boolean;
 initialSummary?:InitialStoreNoticeSummary|null;
 loadNotices:(input:{storeId:string;handled:boolean;offset:number;summaryOnly?:boolean})=>Promise<StoreNoticeLoadResult>;
 markNotice:(input:{storeId:string;id:string;handled:boolean;revision:number})=>Promise<StoreNoticeMarkResult>;
 markAllNotices?:(input:{storeId:string})=>Promise<{success:false;error:string}|{success:true;storeId:string;count:number}>;
 setRequestStatus?:(input:{storeId:string;id:string;status:StoreNoticeRequestStatus;outcome?:StoreNoticeRequestOutcome;revision:number})=>Promise<StoreNoticeRequestStatusResult>;
 labels?:Partial<Record<StoreNoticeItem["kind"],string>>;
 onViewTarget?:(notice:StoreNoticeItem,canHandle:boolean)=>void;closeOnViewTarget?:boolean|((notice:StoreNoticeItem)=>boolean);targetLabel?:string;refreshKey?:number;
}) {
 const initial=initialEnabled&&initialSummary?.storeId===storeId&&Number.isSafeInteger(initialSummary.count)&&initialSummary.count>=0?initialSummary:undefined;
 const skipInitialSummary=useRef(!!initial);
 const [enabled,setEnabled]=useState(initialEnabled),[open,setOpen]=useState(false),[handled,setHandled]=useState(false);
 const [items,setItems]=useState<StoreNoticeItem[]>([]),[count,setCount]=useState(initial?.count??0),[canHandle,setCanHandle]=useState(false),[more,setMore]=useState(false);
 const [offset,setOffset]=useState(0),[expanded,setExpanded]=useState<string|null>(null),[error,setError]=useState("");
 const [rowError,setRowError]=useState<Record<string,string>>({}),[pending,setPending]=useState<string|null>(null),[sound,setSound]=useState(true),[loading,setLoading]=useState(true);
 const [undo,setUndo]=useState<StoreNoticeItem|null>(null);const heading=useId(),requestHeading=useId();
 // 顧客需求置頂 (最新消息 only): every open request, apart from the paged list of general notices.
 const [requests,setRequests]=useState<StoreNoticeItem[]>([]),[requestCount,setRequestCount]=useState(0);
 // 結案 just saved: the footer offers 復原 for it, wherever the request is now listed.
 const [requestUndo,setRequestUndo]=useState<{item:StoreNoticeItem;text:string}|null>(null);
 const [feedback,setFeedback]=useState('');
 const reader=usePanelReader(`${namespace}-store-notices`,loadNotices,storeId,0);
 const [countKnown,setCountKnown]=useState(!!initial);
 const skipTargetCloseRead=useRef(false);
 const generation=useRef(0),busy=useRef(false),mounted=useRef(true),seen=useRef<number|null>(initial?.count??null),latestSeen=useRef<number|null>(initial?.latestAt?Date.parse(initial.latestAt):null),soundRef=useRef(true);
 const audio=useRef<AudioContext|null>(null);const soundKey=`${namespace}-notice-sound:${storeId}`;
 // Audio can only be unlocked inside a browser user gesture. Retry on later
 // gestures if autoplay policy or an interrupted device rejected resume().
 const armAudio=useCallback(()=>{
  if(!soundRef.current)return;
  try {
   const Context=window.AudioContext??(window as Window&{webkitAudioContext?:typeof AudioContext}).webkitAudioContext;
   if(!Context)return;
   if(!audio.current||audio.current.state==="closed")audio.current=new Context();
   if(audio.current.state!=="running")void audio.current.resume().catch(()=>{});
  } catch { /* Unsupported or blocked audio must not break notifications. */ }
 },[]);
 const load=useCallback(async()=>{
  if(!open&&skipTargetCloseRead.current){skipTargetCloseRead.current=false;return;}
  if(busy.current)return;const seq=++generation.current;setLoading(true);
  markNoticeRead(namespace,'intent');
  try{const r=await reader.read({storeId,handled:open?handled:false,offset:open?offset:0,summaryOnly:!open});markNoticeRead(namespace,'received',r.readTiming);if(!mounted.current||seq!==generation.current)return;
   if(!r.success){setError(r.error);return;}if(r.storeId!==storeId)return;
   setEnabled(r.enabled);if(!r.enabled)setOpen(false);
   setCount(r.count);setCountKnown(true);setError("");
   if(open){setItems(r.items);setCanHandle(r.canHandle);setMore(r.more);const pinned=handled?[]:r.requests??[];setRequests(pinned);setRequestCount(handled?0:Math.max(r.requestCount??0,pinned.length));}
   const latest=r.latestAt?Date.parse(r.latestAt):null;
   const hasNewNotice=seen.current!==null&&(r.count>seen.current||(latest!==null&&Number.isFinite(latest)&&latestSeen.current!==null&&latest>latestSeen.current));
   if(hasNewNotice&&soundRef.current&&audio.current?.state==="running"){
    playStoreNoticeSound(audio.current);
   }seen.current=r.count;latestSeen.current=latest!==null&&Number.isFinite(latest)?latest:null;
  }catch{if(mounted.current&&seq===generation.current)setError("通知更新失敗，請重試");}finally{if(mounted.current&&seq===generation.current)setLoading(false);}
 },[storeId,handled,offset,open,reader,namespace]);
 useEffect(()=>{if(takeOpenRequest())setOpen(true);},[]);
 useEffect(()=>{mounted.current=true;const requestGeneration=generation;return()=>{mounted.current=false;requestGeneration.current++;const context=audio.current;audio.current=null;if(context)void context.close().catch(()=>{});};},[]);
 useEffect(()=>{
  let selected=true;try{selected=localStorage.getItem(soundKey)!=="off";}catch{}
  soundRef.current=selected;setSound(selected);
 },[soundKey]);
 useEffect(()=>{
  if(!enabled||!sound)return;
  document.addEventListener("pointerdown",armAudio,true);
  document.addEventListener("touchend",armAudio,true);
  document.addEventListener("keydown",armAudio,true);
  return()=>{
   document.removeEventListener("pointerdown",armAudio,true);
   document.removeEventListener("touchend",armAudio,true);
   document.removeEventListener("keydown",armAudio,true);
  };
 },[enabled,sound,armAudio]);
 useEffect(()=>{
  const requestGeneration=generation;if(!skipInitialSummary.current||open)void load();skipInitialSummary.current=false;const refresh=()=>{if(document.visibilityState==="visible")void load();};
  const timer=setInterval(refresh,60000);document.addEventListener("visibilitychange",refresh);window.addEventListener("focus",refresh);window.addEventListener(`${namespace}-notices-setting`,refresh);
  return()=>{requestGeneration.current++;clearInterval(timer);document.removeEventListener("visibilitychange",refresh);window.removeEventListener("focus",refresh);window.removeEventListener(`${namespace}-notices-setting`,refresh);};
 },[load,namespace,refreshKey,open]);
 const initialTiming=initial?.readTiming;
 useEffect(()=>{if(initialTiming)markNoticeRead(namespace,'initial',initialTiming);},[initialTiming,namespace]);
 useEffect(()=>{if(!countKnown)return;let second=0;const first=requestAnimationFrame(()=>{second=requestAnimationFrame(()=>markNoticeRead(namespace,'paint'));});return()=>{cancelAnimationFrame(first);cancelAnimationFrame(second);};},[countKnown,count,namespace]);
 async function toggle(n:StoreNoticeItem) {
  if(busy.current||!canHandle)return;busy.current=true;generation.current++;reader.clear();setPending(n.id);setRowError({});setError("");setFeedback('');
  const previous=items,oldCount=count;const target=!n.handledAt;
  const stays=statusPlacedRequest(n);
  const leavesSection=!stays&&(!handled&&target||handled&&!target&&noticeSection(new Date(n.publishedAt??n.createdAt))==='latest');
  setItems(list=>leavesSection?list.filter(i=>i.id!==n.id):list.map(i=>i.id===n.id?{...i,handledAt:target?new Date().toISOString():null}:i));if(!stays)setCount(c=>Math.max(0,c+(target?-1:1)));
  const previousRequests=requests;setRequests(list=>list.map(i=>i.id===n.id?{...i,handledAt:target?new Date().toISOString():null}:i));
  try{const r=await markNotice({storeId,id:n.id,handled:target,revision:n.revision});if(!mounted.current)return;
   if(r.success&&r.storeId!==storeId)return;
   if(!r.success){setItems(previous);setRequests(previousRequests);setCount(oldCount);setRowError({[n.id]:r.error});if(!previous.some(i=>i.id===n.id)&&!previousRequests.some(i=>i.id===n.id))setError(r.error);}
   else{setItems(list=>list.map(i=>i.id===n.id?{...i,...r.data}:i));setRequests(list=>list.map(i=>i.id===n.id?{...i,...r.data}:i));setUndo(target&&!stays?{...n,...r.data}:null);}
  }catch{if(mounted.current){setItems(previous);setRequests(previousRequests);setCount(oldCount);setRowError({[n.id]:"儲存結果未確認，請重試核對"});}}
  finally{busy.current=false;if(mounted.current){setPending(null);void load();}}
 }
 async function changeRequestStatus(n:StoreNoticeItem,action:RequestAction) {
  if(busy.current||!canHandle||!setRequestStatus||n.requestRevision===undefined)return;
  busy.current=true;generation.current++;reader.clear();setPending(n.id);setRowError({});setError("");setUndo(null);setRequestUndo(null);setFeedback('');
  // Nothing moves until the save is confirmed: a failure leaves the request where and as it was.
  try{const r=await setRequestStatus({storeId,id:n.id,status:action.to,...(action.outcome?{outcome:action.outcome}:{}),revision:n.requestRevision});if(!mounted.current)return;
   if(r.success&&r.storeId!==storeId)return;
   // Another manager may have changed it already: the list reloads below, so the message also stays in the status line.
   if(!r.success){setRowError({[n.id]:r.error});setFeedback(`${r.error}（已更新為最新狀態）`);}
   else{
    const saved={...n,...r.data},name=splitNoticeName(n.customerName).name;
    if(action.to==="DONE"){
     // 結案: collapses and leaves the pinned list for 歷史訊息; 復原 stays offered in the footer.
     setRequests(list=>list.filter(i=>i.id!==n.id));setItems(list=>list.filter(i=>i.id!==n.id));setRequestCount(c=>Math.max(0,c-1));setCount(c=>Math.max(0,c-1));
     setExpanded(e=>e===n.id?null:e);setRequestUndo({item:saved,text:`${name}｜已標為${action.label}，已移至歷史訊息`});
    }else if(n.requestStatus==="DONE"){
     // 復原: back to its earlier status, pinned again in 最新消息.
     setItems(list=>list.filter(i=>i.id!==n.id));setRequests(list=>sortOpenRequests([...list.filter(i=>i.id!==n.id),saved]));setRequestCount(c=>c+1);setCount(c=>c+1);
     setExpanded(e=>e===n.id?null:e);setFeedback(`${name}｜已復原為${REQUEST_STATUS_TEXT[action.to]}${handled?"，已移回最新消息":""}`);
    }else{setRequests(list=>sortOpenRequests(list.map(i=>i.id===n.id?saved:i)));setFeedback(action.to==="IN_PROGRESS"?"已開始處理":"已改回待處理");}
   }
  }catch{if(mounted.current){setRowError({[n.id]:"儲存結果未確認，請重試核對"});setFeedback("儲存結果未確認，請重試核對");}}
  finally{busy.current=false;if(mounted.current){setPending(null);void load();}}
 }
 async function markAll() {
  if(busy.current||!canHandle||!markAllNotices)return;
  busy.current=true;generation.current++;reader.clear();setPending("all");setError("");setUndo(null);setFeedback('');
  let failure="",reloadOnNewPage=false;
  try {
   const r=await markAllNotices({storeId});
   if(!mounted.current)return;
   if(!r.success)failure=r.error;
   else if(r.storeId===storeId){setUndo(null);if(!handled){setItems([]);if(offset!==0){reloadOnNewPage=true;setOffset(0);}setExpanded(null);}setCount(c=>Math.max(0,c-r.count));setFeedback(handled?'已全部標為已讀':'已移至歷史訊息');}
  }catch{failure="儲存結果未確認，請重試核對";}
  finally{busy.current=false;if(mounted.current){setPending(null);reader.clear();if(!reloadOnNewPage)await load();if(failure&&mounted.current)setError(failure);}}
 }
 useEffect(()=>{if(!undo)return;const timer=setTimeout(()=>setUndo(null),7000);return()=>clearTimeout(timer);},[undo]);
 useEffect(()=>{if(!requestUndo)return;const timer=setTimeout(()=>setRequestUndo(null),10000);return()=>clearTimeout(timer);},[requestUndo]);
 useEffect(()=>{if(!feedback)return;const timer=setTimeout(()=>setFeedback(''),5000);return()=>clearTimeout(timer);},[feedback]);
 function renderRow(n:StoreNoticeItem,pinned:boolean){
  const request=n.kind==="REQUEST"&&!!n.requestStatus,split=splitNoticeName(n.customerName);
  return <div key={n.id} className="admin-striped-row border-b border-earth-100 text-sm">
      <div className="flex items-center gap-1 px-2 py-1">
       <button type="button" className={`${rosterStatusButtonClassName} ${n.handledAt?"text-primary-700":"text-earth-400"}`} disabled={!canHandle||!!pending} aria-label={`${n.handledAt?"標為未讀":"標為已讀"}：${n.customerName}`} aria-pressed={!!n.handledAt} onClick={()=>void toggle(n)}><svg className="h-5 w-5" viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="8.8" stroke="currentColor" strokeWidth={n.handledAt?2.4:1.8}/></svg></button>
       <button className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left" aria-expanded={expanded===n.id} onClick={()=>setExpanded(expanded===n.id?null:n.id)}><span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2"><strong className="break-words text-earth-900">{request?split.name:n.customerName}</strong>{!pinned&&<span className="text-primary-700">{labels[n.kind]??STORE_NOTICE_LABELS[n.kind]}</span>}{request&&<span className={`rounded px-1.5 ${REQUEST_STATUS_CLASS[n.requestStatus!]}`}>{requestStatusText(n)}</span>}{pinned&&isStaleRequest(n)&&<span className="text-amber-800">超過 {STALE_REQUEST_HOURS} 小時</span>}{<span className="text-earth-600">{noticeTime(n.publishedAt??n.createdAt)}</span>}{n.affectedCount>1&&<span className="text-earth-500">{n.affectedCount} 人</span>}</span>
        {request&&split.detail&&<span className="block break-words font-normal text-earth-800">{split.detail}</span>}{n.kind==='RECEIVABLE'&&n.amountDue!==undefined&&<span className="block text-earth-600">尚欠 NT$ {n.amountDue.toLocaleString('zh-TW')}</span>}{!compactNotice(n)&&<span className="block break-words text-earth-600">{n.previousStartsAt?`${noticeTime(n.previousStartsAt)} → `:""}{noticeTime(n.startsAt)}{n.coachName&&<>・{n.previousCoachName&&n.previousCoachName!==n.coachName?`${n.previousCoachName} → `:""}{n.coachName}</>}</span>}
       </span><svg className={`h-5 w-5 shrink-0 text-earth-500 ${expanded===n.id?"rotate-180":""}`} viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M5 7.5l5 5 5-5" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"/></svg></button>
      </div>
      {rowError[n.id]&&<p role="alert" className="px-3 pb-2 text-red-700">{rowError[n.id]}</p>}
      {expanded===n.id&&<div className="space-y-1 bg-earth-50 px-4 py-2 pl-14 text-earth-600">{!compactNotice(n)&&<><p>{n.courseName}</p><p>異動：{noticeTime(n.publishedAt??n.createdAt)}</p></>}{n.kind==='RECEIVABLE'&&<p>訊息到期隱藏後，欠款仍保留在收款紀錄。</p>}{n.handledAt&&<p>{n.handledByName}・{noticeTime(n.handledAt)} 已讀</p>}{n.kind==="REQUEST"&&n.requestStatus&&<div className="space-y-1">
        {n.requestStatus!=="DONE"&&n.requestEvidence&&<p className="rounded-lg border border-primary-200 bg-white px-3 py-2 text-earth-800"><strong className="text-primary-800">建議結案</strong>　{n.requestEvidence}</p>}
        {setRequestStatus&&canHandle&&<div className="flex flex-wrap gap-2">{requestActions(n).map(a=><button key={a.label} type="button" disabled={!!pending} className="min-h-11 rounded-lg border border-primary-300 bg-white px-3 font-semibold text-primary-800 disabled:opacity-40" onClick={()=>void changeRequestStatus(n,a)}>{a.label}</button>)}</div>}
        {!!n.requestHistory?.length&&<div><p className="font-semibold text-earth-700">處理歷程</p><ul className="space-y-0.5">{n.requestHistory.map(h=><li key={h.at+h.text} className="break-words">{noticeTime(h.at)}　{h.text}</li>)}</ul></div>}
       </div>}{n.kind==="REQUEST"&&!n.targetId&&<p>尚未綁定會員，請在 LINE 官方帳號與顧客聯繫確認。</p>}{compactNotice(n)&&!n.canViewCourse&&!(n.kind==="REQUEST"&&!n.targetId)&&<p>{n.kind==="PAYMENT"||n.kind==="RECEIVABLE"?"需要付款管理權限":n.kind==="REMINDER"||n.kind==="DIGEST"?"需要門市查閱權限":"需要顧客查閱權限"}</p>}{!!n.details&&typeof n.details==="object"&&"students" in n.details&&Array.isArray(n.details.students)&&<p className="break-words">{n.details.students.filter(s=>typeof s==="string").join("、")}</p>}{n.canViewCourse&&onViewTarget&&<button type="button" className="min-h-11 px-2 font-semibold text-primary-700 underline" onClick={()=>{if(typeof closeOnViewTarget==='function'?closeOnViewTarget(n):closeOnViewTarget){skipTargetCloseRead.current=true;setOpen(false);}onViewTarget(n,canHandle);}}>{n.kind==='RECEIVABLE'?"查看收款":n.kind==='PAYMENT'?"查看待核帳":n.kind==='SUPPORT'&&n.targetId?"查看預約":n.kind==='REQUEST'?"查看顧客":n.kind==='LEAD'||n.kind==='SUPPORT'||n.kind==='VIP'?"查看顧客需求":n.kind==='DIGEST'?"查看門市":targetLabel}</button>}</div>}
     </div>;
 }
 if(!enabled)return null;
 return <>
  <button type="button" title={NOTICE_TITLE} className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-primary-800 hover:bg-earth-50" aria-label={countKnown?`${NOTICE_TITLE}，${count} 筆未讀`:NOTICE_TITLE} aria-expanded={open} onClick={()=>{if(open)void load();else setOpen(true);if(sound)armAudio();}}>
   <span className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center" aria-hidden="true"><DigitalManagerIcon/>
   {count>0&&<span className="absolute -right-1 -top-1 rounded-full bg-amber-600 px-1.5 text-sm text-white">{count>99?"99+":count}</span>}</span>
  </button>
  {open&&createPortal(<RightSheet useDashboardHost={false} open compact fixedHeight width={560} labelledById={heading} onClose={()=>setOpen(false)}>
   <div className="flex h-full min-h-0 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-earth-200 px-3"><h2 id={heading} className="min-w-0 flex-1 text-base font-semibold text-primary-900">{NOTICE_TITLE}</h2><label className="flex min-h-11 items-center gap-2 text-sm">提示音<NotificationSwitch aria-label="此裝置提示音" checked={sound} onChange={e=>{const s=e.target.checked;setSound(s);soundRef.current=s;try{localStorage.setItem(soundKey,s?"on":"off");}catch{}if(s)armAudio();}}/></label><button className="min-h-11 min-w-11 text-xl" aria-label="關閉通知" onClick={()=>setOpen(false)}>×</button></div>
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-earth-200 px-3"><div role="tablist" aria-label="訊息時間" className="flex">
     {[false,true].map(h=><button key={String(h)} role="tab" aria-selected={handled===h} disabled={!!pending} className={`min-h-11 border-b-2 px-3 text-sm ${handled===h?"border-primary-700 font-semibold text-primary-800":"border-transparent text-earth-600"}`} onClick={()=>{if(h===handled)return;generation.current++;setItems([]);setLoading(true);setError("");setRowError({});setUndo(null);setHandled(h);setOffset(0);setExpanded(null);}}>{h?"歷史訊息":"最新消息"}</button>)}
    </div>{markAllNotices&&canHandle&&<button type="button" disabled={loading||!!pending||count===0} className="ml-auto min-h-11 px-2 text-sm font-semibold text-primary-700 disabled:opacity-40" onClick={()=>void markAll()}>{pending==="all"?"處理中…":"全部標為已讀"}</button>}</div>
    <p className="shrink-0 border-b border-earth-100 px-3 py-1 text-sm text-earth-500">{setRequestStatus?REQUEST_NOTICE_TEXT:NOTICE_RETENTION_TEXT}</p>
    <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
     {error&&<div role="alert" className="flex items-center justify-between px-3 py-2 text-sm text-red-700">{error}<button className="min-h-11 px-2" onClick={()=>void load()}>重試</button></div>}
     {!handled&&requests.length>0&&<section aria-labelledby={requestHeading} className="border-b-4 border-earth-100">
      <h3 id={requestHeading} className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">顧客需求<span className="rounded-full bg-amber-600 px-2 text-white">待處理 {requestCount}</span></h3>
      {requests.map(n=>renderRow(n,true))}
      {requestCount>requests.length&&<p className="px-3 py-2 text-sm text-earth-500">另有 {requestCount-requests.length} 筆，結案後依序顯示</p>}
     </section>}
     {!handled&&requests.length>0&&(items.length>0||loading)&&<h3 className="px-3 pt-2 text-sm font-semibold text-earth-600">一般通知</h3>}
     {loading&&!items.length&&<p className="p-3 text-sm text-earth-500" role="status">讀取中…</p>}
     {!loading&&!items.length&&!error&&<p className="p-3 text-sm text-earth-500">{handled?"尚無歷史訊息":requests.length?"目前沒有其他通知":"目前沒有最新消息"}</p>}
     {items.map(n=>renderRow(n,false))}
     {(offset>0||more)&&<div className="flex justify-between p-2"><button disabled={offset===0||!!pending} className="min-h-11 px-3 disabled:opacity-30" onClick={()=>setOffset(v=>Math.max(0,v-50))}>上一頁</button><button disabled={!more||!!pending} className="min-h-11 px-3 disabled:opacity-30" onClick={()=>setOffset(v=>v+50)}>下一頁</button></div>}
    </div>
    {pending&&pending!=='all'?<p role="status" className="shrink-0 border-t border-earth-200 px-3 py-2 text-sm text-earth-600">儲存中…</p>:requestUndo?<div role="status" className="flex shrink-0 items-center justify-between gap-2 border-t border-earth-200 px-3 text-sm text-primary-800"><span className="min-w-0 break-words py-2">{requestUndo.text}</span><button disabled={!!pending} className="min-h-11 shrink-0 px-3 font-semibold text-primary-700" onClick={()=>{const u=requestUndo.item;void changeRequestStatus(u,{to:u.requestRestoreTo??"PENDING",label:"復原"});}}>復原</button></div>:undo?<div role="status" className="flex shrink-0 items-center justify-between border-t border-earth-200 px-3 text-sm">{handled?'已讀':'已移至歷史訊息'}<button disabled={!!pending} className="min-h-11 px-3 font-semibold text-primary-700" onClick={()=>void toggle(undo)}>復原</button></div>:feedback?<p role="status" className="shrink-0 border-t border-earth-200 px-3 py-2 text-sm text-primary-800">{feedback}</p>:null}
   </div>
  </RightSheet>,document.body)}

 </>;
}

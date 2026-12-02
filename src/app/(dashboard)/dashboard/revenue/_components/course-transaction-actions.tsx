"use client";
import {publishMusicFinanceChange} from "@/lib/music-finance-sync";
import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ModalPanel } from "@/components/admin/modal-panel";
import { refundCoursePurchase } from "@/server/actions/course-refund";
import { editCoursePurchase, voidCoursePurchase } from "@/server/actions/course-purchase-correction";
import { confirmCoursePurchase } from "@/server/actions/course-portal";
import { COURSE_REFUND_METHOD_LABELS, courseRefundReference } from "@/lib/course-refund-display";
import { COURSE_PAYMENT_LABELS } from "@/lib/course-checkout";
import { musicPurchasedQuantity } from "@/lib/music-purchase-display";
export type CourseTransactionDetail = {
  revision?:number;
  musicTermSizes?: number[];
  tuitionDue?:number;tuitionReceipts?:{id:string;amount:number;date:string;method:string;lastFour:string|null}[];
  paymentMethod?: string | null; transferLastFour?: string | null; listPrice?: number | null;
  note: string; revenueStaffId: string | null; voidReason: string | null;
  id: string; name: string; customerName: string; status: string; price: number;
  points: number; remaining: number | null; reserved: number; attended: number;
  usedQuota: number;
  unit: string; expiresAt: string | null; transferLastFive: string;
  refunds: { amount: number; reason: string; date: string; method: string }[];
};
export type CourseTransactionSource={compactVoid?:boolean;restoreService?:boolean;allocationLabel?:string;refundAllocation?:(amount:number)=>string;cardBased:boolean;quotaVisible?:boolean;unitLabel:string;maxReason?:number;edit?:(input:unknown)=>Promise<{success:boolean;error?:string;syncWarning?:boolean;uncertain?:boolean}>;void?:(input:unknown)=>Promise<{success:boolean;error?:string;syncWarning?:boolean;uncertain?:boolean}>;confirm?:(input:unknown)=>Promise<{success:boolean;error?:string;syncWarning?:boolean}>;refund?:(input:unknown)=>Promise<{success:boolean;error?:string;syncWarning?:boolean}>};
export function CourseTransactionActions({ source,quiet=false, initialOpen=false, closeLabel="關閉", onClosed, onUpdated, order, allocationSummary, canRefund, canConfirm, canEdit, canVoid, staffOptions }: {
  source?:CourseTransactionSource;closeLabel?: string;
  initialOpen?:boolean;onClosed?:()=>void;onUpdated?:()=>void;quiet?:boolean; canEdit: boolean; canVoid: boolean; staffOptions: {id:string;name:string}[];
  order: CourseTransactionDetail; allocationSummary: string; canRefund: boolean; canConfirm: boolean;
}) {
  const title = useId(); const router = useRouter();
  const [open, setOpen] = useState(initialOpen); const [mode, setMode] = useState<"detail" | "refund" | "edit" | "void">("detail");
  const [correctedReceipt,setCorrectedReceipt]=useState("");
  const [correctedPrice,setCorrectedPrice]=useState(String(order.price));
  const [note, setNote] = useState(order.note); const [staffId, setStaffId] = useState(order.revenueStaffId ?? "");
  const [reason, setReason] = useState(""); const [requestKey, setRequestKey] = useState(()=>crypto.randomUUID());
  const voidLabel=source?.restoreService?"作廢收款並恢復待服務":"作廢交易";
  const simpleVoid=!!source?.compactVoid&&mode==="void";
  const frozen=useRef<{action:string;payload:unknown}|null>(null);
  const [uncertain,setUncertain]=useState(false);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"" | "CASH" | "BANK_TRANSFER" | "CARD" | "OTHER">("");
  const [giftQuota, setGiftQuota] = useState("0");
  const [message, setMessage] = useState("");const [messageFailed,setMessageFailed]=useState(false); const [pending, start] = useTransition();
  const unit = source?.unitLabel??(order.unit === "SESSION" ? "堂" : "點");
  const cardBased=source?source.cardBased:true;
  const refunded = order.refunds.reduce((sum,r)=>sum+r.amount,0);
  const maximum = Math.max(0,order.price-refunded);
  const methods = COURSE_REFUND_METHOD_LABELS;
  const blocked = order.reserved > 0 ? "仍有預約占用，請先處理相關預約；這裡不會自動取消。"
    : cardBased&&order.remaining === null ? "尚未發卡，不能登錄方案退款。"
    : maximum <= 0 ? "此購買沒有尚可退款金額。" : null;
  const amountValid = amount.trim() !== "" && Number.isSafeInteger(Number(amount)) && Number(amount)>0 && Number(amount)<=maximum;
  const reference = giftQuota.trim() ? courseRefundReference(order.price,order.points,order.remaining??0,Number(giftQuota)) : null;
  const correctedPriceValid=correctedPrice.trim()!==""&&Number.isSafeInteger(Number(correctedPrice))&&Number(correctedPrice)>=0;
  const amountCorrectionBlocked=mode==="edit"&&!source&&order.status==="CONFIRMED"&&(!correctedPriceValid||Number(correctedPrice)!==order.price&&(order.tuitionReceipts?.length??0)>1&&!correctedReceipt);
  function submit(action: "refund" | "confirm" | "edit" | "void") {
    if (pending || action==="edit"&&amountCorrectionBlocked) return;
    const monetaryEdit=action==="edit"&&!source&&Number(correctedPrice)!==order.price;
    setMessage("");setMessageFailed(false); start(async () => {
      try {
        const payload=action==='refund'?{purchaseId:order.id,reason,requestKey,amount:Number(amount),method,expectedRemaining:order.remaining,expectedRefundedAmount:refunded}:action==='edit'?{purchaseId:order.id,requestKey,reason,note,revenueStaffId:staffId||null,expectedRevision:order.revision,...(monetaryEdit?{price:Number(correctedPrice),expectedPrice:order.price,...(correctedReceipt?{receiptId:correctedReceipt}:{})}:{})}:action==='void'?{purchaseId:order.id,requestKey,reason,expectedRevision:order.revision}:{purchaseId:order.id,requestKey};
        const writer=source?source[action]:null;
        if(source&&!writer){setMessage('目前沒有這項操作權限');return;}
        if(source&&frozen.current&&frozen.current.action!==action){setMessage('前次操作尚未確認，請先用原內容重試');return;}
        if((source||monetaryEdit)&&!frozen.current)frozen.current={action,payload};
        const result = writer?await writer(frozen.current!.payload):action === "refund" ? await refundCoursePurchase({ purchaseId: order.id, reason, requestKey, amount:Number(amount), method, expectedRemaining:order.remaining, expectedRefundedAmount:refunded })
          : action === "void" ? await voidCoursePurchase({ purchaseId: order.id, reason })
          : action === "edit" ? await editCoursePurchase(frozen.current?.payload??payload)
          : await confirmCoursePurchase({ purchaseId: order.id });
        if (!result.success) {setMessageFailed(true); const unknown="uncertain" in result&&result.uncertain===true;setUncertain(unknown);if(!unknown)frozen.current=null;setMessage(result.error??"操作失敗");return; }
        frozen.current=null;setUncertain(false);
        if("syncWarning" in result&&result.syncWarning){setMessage("已儲存，畫面待同步；請重新整理核對。");return;}
        setMessage(action === "refund" ? cardBased?"退款已登錄，方案已停用。":"退款已登錄。" : action === "void" ? source?.restoreService?"收款已作廢，請核對更新後的服務狀態。":"交易已作廢，額度與收款紀錄已沖銷。" : action === "edit" ? "已儲存交易更正。" : "已核帳並發卡。"); setMode("detail"); if(monetaryEdit&&!source){setOpen(false);onClosed?.();} publishMusicFinanceChange(); onUpdated?.(); router.refresh();
      } catch {setMessageFailed(true); if(source||monetaryEdit)setUncertain(true);setMessage("送出失敗，已保留內容；請稍後重試。"); }
    });
  }
  const btn = "min-h-11 whitespace-nowrap rounded-lg border border-earth-200 px-3 py-2 text-sm disabled:opacity-50";
  return <>
    {!initialOpen&&<button className={quiet?"min-h-11 whitespace-nowrap px-3 text-sm text-primary-700 hover:underline":btn} aria-label={`查看 ${order.customerName} 的 ${order.name} 交易`} onClick={() => { setOpen(true); setMode("detail"); setMessage(""); setReason(""); setNote(order.note); setStaffId(order.revenueStaffId ?? ""); setRequestKey(crypto.randomUUID()); }}>{order.status === "PENDING" && canConfirm ? "查看／核帳" : "查看明細"}</button>}
    {open && <ModalPanel width={simpleVoid?520:920} pending={pending||uncertain} open onClose={() => { if (!pending&&!uncertain) {setOpen(false);onClosed?.();} }} labelledById={title}>
      <header className="flex flex-wrap items-center justify-between gap-2 border-b p-4"><h2 id={title} className="font-semibold">{simpleVoid?voidLabel:"交易詳情"}</h2><button disabled={pending||uncertain} className={btn} onClick={() => {setOpen(false);onClosed?.();}}>{closeLabel}</button></header>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        <h3 className="font-semibold">{order.customerName}・{order.name}</h3>
        {simpleVoid&&<p className="text-sm font-medium">{order.status==='PENDING'?'待核帳金額':'原實收'} NT$ {order.price.toLocaleString()} · {source?.restoreService?'服務收款':order.remaining===null?'尚未發卡':`剩餘 ${order.remaining} ${unit}`}</p>}
        {musicPurchasedQuantity(order.musicTermSizes)&&<p className="text-sm">{musicPurchasedQuantity(order.musicTermSizes)}</p>}
        <details hidden={simpleVoid} key={mode} open={mode === "detail"} className="text-sm"><summary className="min-h-11 cursor-pointer py-2">原交易明細</summary>
        <dl className="grid grid-cols-2 gap-2 text-sm"><dt>{order.status === "PENDING" ? "待核帳金額" : order.tuitionDue!==undefined?"累計實收":"原實付金額"}</dt><dd>NT$ {order.price.toLocaleString()}</dd>{(!source||source.allocationLabel)&&allocationSummary&&<><dt>{source?.allocationLabel??"店家／開發人分配"}</dt><dd>{allocationSummary}</dd></>}{cardBased&&source?.quotaVisible!==false&&<><dt>原購買額度</dt><dd>{order.points} {unit}</dd><dt>剩餘／占用</dt><dd>{order.remaining ?? "尚未發卡"} / {order.reserved} {unit}</dd><dt>方案期限</dt><dd>{order.expiresAt ?? "核帳後起算"}</dd></>}<dt>{order.tuitionDue!==undefined?"首筆付款方式":"付款方式"}</dt><dd>{order.tuitionDue!==undefined&&!order.tuitionReceipts?.length?"未付款":COURSE_PAYMENT_LABELS[order.tuitionReceipts?.[0]?.method??order.paymentMethod??"BANK_TRANSFER"]??"其他"}</dd>{order.transferLastFour?<><dt>轉帳後四碼</dt><dd>{order.transferLastFour}</dd></>:order.transferLastFive?<><dt>匯款後五碼</dt><dd>{order.transferLastFive}</dd></>:null}</dl>
        {order.tuitionDue!==undefined&&<><p>應收 NT$ {order.tuitionDue.toLocaleString()} · 未收 NT$ {(order.status==="CONFIRMED"?order.tuitionDue-order.price:0).toLocaleString()}</p><div className="overflow-x-auto"><table data-striped-list className="w-full text-left text-sm"><caption className="text-left">付款紀錄</caption><thead><tr><th className="p-2">日期</th><th>金額</th><th>方式</th><th>後四碼</th></tr></thead><tbody>{order.tuitionReceipts?.map(r=><tr key={r.id} className="border-t"><td className="px-2 py-1">{r.date}</td><td>{r.amount.toLocaleString()}</td><td>{COURSE_PAYMENT_LABELS[r.method]}</td><td>{r.lastFour??"—"}</td></tr>)}</tbody></table></div></>}
        {order.note && <details className="text-sm"><summary className="min-h-11 cursor-pointer py-2">交易備註</summary><p className="whitespace-pre-wrap break-words">{order.note}</p></details>}
        {order.voidReason && <p className="text-sm">作廢原因：{order.voidReason}</p>}
        {order.refunds.map((refund, i) => <section className="rounded border border-earth-200 p-3 text-sm" key={i}><p>{refund.date} 登錄退款 NT$ {refund.amount.toLocaleString()} · {methods[refund.method]??"其他非現金"}</p><p>原因：{refund.reason}</p></section>)}
        </details>
        {mode === "refund" && <><h3 className="font-semibold">登錄退款</h3>
          <p className="text-sm">已退款 NT$ {refunded.toLocaleString()} · 尚可退款 NT$ {maximum.toLocaleString()}</p>

          <label className="block text-sm">退款金額（元）<input type="number" inputMode="numeric" min="1" max={maximum} step="1" disabled={pending||uncertain} value={amount} onChange={e=>setAmount(e.target.value)} className="mt-1 min-h-11 w-full rounded border p-2"/></label>
          {amount.trim()&&!amountValid&&<p role="alert" className="text-sm text-red-700">請輸入大於零且不超過 NT$ {maximum.toLocaleString()} 的整數金額。</p>}
          <label className="block text-sm">退款方式<select disabled={pending||uncertain} value={method} onChange={e=>setMethod(e.target.value as typeof method)} className="mt-1 min-h-11 w-full rounded border p-2"><option value="">請選擇</option>{Object.entries(methods).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
          <label className="block text-sm">退款原因<textarea className="mt-1 min-h-24 w-full rounded border p-2" disabled={pending||uncertain} value={reason} onChange={e=>setReason(e.target.value)} maxLength={source?.maxReason??1000}/></label>
          {cardBased&&<details className="rounded border p-3 text-sm"><summary className="min-h-11 cursor-pointer py-2">退款試算（選用）</summary><label>剩餘額度內的贈送部分（僅供試算，請核對紀錄）<input type="number" min="0" max={order.remaining??0} value={giftQuota} onChange={e=>setGiftQuota(e.target.value)} className="my-2 min-h-11 w-full rounded border p-2"/></label><p>贈送額度不折算現金。以原購買 {order.points} {unit} 為付費額度，參考：{reference===null?"請核對額度":`NT$ ${reference.toLocaleString("zh-TW",{maximumFractionDigits:2})}`}。此試算不會自動填入退款金額；若原購買額度含贈送，請依原紀錄另行核對。</p></details>}
          <p className="rounded border border-gold-300 bg-gold-50 p-3 text-sm">登錄退款 NT$ {amountValid?Number(amount).toLocaleString():"—"}{cardBased?`，並收回全部剩餘 ${order.remaining??0} ${unit}、停用方案。`:"。"}歷史紀錄保留。</p>
          {amountValid&&source?.refundAllocation&&<p role="status" className="rounded border border-earth-200 p-3 text-sm">退款後分配：{source.refundAllocation(Number(amount))}</p>}
          <p className="text-sm">系統不會自動轉帳或退刷。{method === "CASH" && "現金退款計入今日支出，需先開啟現金抽屜。"}</p>
          {blocked&&<p role="alert" className="text-red-700">{blocked}</p>}
          </>}
        {mode === "edit" && <><h3 className="font-semibold">更正交易</h3>{!source&&canVoid&&order.status==="CONFIRMED"&&<label className="block text-sm">累計實收金額<input type="number" min="0" step="1" className="mt-1 min-h-11 w-full rounded border p-2" disabled={pending||uncertain} value={correctedPrice} onChange={e=>setCorrectedPrice(e.target.value)}/><span className="text-earth-600">儲存後同步重算營收、拆帳與月結。</span>{(order.tuitionReceipts?.length??0)>1&&<span className="mt-2 block">更正的收款<select className="mt-1 min-h-11 w-full rounded border p-2" disabled={pending||uncertain} value={correctedReceipt} onChange={e=>setCorrectedReceipt(e.target.value)}><option value="">請選擇</option>{order.tuitionReceipts?.map(r=><option key={r.id} value={r.id}>{r.date} · NT$ {r.amount.toLocaleString()}</option>)}</select></span>}</label>}<label className="block text-sm">交易備註<textarea className="mt-1 min-h-24 w-full rounded border p-2" disabled={pending||uncertain} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500}/></label><label className="block text-sm">歸屬人員<select className="min-h-11 w-full rounded border p-2" disabled={pending||uncertain} value={staffId} onChange={(e) => setStaffId(e.target.value)}><option value="">未指定</option>{order.revenueStaffId&&!staffOptions.some(s=>s.id===order.revenueStaffId)&&<option value={order.revenueStaffId}>原歸屬人員（保留）</option>}{staffOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label></>}
        {mode === "void" && (simpleVoid?<p className="text-sm text-earth-600">{source?.restoreService?"作廢本筆收款並恢復待服務，保留原交易及其他有效收款；已取消的預約維持取消。":"收回未使用次數並沖銷原交易，保留作廢紀錄。"}</p>:<><h3 className="font-semibold">作廢交易</h3><p className="text-sm">方案須無預約及額度異動。作廢會收回額度、沖銷原收款並保留紀錄。實際退還款項請使用「登錄退款」。</p></>)}
        {(mode === "void" || mode === "edit") && <label className="block text-sm">{mode === "void" ? "作廢原因（選填）" : "更正原因（必填）"}<textarea rows={simpleVoid?2:undefined} className={`mt-1 ${simpleVoid?"min-h-20":"min-h-24"} w-full rounded border p-2`} disabled={pending||uncertain} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500}/></label>}
        {uncertain&&<p role="alert" className="text-sm">結果尚未確認；內容已保留，請以相同內容重試。</p>}
        {message && <p role={source?.compactVoid&&messageFailed?"alert":"status"} className={`text-sm ${source?.compactVoid&&messageFailed?"text-red-700":"text-primary-700"}`}>{message}</p>}
      </div>
      <footer className="flex flex-wrap gap-2 border-t bg-white p-4">
        {mode !== "detail" ? <><button disabled={pending||uncertain} className={btn} onClick={() => setMode("detail")}>返回</button><button disabled={pending || amountCorrectionBlocked || (mode === "refund" && (!!blocked || !amountValid || !method)) || (mode !== "void" && !reason.trim())} className={btn} onClick={() => submit(mode === "refund" ? "refund" : mode === "void" ? "void" : "edit")}>{pending ? "處理中…" : mode === "refund" ? cardBased?"登錄退款並停用方案":"登錄退款" : mode === "void" ? source?.restoreService?voidLabel:"確認作廢" : "儲存更正"}</button></> : <>
          {order.status === "PENDING" && canConfirm && <button className={btn} disabled={pending} onClick={() => submit("confirm")}>{pending ? "處理中…" : "確認核帳並發卡"}</button>}
          {["PENDING", "CONFIRMED"].includes(order.status) && canEdit && <button className={btn} onClick={() => { setMessage(""); setReason(""); setRequestKey(crypto.randomUUID());setCorrectedReceipt("");setCorrectedPrice(String(order.price));setMode("edit"); }}>更正</button>}
          {["PENDING", "CONFIRMED"].includes(order.status) && canVoid && <button className={btn} onClick={() => { setMessage(""); setReason(""); setRequestKey(crypto.randomUUID());setMode("void"); }}>{voidLabel}</button>}
          {["CONFIRMED","REFUNDED"].includes(order.status) && maximum>0 && canRefund && <button className={btn} onClick={() => { setMessage(""); setAmount(""); setMethod(""); setReason(""); setRequestKey(crypto.randomUUID()); setMode("refund"); }}>登錄退款</button>}
        </>}
      </footer>
    </ModalPanel>}
  </>;
}

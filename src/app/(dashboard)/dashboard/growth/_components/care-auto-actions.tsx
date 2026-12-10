"use client";
import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ModalPanel } from "@/components/admin/modal-panel";
import { CARE_AUTOMATION_DAILY_STORE_CAP, CARE_AUTOMATION_KIND_LABELS, type CareAutomationKind } from "@/lib/care-automation";
import { dismissCareAutomationAction, sendCareAutomationAction } from "@/server/actions/care-automation";

/** E6-B：顧客經營列上的「回店關懷待確認」。送出前伺服器會逐位重新檢查，畫面只顯示伺服器回傳的結果。 */
export type AutoCareOffer = { storeId: string; kind: CareAutomationKind; episodeKey: string; preview: string; blocked: string | null };
type Outcome = { status: "SENT" | "SKIPPED" | "FAILED"; reason: string | null };
const button = "inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-medium disabled:opacity-50";

export function outcomeText(outcome: Outcome) {
  return outcome.status === "SENT" ? "已送出關懷訊息" : outcome.status === "FAILED" ? `未確定送達：${outcome.reason ?? "發送失敗"}（不自動重送）` : `未送出：${outcome.reason ?? "條件不符"}`;
}

export function AutoCareLine({ offer, outcome }: { offer: AutoCareOffer; outcome?: Outcome | null }) {
  if (outcome) return <p role="status" className={`text-xs leading-5 ${outcome.status === "SENT" ? "text-primary-700" : "text-amber-800"}`}>{CARE_AUTOMATION_KIND_LABELS[offer.kind]}：{outcomeText(outcome)}</p>;
  return <p className="text-xs leading-5 text-primary-800">{CARE_AUTOMATION_KIND_LABELS[offer.kind]}待確認{offer.blocked ? `・暫不可送：${offer.blocked}` : ""}</p>;
}

export function AutoCareRowButton({ customerId, name, offer, onOutcome }: { customerId: string; name: string; offer: AutoCareOffer; onOutcome: (outcome: Outcome | null) => void }) {
  const router = useRouter();
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const lock = useRef(false);
  const target = { customerId, kind: offer.kind, episodeKey: offer.episodeKey };
  function run(action: "send" | "dismiss") {
    if (lock.current) return;
    lock.current = true; setError(null);
    start(async () => {
      try {
        if (action === "send") {
          const result = await sendCareAutomationAction({ storeId: offer.storeId, targets: [target] });
          if (!result.success) { setError(result.error); return; }
          const outcome = result.data.outcomes[0];
          onOutcome(outcome ? { status: outcome.status, reason: outcome.reason } : { status: "SKIPPED", reason: "未處理" });
        } else {
          const result = await dismissCareAutomationAction({ storeId: offer.storeId, target });
          if (!result.success) { setError(result.error); return; }
          onOutcome({ status: "SKIPPED", reason: "已標記不需要" });
        }
        setOpen(false);
        router.refresh();
      } catch { setError("操作失敗，請重新整理後確認狀態；系統不會重複送出同一則關懷。"); }
      finally { lock.current = false; }
    });
  }
  return <>
    <button type="button" onClick={() => setOpen(true)} className={`${button} border border-primary-300 text-primary-800 hover:bg-primary-50`}>確認關懷</button>
    <ModalPanel open={open} onClose={() => { if (!pending) setOpen(false); }} labelledById={titleId} pending={pending} width={520}>
      <div className="space-y-4 p-5">
        <header className="flex items-center justify-between gap-3"><h2 id={titleId} className="font-semibold text-primary-900">{name} · {CARE_AUTOMATION_KIND_LABELS[offer.kind]}</h2><button type="button" className={button} disabled={pending} onClick={() => setOpen(false)}>關閉</button></header>
        <div className="rounded-xl bg-[#e5ece8] p-3"><p className="whitespace-pre-wrap break-words rounded-xl bg-white p-4 text-sm leading-7 text-earth-800">{offer.preview}</p></div>
        <p className="text-xs leading-5 text-earth-600">以本店 LINE 送出，附「不再接收此類訊息」。送出前會再檢查同意、停收、預約、真人客服與發送上限；不符合就不送。</p>
        {offer.blocked && <p className="text-sm text-amber-800">目前暫不可送：{offer.blocked}</p>}
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <footer className="flex flex-wrap justify-end gap-2">
          <button type="button" className={`${button} border border-earth-200`} disabled={pending} onClick={() => run("dismiss")}>不需要</button>
          <button type="button" className={`${button} bg-primary-600 text-white hover:bg-primary-700`} disabled={pending || !!offer.blocked} onClick={() => run("send")}>{pending ? "處理中…" : "送出"}</button>
        </footer>
      </div>
    </ModalPanel>
  </>;
}

/** 整區送出：只送目前預判可送的人，每次最多每日上限人數；逐位結果由伺服器回傳。 */
export function AutoCareBatchButton({ items, onOutcomes }: { items: { customerId: string; offer: AutoCareOffer }[]; onOutcomes: (outcomes: Record<string, Outcome>) => void }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const ready = items.filter(item => !item.offer.blocked).slice(0, CARE_AUTOMATION_DAILY_STORE_CAP);
  if (!ready.length) return null;
  return <div className="flex flex-wrap items-center gap-2">
    {message && <span role="status" className="text-xs text-earth-600">{message}</span>}
    <button type="button" disabled={pending} className={`${button} border border-primary-300 text-primary-800 hover:bg-primary-50`} onClick={() => {
      if (!window.confirm(`確認以本店 LINE 送出 ${ready.length} 則關懷訊息？送出前會逐位重新檢查。`)) return;
      start(async () => {
        try {
          const result = await sendCareAutomationAction({ storeId: ready[0].offer.storeId, targets: ready.map(item => ({ customerId: item.customerId, kind: item.offer.kind, episodeKey: item.offer.episodeKey })) });
          if (!result.success) { setMessage(result.error); return; }
          onOutcomes(Object.fromEntries(result.data.outcomes.map(o => [o.customerId, { status: o.status, reason: o.reason }])));
          const sent = result.data.outcomes.filter(o => o.status === "SENT").length;
          setMessage(`已送出 ${sent} 則，未送出 ${result.data.outcomes.length - sent} 則`);
          router.refresh();
        } catch { setMessage("操作失敗，請重新整理後確認狀態；系統不會重複送出同一則關懷。"); }
      });
    }}>{pending ? "送出中…" : `全部送出（${ready.length}）`}</button>
  </div>;
}

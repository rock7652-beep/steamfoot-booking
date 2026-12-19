"use client";
import { createContext, useContext, useState } from "react";
import { CareSection, type AutoCareItemStatus, type CareItem } from "./care-section";
import { DashboardLink as Link } from "@/components/dashboard-link";
import { careDisposition, listOncePerCustomer, type CareActivity, type CareReason } from "@/lib/customer-care-lifecycle";
import { useRetainedState, retainedString } from "@/components/operations/operation-scope";

export type CareSectionData = { reason: CareReason; title: string; description: string; emptyText: string; items: CareItem[] };
const CareContext = createContext<{ today: string; items: CareItem[]; onSaved: (customerId: string, activity: CareActivity) => void } | null>(null);
export const useCareWorkspace = () => useContext(CareContext);

/** 蒸足 AI 自主關懷（#1729 2026-12-15）：頁首摘要與 AI 開關狀態（只顯示狀態，開關在提醒管理）。 */
export type AiCareSummary = { on: boolean | null; days: number; needsYou: number; cared: number; visited: number;
  /** false：AI 關懷紀錄讀取失敗，數字與 AI 狀況都無法確認（不顯示為 0）。 */
  available?: boolean };

/** AI 關懷分頁內的分組順序（同一位顧客只列一次，依紀錄上的狀況）。 */
const AI_GROUPS: { status: AutoCareItemStatus; title: string; description: string }[] = [
  { status: "needs_you", title: "需要你處理", description: "AI 關懷後顧客有需求待處理。" },
  { status: "queued", title: "待發送", description: "符合 AI 回店關懷，系統會依每日上限、發送時段與安全規則處理；實際是否送出以發送當下檢查為準。" },
  { status: "replied", title: "顧客回覆", description: "顧客已回覆，由 AI 數位管家接續。" },
  { status: "booked", title: "已預約", description: "關懷後已有預約。" },
  { status: "visited", title: "已回店", description: "關懷後已實際到店。" },
  { status: "sent", title: "已發送", description: "訊息已送出；沒有回覆紀錄不代表顧客未讀或未回。" },
  { status: "skipped", title: "略過", description: "發送前檢查未通過，不自動重送；略過不代表顧客拒收。" },
  { status: "failed", title: "發送失敗", description: "發送失敗或結果不明，為避免重複不自動重送。" },
  { status: "stopped", title: "停收", description: "顧客關懷後選擇停止接收，之後不再發送。" },
];

/** 依顧客去重（保留第一筆）。 */
const oncePerCustomer = (items: CareItem[]) => { const seen = new Set<string>(); return items.filter(i => !seen.has(i.customerId) && !!seen.add(i.customerId)); };

/** tracked：AI 關懷追蹤中、已不在提醒分區的顧客；「需要你處理」列在待關懷，其餘列在已處理。aiCare：蒸足三個工作區（需要處理／AI 關懷／顧客名單）。 */
export function CareWorkspace({ sections, history, tracked = [], today, selected, aiCare }: { sections: CareSectionData[]; history: CareItem[]; tracked?: CareItem[]; today: string; selected?: CareReason | null; aiCare?: AiCareSummary }) {
  if (aiCare) return <AiCareWorkspace sections={sections} history={history} tracked={tracked} today={today} selected={selected} aiCare={aiCare}/>;
  return <LegacyCareWorkspace sections={sections} history={history} tracked={tracked} today={today} selected={selected}/>;
}

function useCareItems(sections: CareSectionData[], today: string) {
  const [saved, setSaved] = useState<Record<string, CareActivity>>({});
  const apply = (item: CareItem) => {
    const local = saved[`${item.customerId}:${item.careReason}`];
    const serverIsCurrent = item.activity?.id === local?.id || (item.activity?.createdAt && local?.createdAt && item.activity.createdAt >= local.createdAt);
    const activity = local && !serverIsCurrent ? local : item.activity;
    const next = item.careReason && item.state !== undefined ? { ...item, activity, ...careDisposition(item.careReason, item.careYear ?? Number(today.slice(0, 4)), today, activity, item.nextBooking) } : item;
    // AI 關懷後顧客有待處理需求：一律留在待關懷（即使已有預約或已記錄關懷），與日報的「需要你處理」一致。
    return next.autoCare?.status === "needs_you" ? { ...next, state: "pending" as const } : next;
  };
  return { updated: sections.map(s => ({ ...s, items: s.items.map(apply) })), onSaved: (customerId: string, activity: CareActivity) => setSaved(previous => ({ ...previous, [`${customerId}:${activity.reason}`]: activity })) };
}

function AiCareWorkspace({ sections, history, tracked, today, selected, aiCare }: { sections: CareSectionData[]; history: CareItem[]; tracked: CareItem[]; today: string; selected?: CareReason | null; aiCare: AiCareSummary }) {
  const [stored, setTab] = useRetainedState("customer-care:ai-tab", "needs", retainedString);
  const tab = stored === "ai" || stored === "list" ? stored : "needs";
  const { updated, onSaved } = useCareItems(sections, today);
  const allItems = updated.flatMap(s => s.items);
  const withAi = oncePerCustomer([...allItems, ...tracked].filter(i => i.autoCare));
  const needs = withAi.filter(i => i.autoCare?.status === "needs_you");
  const visible = updated.filter(s => !selected || s.reason === selected);
  // 顧客名單：待處理的原因優先（保留它自己的關懷動作），同一位顧客其他已處理的原因不另列；其餘已處理者接在各分區後面。
  const pendingLists = listOncePerCustomer(visible, "pending");
  const pendingIds = new Set(pendingLists.flatMap(s => s.items.map(i => i.customerId)));
  const handledLists = listOncePerCustomer(visible.map(s => ({ ...s, items: s.items.filter(i => !pendingIds.has(i.customerId)) })), "handled");
  const listed = pendingLists.map((s, index) => ({ ...s, items: [...s.items, ...handledLists[index].items] }));
  const unavailable = aiCare.available === false;
  const value = (n: number) => unavailable ? "—" : `${n} 位`;
  const listCount = new Set([...listed.flatMap(s => s.items), ...history].map(i => i.customerId)).size;
  const tabs = [["needs", "需要處理", unavailable ? null : needs.length], ["ai", "AI 關懷", unavailable ? null : withAi.length], ["list", "顧客名單", listCount]] as const;
  return <CareContext.Provider value={{ today, items: [...allItems, ...history, ...tracked], onSaved }}>
    <section aria-label="顧客關懷摘要" className="@container rounded-xl border border-earth-200 bg-white px-4 py-3">
      <dl className="grid grid-cols-1 gap-2 @min-[30rem]:grid-cols-3">
        <div className="flex items-baseline justify-between gap-2 @min-[30rem]:block"><dt className="text-sm text-earth-600">需要你處理</dt><dd className={`text-lg font-semibold tabular-nums ${aiCare.needsYou ? "text-amber-800" : "text-earth-900"}`}>{value(aiCare.needsYou)}</dd></div>
        <div className="flex items-baseline justify-between gap-2 @min-[30rem]:block"><dt className="text-sm text-earth-600">AI 已關懷（近 {aiCare.days} 天）</dt><dd className="text-lg font-semibold tabular-nums text-earth-900">{value(aiCare.cared)}</dd></div>
        <div className="flex items-baseline justify-between gap-2 @min-[30rem]:block"><dt className="text-sm text-earth-600">關懷後回店（近 {aiCare.days} 天）</dt><dd className="text-lg font-semibold tabular-nums text-earth-900">{value(aiCare.visited)}</dd></div>
      </dl>
      {unavailable && <p role="status" className="mt-2 text-sm font-medium text-amber-800">AI 關懷紀錄暫時無法取得，數字與 AI 狀況無法確認；顧客名單仍可使用，請稍後重新整理。</p>}
      <p className="mt-2 text-xs leading-5 text-earth-600">AI 自動關懷：{aiCare.on === null ? "狀態暫時無法取得" : aiCare.on ? "開啟中" : "關閉"}・<Link href="/dashboard/reminders" className="text-primary-700 hover:underline">在提醒管理設定</Link>。回店與預約是關懷後的行為，不代表由 AI 造成。</p>
    </section>
    <div className="flex flex-wrap items-center gap-2 border-b border-earth-200 pb-2" role="tablist" aria-label="顧客關懷工作區">
      {tabs.map(([value, text, count]) => <button key={value} role="tab" aria-selected={tab === value} type="button" onClick={() => setTab(value)} className={`min-h-11 rounded-lg px-3 text-sm font-medium ${tab === value ? "bg-primary-100 text-primary-900" : "text-earth-600 hover:bg-earth-100"}`}>{text} <span className="ml-1 tabular-nums">{count === null ? "—" : `${count} 位`}</span></button>)}
    </div>
    <div className="space-y-3">
      {unavailable && tab !== "list" && <p className="py-3 text-sm text-amber-800">暫時無法確認 AI 關懷與需要你處理的顧客，請稍後重新整理；需要時可先到「顧客名單」人工聯絡。</p>}
      {!unavailable && tab === "needs" && (needs.length ? <CareSection title="需要你處理" description="AI 關懷後顧客有需求待處理；處理後在顧客需求結案即可。" emptyText="" items={needs} totalCount={needs.length}/> : <p className="py-3 text-sm text-earth-500">目前沒有需要你處理的顧客。AI 無法完成、且顧客有實際需求時才會列在這裡。</p>)}
      {!unavailable && tab === "ai" && (withAi.length ? AI_GROUPS.map(group => { const items = withAi.filter(i => i.autoCare?.status === group.status); return items.length ? <CareSection key={group.status} title={group.title} description={group.description} emptyText="" items={items} totalCount={items.length}/> : null; })
        : <p className="py-3 text-sm text-earth-500">近 {aiCare.days} 天沒有 AI 關懷紀錄。</p>)}
      {tab === "list" && <>
        <p className="text-xs leading-5 text-earth-600">顧客名單供篩選與人工聯絡，不是每天的待辦；需要時按「關懷」記錄結果。</p>
        {listed.map(section => section.items.length === 0 ? null : <CareSection key={section.title} {...section} items={section.items} totalCount={section.items.length}/>)}
        {history.length > 0 && <CareSection title="已解除提醒" description="保留之前的關懷紀錄。" emptyText="" items={history} totalCount={history.length}/>}
        {listCount === 0 && <p className="py-3 text-sm text-earth-500">目前名單沒有顧客。</p>}
      </>}
    </div>
  </CareContext.Provider>;
}

function LegacyCareWorkspace({ sections, history, tracked, today, selected }: { sections: CareSectionData[]; history: CareItem[]; tracked: CareItem[]; today: string; selected?: CareReason | null }) {
  const [tab, setTab] = useRetainedState("customer-care:tab", "pending", retainedString);
  const { updated, onSaved } = useCareItems(sections, today);
  const allItems = updated.flatMap(s => s.items);
  const trackedPending = tracked.filter(i => i.state === "pending");
  const trackedOther = tracked.filter(i => i.state !== "pending");
  const pendingCount = new Set([...allItems.filter(i => i.state === "pending"), ...trackedPending].map(i => i.customerId)).size;
  const handledCount = new Set([...allItems.filter(i => i.state === "handled"), ...history, ...trackedOther].map(i => i.customerId)).size;
  const visible = updated.filter(s => !selected || s.reason === selected);
  return <CareContext.Provider value={{ today, items: [...allItems, ...history, ...tracked], onSaved }}>
    <div className="flex flex-wrap items-center gap-2 border-b border-earth-200 pb-2" role="tablist" aria-label="關懷處理狀態">
      {([['pending', '待關懷', pendingCount], ['handled', '已處理／已安排', handledCount]] as const).map(([value, text, count]) => <button key={value} role="tab" aria-selected={tab === value} type="button" onClick={() => setTab(value)} className={`min-h-11 rounded-lg px-3 text-sm font-medium ${tab === value ? "bg-primary-100 text-primary-900" : "text-earth-600 hover:bg-earth-100"}`}>{text} <span className="ml-1 tabular-nums">{count} 位</span></button>)}
    </div>
    <div className="space-y-3">
      {listOncePerCustomer(visible, tab === "handled" ? "handled" : "pending").map(section => section.items.length === 0 ? null
        : <CareSection key={section.title} {...section} items={section.items} totalCount={section.items.length}/>)}
      {tab !== "handled" && trackedPending.length > 0 && <CareSection title="AI 關懷：需要你處理" description="提醒條件已解除，但顧客回覆後有需求待處理。" emptyText="" items={trackedPending} totalCount={trackedPending.length}/>}
      {tab !== "handled" && !visible.some(section => section.items.some(item => item.state === "pending")) && trackedPending.length === 0 && <p className="py-3 text-sm text-earth-500">目前沒有待關懷的顧客。</p>}
      {tab === "handled" && !visible.some(section => section.items.some(item => item.state === "handled")) && history.length === 0 && trackedOther.length === 0 && <p className="py-3 text-sm text-earth-500">目前沒有已處理或已安排的關懷。</p>}
      {tab === "handled" && trackedOther.length > 0 && <CareSection title="AI 關懷追蹤中" description="提醒條件已解除，AI 仍在追蹤這段時間的回覆與預約。" emptyText="" items={trackedOther} totalCount={trackedOther.length}/>}
      {tab === "handled" && history.length > 0 && <CareSection title="已解除提醒" description="保留之前的關懷紀錄。" emptyText="" items={history} totalCount={history.length}/>}
    </div>
  </CareContext.Provider>;
}

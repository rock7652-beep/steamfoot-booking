"use client";
import {useCoursePersonnelText} from "@/components/course-personnel-label";
import { useState } from "react";
import { DashboardLink as Link } from "@/components/dashboard-link";
import { CareRowActions } from "./care-row-actions";
import type { CareActivity, CareNoticeState, CareReason } from "@/lib/customer-care-lifecycle";
import type { IndustryModuleId } from "@/lib/industry-modules";
import { CARE_AUTO_STATUS_LABELS, type CareAutoStatus } from "@/lib/care-automation";

export interface CareItem {
  dataScope?:string; customerId: string; name: string; phoneLabel: string; reason: string; meta: string | null;
  planDetails?: string[];
  staffLabel?: string; staffName: string | null; lastFollowUpText: string | null; script: string;
  readOnly?: boolean; courseMode?: boolean; canFollowUp?: boolean; canBook?: boolean;
  module?: IndustryModuleId; careReason?: CareReason; careYear?: number;
  activity?: CareActivity | null; nextBooking?: string | null;
  state?: "pending" | "handled"; label?: string;
  /** Existing automatic notices and per-type stop choices (read-only; never changes state). */
  notices?: CareNoticeState | null;
  /** Other care reasons this customer also matches, shown on the single row they are listed in. */
  alsoReasons?: string[];
  alsoCareReasons?: CareReason[];
  /**
   * E6-AI 自動關懷的狀況（只讀，依紀錄）；只有「需要你處理」要店長動手。
   * queued：符合且尚未有紀錄、等待系統依安全規則發送；skipped／failed：近 14 天只有略過或發送失敗紀錄（不自動重送）。
   */
  autoCare?: { status: AutoCareItemStatus; sentDate: string; note?: string | null } | null;
}
export type AutoCareItemStatus = CareAutoStatus | "queued" | "skipped" | "failed";
export const AUTO_CARE_ITEM_LABELS: Record<AutoCareItemStatus, string> = { ...CARE_AUTO_STATUS_LABELS, queued: "待發送", skipped: "略過", failed: "發送失敗" };
/** AI 自動關懷狀況（只讀）。 */
export function AutoCareStatusLine({ autoCare }: { autoCare?: CareItem["autoCare"] }) {
  if (!autoCare) return null;
  const needsYou = autoCare.status === "needs_you";
  const when = autoCare.status === "queued" ? "（依每日上限與發送時段處理）"
    : autoCare.status === "skipped" || autoCare.status === "failed" ? `・${autoCare.sentDate}${autoCare.note ? `・${autoCare.note}` : ""}（不自動重送）`
    : `・${autoCare.sentDate} 送出${needsYou ? "（請查看顧客需求）" : ""}`;
  return <p className={`text-xs leading-5 ${needsYou ? "font-semibold text-amber-800" : "text-primary-800"}`}>AI 關懷：{AUTO_CARE_ITEM_LABELS[autoCare.status]}{when}</p>;
}
/** One line per fact: the latest automatic notice (sent ≠ read or replied), and the message types the customer stopped. */
export function CareNoticeLines({ notices, all = false }: { notices?: CareNoticeState | null; all?: boolean }) {
  if (!notices || (notices.notices.length === 0 && notices.stopped.length === 0)) return null;
  const shown = all ? notices.notices : notices.notices.slice(0, 1);
  return <>
    {shown.map((n, i) => <p key={`${n.at}:${i}`} className="text-xs leading-5 text-earth-600">自動通知：{n.label}・{n.date} 已發送{n.response ? `・${n.response}` : ""}{!all && notices.notices.length > 1 ? `（30 天內共 ${notices.notices.length} 則）` : ""}</p>)}
    {notices.stopped.length > 0 && <p className="text-xs leading-5 text-amber-800">顧客已停收：{notices.stopped.join("、")}</p>}
  </>;
}
const DEFAULT_VISIBLE_COUNT = 5;
export function CareSection({ title, description, emptyText, items, totalCount }: {
  title: string; description: string; emptyText: string; items: CareItem[]; totalCount: number;
}) {
  const personnelText = useCoursePersonnelText();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? items : items.slice(0, DEFAULT_VISIBLE_COUNT);
  return <section className="@container min-w-0 space-y-1" aria-label={title}>
    <header className="flex min-h-11 items-center justify-between gap-3">
      <h2 className="text-sm font-semibold text-earth-900">{title} <span className="ml-1 inline-flex min-w-6 justify-center rounded-md bg-earth-100 px-1.5 py-0.5 font-normal tabular-nums text-earth-600">{totalCount} 位</span></h2>
      {items.length > DEFAULT_VISIBLE_COUNT && <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} className="min-h-11 shrink-0 rounded-lg px-3 text-sm text-primary-700 hover:bg-primary-50">{expanded ? "收合" : `查看全部（${items.length}）`}</button>}
    </header>
    {items.length === 0 ? <p className="pb-1 text-sm text-earth-500">{emptyText || "目前沒有符合條件的顧客。"}</p> : <>
      <span className="sr-only">{description}</span>
      <div className="overflow-hidden rounded-xl border border-earth-200 bg-white">
        <div className="hidden grid-cols-[minmax(100px,1fr)_130px_minmax(200px,2fr)_minmax(90px,0.7fr)_180px] items-center gap-3 bg-primary-50 px-3 py-2 text-sm font-semibold text-primary-900 @[800px]:grid"><span>顧客</span><span>電話</span><span>提醒與狀態</span><span>{items[0]?.staffLabel ?? (items[0]?.courseMode ? personnelText("所屬教練") : "所屬店長")}</span><span className="text-right">操作</span></div>
        <div className="divide-y divide-earth-100">{visible.map(item => <div key={item.customerId} className="grid min-w-0 grid-cols-[minmax(0,1fr)_130px] items-start gap-x-3 gap-y-1 px-3 py-2 @[800px]:grid-cols-[minmax(100px,1fr)_130px_minmax(200px,2fr)_minmax(90px,0.7fr)_180px] @[800px]:items-center">
          <div className="min-w-0"><Link href={item.module === "beauty" ? `/dashboard/beauty?tab=${encodeURIComponent("顧客管理")}&customerId=${encodeURIComponent(item.customerId)}` : item.courseMode ? `/dashboard/courses?view=customers&customerId=${encodeURIComponent(item.customerId)}${item.dataScope==="legacy"?"&dataScope=legacy":""}` : `/dashboard/customers?customerId=${encodeURIComponent(item.customerId)}`} className="inline-flex min-h-8 items-center break-words text-sm font-semibold text-primary-900 hover:underline">{item.name}</Link></div>
          <p className="flex min-h-8 items-center break-all text-sm font-medium tabular-nums text-earth-900">{item.phoneLabel}</p>
          <div className="col-span-2 min-w-0 break-words @[800px]:col-span-1"><p className="text-sm text-earth-800">{item.reason}</p>{item.meta && <p className="text-sm leading-5 text-earth-600">{item.meta}</p>}{item.planDetails && item.planDetails.length > 0 && <details className="text-sm text-earth-600"><summary className="inline-flex min-h-11 cursor-pointer items-center text-primary-700">另 {item.planDetails.length} 張方案 · 展開</summary><ul className="space-y-1 pb-2">{item.planDetails.map((detail, index) => <li key={index} className="leading-5">{detail}</li>)}</ul></details>}<div className="flex flex-wrap items-center gap-x-2 gap-y-1">{item.label && item.label !== "待關懷" && item.label !== "待祝福" && <span className={`text-xs font-medium ${item.state === "handled" ? "text-primary-700" : "text-earth-600"}`}>{item.label}</span>}{item.nextBooking && <span className="text-xs text-primary-700">下次預約 {item.nextBooking}</span>}</div>{item.alsoReasons && item.alsoReasons.length > 0 && <p className="text-xs leading-5 text-earth-600">另符合：{item.alsoReasons.join("、")}</p>}<CareNoticeLines notices={item.notices}/><AutoCareStatusLine autoCare={item.autoCare}/>{item.activity ? <p className="text-xs leading-5 text-earth-600">{item.activity.date} · {item.activity.by}{item.activity.note ? ` · ${item.activity.note}` : ""}</p> : item.lastFollowUpText && <p className="text-xs text-earth-600">{item.lastFollowUpText}</p>}</div>
          <p className="col-span-2 min-w-0 text-sm text-earth-600 @[800px]:col-span-1">{item.staffName || "未指派"}</p>
          <div className="col-span-2 flex justify-end @[800px]:col-span-1"><CareRowActions item={item}/></div>
        </div>)}</div>
      </div>
    </>}
  </section>;
}

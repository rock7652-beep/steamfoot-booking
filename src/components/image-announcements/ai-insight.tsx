"use client";
import type { AnnouncementInsightView } from "@/server/actions/announcement-insights";

const shortDate = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

function statusLabel(insight: AnnouncementInsightView | undefined) {
  if (!insight) return "等待辨識";
  if (insight.status === "PENDING") return "辨識中";
  if (insight.status === "FAILED") return insight.retrying ? "辨識失敗，稍後自動重試" : "辨識失敗";
  if (insight.excluded) return "已停止引用";
  return insight.status === "NO_EVENT" ? "未發現活動內容" : "AI 已引用";
}

/**
 * What the store AI read from one saved announcement image. Collapsed by default: nothing to maintain;
 * the manager may look, read it again, or stop the AI citing it. Only shown when the store AI is on.
 */
export function AnnouncementAiInsight({ insight, canManage, busy, shown, onRecognize, onCite }: {
  insight?: AnnouncementInsightView; canManage: boolean; busy: boolean;
  /** The announcement is currently shown to customers (only then can the AI use it). */
  shown: boolean;
  onRecognize: () => void; onCite: (cited: boolean) => void;
}) {
  const content = insight?.content;
  const button = "min-h-11 rounded-lg border border-earth-200 px-3 text-sm disabled:opacity-40";
  return <details className="group border-t border-earth-100 pt-1.5 text-sm">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-earth-700">
      <span className="font-medium">AI 辨識內容</span>
      <span className="flex items-center gap-1 text-earth-500">{statusLabel(insight)}<span aria-hidden="true" className="transition-transform group-open:rotate-180">⌄</span></span>
    </summary>
    <div className="min-w-0 space-y-2 pb-1 text-earth-700">
      {content?.events.map((event, index) => <dl key={index} className="min-w-0 space-y-0.5 rounded-lg bg-earth-50 p-2">
        <dt className="break-words font-medium text-earth-900">{event.title || "活動"}</dt>
        {event.dates.length > 0 && <dd className="break-words">日期：{event.dates.map(shortDate).join("、")}{event.timeText && `　${event.timeText}`}</dd>}
        {!event.dates.length && event.timeText && <dd className="break-words">時間：{event.timeText}</dd>}
        {event.location && <dd className="break-words">地點：{event.location}</dd>}
        {event.signup && <dd className="break-words">參加方式：{event.signup}</dd>}
        {event.priceText && <dd className="break-words">價格或優惠：{event.priceText}</dd>}
        {event.notes && <dd className="break-words text-earth-600">{event.notes}</dd>}
      </dl>)}
      {content?.otherText && <p className="break-words rounded-lg bg-earth-50 p-2">{content.otherText}</p>}
      {insight?.status === "NO_EVENT" && <p className="text-earth-600">這張圖片沒有讀到活動或公告重點，AI 不會引用。</p>}
      <p className="text-xs text-earth-500">{shown ? "AI 只在公告顯示中、活動日期未過時引用；與正式方案價格不同時，會請門市確認。" : "這張公告目前未顯示，AI 不會引用。"}</p>
      {canManage && <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy || insight?.status === "PENDING"} onClick={onRecognize}>重新辨識</button>
        {insight && (insight.status === "READY" || insight.excluded) && <button type="button" className={button} disabled={busy}
          onClick={() => onCite(insight.excluded)}>{insight.excluded ? "恢復引用" : "停止引用"}</button>}
      </div>}
    </div>
  </details>;
}

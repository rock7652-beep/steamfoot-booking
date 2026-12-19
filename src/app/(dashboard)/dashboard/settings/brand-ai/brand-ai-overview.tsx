import Link from "next/link";
import { PageShell, KpiStrip } from "@/components/desktop";
import { ReminderSettingRow, ReminderSettingsList } from "@/components/admin/reminder-settings-list";
import { formatTWDateTime } from "@/lib/date-utils";
import type { BrandAiDeploymentStatus, BrandAiServiceState } from "@/server/services/brand-ai-control";
import type { BrandAiUnsent, BrandAiUsage, StoreAiDailyBudget, StoreAiTrialUsage } from "@/server/queries/brand-ai-usage";
import { BRAND_AI_UNSENT_REASON_LABEL } from "@/server/queries/brand-ai-failure-reasons";
import { BRAND_AI_USAGE_MAX_RANGE_DAYS } from "@/server/queries/brand-ai-limits";
import { BrandAiSwitch } from "./brand-ai-switch";
import { BrandAiAuditList, BrandAiControlProvider, BrandAiLastChange, BrandAiStatusText } from "./brand-ai-control-state";
import type { BrandAiAuditEntry } from "@/server/queries/brand-ai-switch-audits";

const PRESETS = [
  { id: "today", label: "今日" },
  { id: "week", label: "本週" },
  { id: "month", label: "本月" },
] as const;

const int = (value: number) => value.toLocaleString("en-US");
const usd = (micros: number) => `US$${(micros / 1_000_000).toFixed(micros < 10_000_000 ? 4 : 2)}`;
const seconds = (ms: number | null) => (ms === null ? "—" : `${(ms / 1000).toFixed(1)} 秒`);
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");

export type BrandAiOverviewProps = {
  state: BrandAiServiceState;
  hqEnabled: boolean;
  deployment: BrandAiDeploymentStatus;
  live: { todayCalls: number; activeLeases: number; lastAnswerAt: Date | null };
  usage: BrandAiUsage | null;
  unsent: BrandAiUnsent | null;
  range: { startDate: string; endDate: string; preset: string };
  controlUpdatedAt: Date | null;
  audits: BrandAiAuditEntry[];
  storeTrials: StoreAiTrialUsage;
  /** Today's store AI spend against the per-store daily cap; null when it could not be read. */
  storeBudget?: StoreAiDailyBudget | null;
};

/** Presentation only; data, permissions and the HQ switch are resolved by the page. */
export function BrandAiOverview({ state, hqEnabled, deployment, live, usage, unsent, range, controlUpdatedAt, audits, storeTrials, storeBudget }: BrandAiOverviewProps) {
  const custom = range.preset === "custom";

  return (
    <BrandAiControlProvider initial={{ enabled: hqEnabled, state, updatedAt: controlUpdatedAt?.toISOString() ?? null, audits }}>
    <PageShell className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 px-4 py-4 sm:px-5">
      {/* Status bar: name | status | switch */}
      <section aria-label="服務狀態" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-earth-200 bg-white px-4 py-3 shadow-sm">
        <div className="min-w-0">
          <h1 className="admin-page-title">蒸管家品牌智能 AI</h1>
          <BrandAiStatusText />
        </div>
        <BrandAiSwitch deploymentEnabled={deployment.deploymentEnabled} />
      </section>

      <section aria-labelledby="brand-ai-usage" className="flex min-w-0 flex-col gap-3 rounded-xl border border-earth-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="brand-ai-usage" className="text-base font-semibold text-earth-900">服務成果</h2>
          <nav className="flex flex-wrap items-center gap-2" aria-label="統計期間">
            {PRESETS.map((preset) => (
              <Link
                key={preset.id}
                href={`?preset=${preset.id}`}
                aria-current={range.preset === preset.id ? "page" : undefined}
                className={`inline-flex min-h-11 items-center rounded-lg border px-4 text-sm ${range.preset === preset.id ? "border-primary-600 bg-primary-50 font-medium text-primary-700" : "border-earth-300 text-earth-700 hover:bg-earth-50"}`}
              >
                {preset.label}
              </Link>
            ))}
            <details className="group relative">
              <summary className={`inline-flex min-h-11 cursor-pointer list-none items-center rounded-lg border px-4 text-sm [&::-webkit-details-marker]:hidden ${custom ? "border-primary-600 bg-primary-50 font-medium text-primary-700" : "border-earth-300 text-earth-700 hover:bg-earth-50"}`}>
                {custom ? `${range.startDate}～${range.endDate}` : "自訂日期"}
              </summary>
              <form method="get" className="mt-2 flex flex-wrap items-center gap-2">
                <input type="date" name="startDate" defaultValue={range.startDate} aria-label="開始日期" className="min-h-11 rounded-lg border border-earth-300 px-3 text-sm" />
                <span className="text-earth-500">～</span>
                <input type="date" name="endDate" defaultValue={range.endDate} aria-label="結束日期" className="min-h-11 rounded-lg border border-earth-300 px-3 text-sm" />
                <button type="submit" className="min-h-11 rounded-lg bg-primary-600 px-4 text-sm font-medium text-white hover:bg-primary-700">查詢</button>
              </form>
            </details>
          </nav>
        </div>

        {!usage ? (
          <p className="text-sm text-red-700">自訂期間最長 {BRAND_AI_USAGE_MAX_RANGE_DAYS} 天，請縮短後再查詢。</p>
        ) : (
          <KpiStrip items={[
            { label: "收到訊息", value: `${int(usage.events)} 則`, tone: "primary" },
            { label: "成功回覆", value: `${int(usage.answered)} 則（${pct(usage.answered, usage.events)}）`, tone: "green" },
            { label: "回覆速度", value: seconds(usage.latency.p50Ms) },
            { label: "預估費用", value: usd(usage.estimatedMicros), tone: "blue" },
          ]} />
        )}
      </section>

      {usage && unsent ? (
        <ReminderSettingsList label="明細">
          <ReminderSettingRow
            title="未成功回覆"
            description={unsent.total
              ? `${int(unsent.total)} 則・${BRAND_AI_UNSENT_REASON_LABEL[unsent.byReason[0].reason]}${unsent.byReason.length > 1 ? " 等" : ""}`
              : "無"}
            control={<span className={`text-base font-semibold tabular-nums ${unsent.total ? "text-amber-700" : "text-earth-500"}`}>{int(unsent.total)}</span>}
            action="查看原因"
          >
            {unsent.total ? (
              <div className="flex flex-col gap-3 text-sm">
                <ul className="flex flex-col gap-1">
                  {unsent.byReason.map((row) => (
                    <li key={row.reason} className="flex flex-wrap justify-between gap-2">
                      <span className="text-earth-800">{BRAND_AI_UNSENT_REASON_LABEL[row.reason]}</span>
                      <span className="tabular-nums text-earth-900">{int(row.count)} 則</span>
                    </li>
                  ))}
                </ul>
                <div>
                  <p className="mb-1 text-earth-500">最近 {unsent.recent.length} 則</p>
                  <ul className="divide-y divide-earth-100">
                    {unsent.recent.map((item, index) => (
                      <li key={index} className="flex flex-wrap justify-between gap-2 py-1.5">
                        <span className="tabular-nums text-earth-600">{formatTWDateTime(item.at)}</span>
                        <span className="text-earth-800">{BRAND_AI_UNSENT_REASON_LABEL[item.reason]}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="text-earth-500">
                  未採用 AI 回答時，系統會改送請顧客稍候或洽專人的保守說明（LINE 發送失敗除外）。
                  {usage.handoff ? `另有 ${int(usage.handoff)} 則依規則轉請專人協助，不列在這裡。` : ""}
                </p>
              </div>
            ) : (
              <p className="text-sm text-earth-500">此期間所有訊息都已成功回覆或轉人工。</p>
            )}
          </ReminderSettingRow>

          <ReminderSettingRow title="技術明細" description="模型、Token、呼叫上限、流量保護與每日明細" action="展開">
            <div className="flex flex-col gap-3 text-sm">
              <dl className="grid gap-x-6 sm:grid-cols-2">
                <Fact label="模型" value={deployment.model} />
                <Fact label="服務對象" value={deployment.audience === "public" ? "所有一對一 LINE 顧客" : "白名單驗收帳號"} />
                <Fact label="今日模型呼叫／每日上限" value={`${int(live.todayCalls)}／${int(deployment.limits.daily)} 次`} />
                <Fact label="處理中／同時處理上限" value={`${live.activeLeases}／${deployment.limits.concurrency} 件`} />
                <Fact label="單一顧客連發保護" value={`30 分鐘內最多 ${deployment.limits.sessionTurns} 次`} />
                <Fact label="最近成功回覆" value={live.lastAnswerAt ? formatTWDateTime(live.lastAnswerAt) : "尚無紀錄"} />
                <Fact label="模型呼叫（首答／修正）" value={`${int(usage.firstCalls + usage.repairCalls)}（${int(usage.firstCalls)}／${int(usage.repairCalls)}）`} />
                <Fact label="修正後才送出的回答" value={`${int(usage.repairedAnswers)} 則`} />
                <Fact label="Input／Output Token" value={`${int(usage.inputTokens)}／${int(usage.outputTokens)}`} />
                <Fact label="回覆速度 平均／90%" value={`${seconds(usage.latency.avgMs)}／${seconds(usage.latency.p90Ms)}`} />
              </dl>
              {usage.byDay.length > 1 ? (
                <div className="min-w-0 overflow-x-auto">
                  <table className="w-full min-w-[480px]">
                    <caption className="py-1 text-left font-medium text-earth-900">每日明細</caption>
                    <thead>
                      <tr className="border-b border-earth-200 text-left text-earth-500">
                        <th className="py-1.5 font-normal">日期</th>
                        <th className="py-1.5 text-right font-normal">模型呼叫</th>
                        <th className="py-1.5 text-right font-normal">成功回覆</th>
                        <th className="py-1.5 text-right font-normal">未成功</th>
                        <th className="py-1.5 text-right font-normal">預估費用</th>
                      </tr>
                    </thead>
                    <tbody>
                      {usage.byDay.map((day) => (
                        <tr key={day.date} className="border-b border-earth-100 last:border-0">
                          <td className="py-1.5 tabular-nums">{day.date}</td>
                          <td className="py-1.5 text-right tabular-nums">{int(day.calls)}</td>
                          <td className="py-1.5 text-right tabular-nums">{int(day.answered)}</td>
                          <td className="py-1.5 text-right tabular-nums">{int(day.failed)}</td>
                          <td className="py-1.5 text-right tabular-nums">{day.unpricedEvents && !day.estimatedMicros ? "未記錄模型" : usd(day.estimatedMicros)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              <div className="min-w-0 overflow-x-auto">
                <table className="w-full min-w-[760px] [&_td:not(:last-child)]:pr-3 [&_th:not(:last-child)]:pr-3">
                  <caption className="py-1 text-left font-medium text-earth-900">門市 AI 用量</caption>
                  <thead>
                    <tr className="whitespace-nowrap border-b border-earth-200 text-left text-earth-500">
                      <th className="py-1.5 font-normal">門市</th>
                      <th className="py-1.5 font-normal">通路</th>
                      <th className="py-1.5 font-normal">模型（推理）</th>
                      <th className="py-1.5 text-right font-normal">對話次數</th>
                      <th className="py-1.5 text-right font-normal">模型呼叫</th>
                      <th className="py-1.5 text-right font-normal">Input／Output</th>
                      <th className="py-1.5 text-right font-normal">快取讀取／寫入</th>
                      <th className="py-1.5 text-right font-normal">預估費用</th>
                    </tr>
                  </thead>
                  <tbody>
                    {storeTrials.length ? storeTrials.map((row) => (
                      <tr key={`${row.storeId}-${row.channel}`} className="border-b border-earth-100 last:border-0">
                        <td className="whitespace-nowrap py-1.5">{row.store}</td>
                        <td className="whitespace-nowrap py-1.5">{row.channel === "LINE" ? "官方 LINE" : row.channel === "MSGR" ? "Messenger" : row.channel === "CARE" ? "AI 自動關懷" : "門市試聊"}</td>
                        <td className="py-1.5 break-words">{row.models.join("、")}</td>
                        <td className="py-1.5 text-right tabular-nums">{int(row.turns)}</td>
                        <td className="py-1.5 text-right tabular-nums">{int(row.calls)}</td>
                        <td className="py-1.5 text-right tabular-nums">{int(row.inputTokens)}／{int(row.outputTokens)}</td>
                        <td className="py-1.5 text-right tabular-nums">{int(row.cachedTokens)}／{int(row.cacheWriteTokens)}<span className="block text-xs text-earth-500">讀取 {pct(row.cachedTokens, row.inputTokens)}</span></td>
                        <td className="py-1.5 text-right tabular-nums">{usd(row.estimatedMicros)}</td>
                      </tr>
                    )) : (
                      <tr><td colSpan={8} className="py-1.5 text-earth-500">此期間沒有門市 AI 對話。</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div aria-label="門市 AI 每日費用上限" className="min-w-0 rounded-lg border border-earth-100 px-3 py-2">
                <p className="font-medium text-earth-900">今日門市 AI 費用{storeBudget ? `（每店每日上限 ${usd(storeBudget.limitMicros)}）` : ""}</p>
                {!storeBudget ? <p className="text-earth-500">今日費用暫時無法取得。</p>
                  : storeBudget.stores.length ? <ul className="mt-1 space-y-0.5">{storeBudget.stores.map((row) => (
                    <li key={row.storeId} className="flex flex-wrap justify-between gap-x-3"><span className="min-w-0 break-words">{row.store}</span>
                      <span className={`tabular-nums ${row.micros >= storeBudget.limitMicros * 0.8 ? "font-medium text-red-700" : ""}`}>{usd(row.micros)}（{pct(row.micros, storeBudget.limitMicros)}）</span></li>
                  ))}</ul>
                  : <p className="text-earth-500">今日尚無門市 AI 費用。</p>}
              </div>
              <div className="text-earth-500">
                <p className="font-medium text-earth-700">統計定義</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  <li>收到訊息：顧客傳來的一對一文字訊息；成功回覆：AI 已送出回答。</li>
                  <li>回覆速度：成功回覆的中位數。預估費用依 OpenAI 官網牌價與實際 Token 計算，不是帳單。{usage.unpricedEvents ? `另有 ${int(usage.unpricedEvents)} 則未記錄模型，未計入。` : ""}</li>
                  <li>系統不保存顧客識別，不統計服務人數；也沒有「問題是否解決」的資料，暫不呈現解決率。</li>
                  <li>門市 AI（試聊與門市官方 LINE）用量另列，與品牌官方 LINE 分開計算，不占品牌每日上限。</li>
                  <li>門市 AI 費用含快取讀取與寫入，依牌價估算，不是 OpenAI 帳單；每日上限每店各自計算（台灣日、所有通路），達 80% 以紅字標示，進行中的回合另以最高用量預留，故可能在略低於上限時暫停。</li>
                </ul>
              </div>
            </div>
          </ReminderSettingRow>

          <ReminderSettingRow
            title="開關紀錄"
            description={<BrandAiLastChange />}
            action="查看"
          >
            <BrandAiAuditList />
          </ReminderSettingRow>
        </ReminderSettingsList>
      ) : null}
    </PageShell>
    </BrandAiControlProvider>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-wrap justify-between gap-2 border-b border-earth-100 py-1.5">
      <dt className="text-earth-500">{label}</dt>
      <dd className="tabular-nums text-earth-900">{value}</dd>
    </div>
  );
}

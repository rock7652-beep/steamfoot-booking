import Link from "next/link";
import { PageHeader, PageShell, KpiStrip } from "@/components/desktop";
import { SettingsListRow } from "@/components/settings";
import { formatTWDateTime } from "@/lib/date-utils";
import type { BrandAiDeploymentStatus, BrandAiServiceState } from "@/server/services/brand-ai-control";
import type { BrandAiUsage } from "@/server/queries/brand-ai-usage";
import { BrandAiSwitch } from "./brand-ai-switch";

import { BRAND_AI_USAGE_MAX_RANGE_DAYS } from "@/server/queries/brand-ai-limits";
const STATE_TEXT: Record<BrandAiServiceState, { label: string; tone: string }> = {
  SERVING: { label: "服務中", tone: "text-green-700" },
  HQ_STOPPED: { label: "總部已停用", tone: "text-amber-700" },
  DEPLOYMENT_STOPPED: { label: "部署層已停用（緊急停止）", tone: "text-red-700" },
  DELIVERY_BLOCKED: { label: "LINE 發送暫停，目前不會回覆", tone: "text-red-700" },
  UNKNOWN: { label: "無法確認開關狀態，系統暫不回覆", tone: "text-red-700" },
};
const PRESETS = [
  { id: "today", label: "今日" },
  { id: "week", label: "本週" },
  { id: "month", label: "本月" },
] as const;

const int = (value: number) => value.toLocaleString("en-US");
const usd = (micros: number) => `US$${(micros / 1_000_000).toFixed(micros < 10_000_000 ? 4 : 2)}`;
const seconds = (ms: number | null) => (ms === null ? "—" : `${(ms / 1000).toFixed(1)} 秒`);

export type BrandAiOverviewProps = {
  state: BrandAiServiceState;
  hqEnabled: boolean;
  deployment: BrandAiDeploymentStatus;
  live: { todayCalls: number; activeLeases: number; lastAnswerAt: Date | null };
  usage: BrandAiUsage | null;
  range: { startDate: string; endDate: string; preset: string };
  controlUpdatedAt: Date | null;
  audits: { id: string; enabled: boolean; actor: string | null; at: Date }[];
};

/** Presentation only; data, permissions and the HQ switch are resolved by the page. */
export function BrandAiOverview({ state, hqEnabled, deployment, live, usage, range, controlUpdatedAt, audits }: BrandAiOverviewProps) {
  const stateText = STATE_TEXT[state];
  const calls = usage ? usage.firstCalls + usage.repairCalls : 0;
  return (
    <PageShell className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 px-4 py-4 sm:px-5">
      <PageHeader title="品牌智能 AI" subtitle="蒸管家官方 LINE 智能客服：服務狀態、用量與預估成本" />

      <section aria-labelledby="brand-ai-status" className="rounded-xl border border-earth-200 bg-white px-4 shadow-sm">
        <h2 id="brand-ai-status" className="pt-3 text-base font-semibold text-earth-900">服務狀態</h2>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-earth-200/80 py-3">
          <div className="min-w-0">
            <p className="text-sm text-earth-500">AI 回覆</p>
            <p className={`text-lg font-semibold ${stateText.tone}`} role="status">{stateText.label}</p>
            <p className="mt-1 text-sm text-earth-500">
              {controlUpdatedAt ? `最近變更 ${formatTWDateTime(controlUpdatedAt)}` : "尚未由總部變更"}・關閉只停止 AI 回覆，不影響 LINE 選單、門市預約與自動提醒
            </p>
          </div>
          <BrandAiSwitch enabled={hqEnabled} deploymentEnabled={deployment.deploymentEnabled} />
        </div>
        <SettingsListRow title="服務對象" summary={deployment.audience === "public" ? "所有一對一 LINE 顧客（群組不回覆）" : "白名單驗收帳號"} />
        <SettingsListRow title="今日模型呼叫" summary={`${int(live.todayCalls)} / ${int(deployment.limits.daily)} 次・目前處理中 ${live.activeLeases} 件（上限 ${deployment.limits.concurrency}）`} />
        <SettingsListRow title="異常連發保護" summary={`單一顧客 30 分鐘內最多 ${deployment.limits.sessionTurns} 次`} />
        <SettingsListRow title="模型" summary={deployment.model} />
        <SettingsListRow title="最近成功回覆" summary={live.lastAnswerAt ? formatTWDateTime(live.lastAnswerAt) : "尚無紀錄"} />
      </section>

      <section aria-labelledby="brand-ai-usage" className="flex min-w-0 flex-col gap-3 rounded-xl border border-earth-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="brand-ai-usage" className="text-base font-semibold text-earth-900">用量與預估成本</h2>
          <span className="text-sm text-earth-500">{range.startDate}～{range.endDate}（台灣時間）</span>
        </div>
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
          <form method="get" className="flex flex-wrap items-center gap-2">
            <input type="date" name="startDate" defaultValue={range.startDate} aria-label="開始日期" className="min-h-11 rounded-lg border border-earth-300 px-3 text-sm" />
            <span className="text-earth-500">～</span>
            <input type="date" name="endDate" defaultValue={range.endDate} aria-label="結束日期" className="min-h-11 rounded-lg border border-earth-300 px-3 text-sm" />
            <button type="submit" className={`min-h-11 rounded-lg border px-4 text-sm ${range.preset === "custom" ? "border-primary-600 bg-primary-50 font-medium text-primary-700" : "border-earth-300 text-earth-700 hover:bg-earth-50"}`}>
              自訂期間
            </button>
          </form>
        </nav>

        {!usage ? (
          <p className="text-sm text-red-700">自訂期間最長 {BRAND_AI_USAGE_MAX_RANGE_DAYS} 天，請縮短後再查詢。</p>
        ) : (
          <>
            <KpiStrip items={[
              { label: "模型呼叫", value: int(calls), tone: "primary" },
              { label: "成功回覆", value: int(usage.answered), tone: "green" },
              { label: "轉人工", value: int(usage.handoff) },
              { label: "未送出", value: int(usage.errored), tone: usage.errored ? "amber" : "earth" },
              { label: "回覆速度（中位數）", value: seconds(usage.latency.p50Ms) },
              { label: "預估模型成本", value: usd(usage.estimatedMicros), tone: "blue" },
            ]} />
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <Fact label="首次回答／修正呼叫" value={`${int(usage.firstCalls)}／${int(usage.repairCalls)} 次`} />
              <Fact label="Input／Output Token" value={`${int(usage.inputTokens)}／${int(usage.outputTokens)}`} />
              <Fact label="回覆速度 平均／90%" value={`${seconds(usage.latency.avgMs)}／${seconds(usage.latency.p90Ms)}`} />
              <Fact label="修正後才送出的回答" value={`${int(usage.repairedAnswers)} 則`} />
              <Fact label="未呼叫模型即結束" value={`${int(usage.noModelCall)} 則（流量保護或設定）`} />
              <Fact label="收到的訊息" value={`${int(usage.events)} 則`} />
            </dl>
            <p className="text-sm leading-relaxed text-earth-500">
              預估成本依 OpenAI 官網牌價與實際記錄的 Token 計算，未含快取折扣，不是帳單；實際費用以 OpenAI 帳單為準。
              {usage.unpricedEvents ? `另有 ${int(usage.unpricedEvents)} 則未記錄模型，未計入估算。` : ""}
              「未送出」包含驗證未通過、LINE 發送失敗與流量保護。
              系統不保存 LINE 顧客識別，因此不統計服務顧客人數；也沒有「問題是否解決」的判定資料，暫不呈現自主解決率。
            </p>

            <div className="min-w-0 overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <caption className="sr-only">各服務用量</caption>
                <thead>
                  <tr className="border-b border-earth-200 text-left text-earth-500">
                    <th className="py-2 font-normal">服務</th>
                    <th className="py-2 text-right font-normal">模型呼叫</th>
                    <th className="py-2 text-right font-normal">成功回覆</th>
                    <th className="py-2 text-right font-normal">預估成本</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-earth-100">
                    <td className="py-2 text-earth-900">蒸管家品牌官方 LINE</td>
                    <td className="py-2 text-right tabular-nums">{int(calls)}</td>
                    <td className="py-2 text-right tabular-nums">{int(usage.answered)}</td>
                    <td className="py-2 text-right tabular-nums">{usd(usage.estimatedMicros)}</td>
                  </tr>
                  <tr>
                    <td className="py-2 text-earth-500" colSpan={4}>門市 AI 數位管家尚未開通，開通後依店家分列。</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {usage.byDay.length > 1 ? (
              <div className="min-w-0 overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <caption className="py-1 text-left font-medium text-earth-900">每日明細</caption>
                  <thead>
                    <tr className="border-b border-earth-200 text-left text-earth-500">
                      <th className="py-2 font-normal">日期</th>
                      <th className="py-2 text-right font-normal">模型呼叫</th>
                      <th className="py-2 text-right font-normal">成功回覆</th>
                      <th className="py-2 text-right font-normal">未成功</th>
                      <th className="py-2 text-right font-normal">預估成本</th>
                    </tr>
                  </thead>
                  <tbody>
                    {usage.byDay.map((day) => (
                      <tr key={day.date} className="border-b border-earth-100 last:border-0">
                        <td className="py-2 tabular-nums">{day.date}</td>
                        <td className="py-2 text-right tabular-nums">{int(day.calls)}</td>
                        <td className="py-2 text-right tabular-nums">{int(day.answered)}</td>
                        <td className="py-2 text-right tabular-nums">{int(day.failed)}</td>
                        <td className="py-2 text-right tabular-nums">{day.unpricedEvents && !day.estimatedMicros ? "未記錄模型" : usd(day.estimatedMicros)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section aria-labelledby="brand-ai-audit" className="rounded-xl border border-earth-200 bg-white p-4 shadow-sm">
        <h2 id="brand-ai-audit" className="text-base font-semibold text-earth-900">開關紀錄</h2>
        {audits.length ? (
          <ul className="mt-2 divide-y divide-earth-100 text-sm">
            {audits.map((entry) => (
              <li key={entry.id} className="flex flex-wrap justify-between gap-2 py-2">
                <span>{entry.enabled ? "啟用" : "停用"}・{entry.actor ?? "總部人員"}</span>
                <span className="tabular-nums text-earth-500">{formatTWDateTime(entry.at)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-earth-500">尚無總部開關紀錄。</p>
        )}
      </section>
    </PageShell>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-wrap justify-between gap-2 border-b border-earth-100 py-1">
      <dt className="text-earth-500">{label}</dt>
      <dd className="tabular-nums text-earth-900">{value}</dd>
    </div>
  );
}

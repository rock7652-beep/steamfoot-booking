import {
  CARE_OUTCOME_DAYS, CARE_OUTCOME_MIN_SAMPLE, CARE_SOURCES, CARE_SOURCE_LABELS, careOutcomeValue,
  type CareOutcomeCounts, type CareOutcomeSummary,
} from "@/lib/care-outcomes";

const COLUMNS: Array<[keyof Omit<CareOutcomeCounts, "customers" | "rebooked">, string]> = [
  ["selfBooked", "自行預約"], ["staffBooked", "店長代約"], ["visited", "實際回店"], ["repurchased", "確認收款續購"],
];

/** E5 關懷後成果：沿用營運分析的期間，緊接在顧客回流之後；只有表格，不另加圖表。 */
export function CareOutcomeSection({ summary }: { summary: CareOutcomeSummary | null }) {
  if (summary === null) {
    return <section aria-labelledby="care-outcome-title" className="min-w-0 rounded-xl border border-earth-200 bg-white p-3 text-sm">
      <h2 id="care-outcome-title" className="font-semibold text-earth-800">關懷後成果</h2>
      <p className="mt-1 text-earth-500">關懷成果暫時無法取得，請稍後重新整理。</p>
    </section>;
  }
  const matured = summary.all.customers;
  const rows: Array<[string, CareOutcomeCounts]> = [
    ...CARE_SOURCES.filter((s) => summary.bySource[s].customers > 0).map((s) => [CARE_SOURCE_LABELS[s], summary.bySource[s]] as [string, CareOutcomeCounts]),
    ...(matured > 0 ? [["合計（每人一次）", summary.all] as [string, CareOutcomeCounts]] : []),
  ];
  const comparison = summary.comparison;
  return <section aria-labelledby="care-outcome-title" className="min-w-0 rounded-xl border border-earth-200 bg-white p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="care-outcome-title" className="font-semibold text-earth-800">關懷後成果</h2>
      <span className="text-earth-500">已滿 {CARE_OUTCOME_DAYS} 天 {matured} 位・觀察中 {summary.observing} 位</span>
    </div>
    <p className="mt-1 text-earth-600">期間內第一次收到關懷的顧客，{CARE_OUTCOME_DAYS} 天內的後續行為。</p>
    {summary.total === 0 ? <p className="mt-3 rounded-lg bg-earth-50 p-3 text-earth-500">所選期間沒有關懷紀錄</p>
      : matured === 0 ? <p className="mt-3 rounded-lg bg-earth-50 p-3 text-earth-500">尚未滿 {CARE_OUTCOME_DAYS} 天，觀察中</p>
      : <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[36rem] whitespace-nowrap text-left">
          <thead className="text-earth-600"><tr><th scope="col" className="py-2 pr-3 font-medium">關懷來源</th><th scope="col" className="py-2 pr-3 font-medium">人數</th>
            {COLUMNS.map(([key, label]) => <th key={key} scope="col" className="py-2 pr-3 font-medium">{label}</th>)}</tr></thead>
          <tbody className="divide-y divide-earth-100">
            {rows.map(([label, counts]) => <tr key={label}>
              <th scope="row" className="py-2 pr-3 font-medium text-earth-900">{label}</th>
              <td className="py-2 pr-3 text-earth-900">{counts.customers} 位</td>
              {COLUMNS.map(([key]) => <td key={key} className="py-2 pr-3 text-earth-900">{careOutcomeValue(counts[key], counts.customers)}</td>)}
            </tr>)}
          </tbody>
        </table>
      </div>}
    {matured > 0 && comparison && <p className="mt-2 text-earth-600">
      {comparison.status === "shown"
        ? `參考：同期間自動通知沒送達的顧客 ${comparison.counts.customers} 位，${CARE_OUTCOME_DAYS} 天內再預約 ${careOutcomeValue(comparison.counts.rebooked, comparison.counts.customers)}；關懷組為 ${careOutcomeValue(summary.all.rebooked, matured)}。只供參考，不代表關懷造成。`
        : comparison.status === "small" ? `對照：同期間自動通知沒送達的顧客 ${comparison.counts.customers} 位，樣本不足 ${CARE_OUTCOME_MIN_SAMPLE} 位，暫不比較。`
        : "對照：沒送達的顧客原本的到店頻率與關懷組差異較大，暫不比較。"}
    </p>}
    <details className="mt-2 text-earth-500"><summary className="flex min-h-11 cursor-pointer items-center">計算方式</summary>
      <ul className="list-disc space-y-1 pl-5">
        <li>每位顧客只算一次，從期間內第一次關懷起算 {CARE_OUTCOME_DAYS} 天；這段期間的其他關懷不另外計算，合併過的顧客以正式顧客計算。</li>
        <li>自動通知只算已送達；人工關懷是顧客經營的「關懷」紀錄；AI 服務承接是 AI 數位管家記錄並對到顧客的需求。</li>
        <li>只算關懷後才建立的預約：自行預約含顧客透過 AI 數位管家預約；實際回店含同行到店；續購為交易成功且收款已確認的方案購買。</li>
        <li>未滿 {CARE_OUTCOME_DAYS} 天的顧客列為觀察中；人數少於 {CARE_OUTCOME_MIN_SAMPLE} 位只顯示人數。成果是關懷後的行為，不代表由關懷或 AI 造成。</li>
      </ul>
    </details>
  </section>;
}

/**
 * E3 功能善用引導：AI 數位店長日報每份最多一項，只引導門市善用既有功能（不推銷加購、不自動開啟、不改設定）。
 * 純文字與挑選規則（不讀資料庫），日報組字、遮蔽與去重共用。
 */
export type ReportGuideKind = "trial-care" | "care-record" | "line-unreachable";
/** count: 觸發這項建議的事件數（近 30 天完成體驗人數、待關懷人數、收不到 LINE 關懷的人數）；parts: 細項人數。 */
export type ReportGuide = { kind: ReportGuideKind; count: number; parts?: Record<string, number> };
/** 誰看得到：ai = 有提醒設定權限（business_hours.manage，與日報 AI 段落相同）；care = 看得到全店顧客經營。 */
export type ReportGuideNeed = "ai" | "care";

/** 顧客關懷的待關懷人數行開頭（日報組字、遮蔽與 LINE 連結共用）。 */
export const CARE_PENDING = "待關懷 ";
/** 日報結尾的連結：只跟著它服務的段落出現。 */
export const CARE_LINK = "前往顧客經營：";
export const REMINDER_LINK = "前往提醒管理：";
export const BINDING_LINK = "前往會員綁定狀態：";
/** E5 每週一的關懷成果行（日報組字與遮蔽共用）。 */
export const CARE_OUTCOME = "關懷成果｜";
export const CARE_OUTCOME_SOURCES = "關懷來源｜";
/** E6-AI 自動關懷一行（日報組字、遮蔽與 LINE 連結共用）。 */
export const CARE_AUTO = "AI 關懷｜";
export const CARE_AUTO_UNAVAILABLE = "AI 關懷資料暫時無法取得";

/** 同一位收件人收到同類建議後，至少間隔這麼多天才再出現（依既有日報發送紀錄判斷）。 */
export const REPORT_GUIDE_INTERVAL_DAYS = 7;
/** 觸發門檻：事件太少時不打擾店長。 */
export const REPORT_GUIDE_MIN_EVENTS = 3;

const GUIDES: Record<ReportGuideKind, { marker: string; detail: (guide: ReportGuide) => string; next: string; need: ReportGuideNeed }> = {
  "trial-care": {
    marker: "💡 體驗後關懷尚未設定",
    detail: ({ count }) => `近 30 天 ${count} 位完成首次體驗`,
    next: "可到「提醒管理」設定體驗後的 LINE 關懷；是否開啟由門市決定",
    need: "ai",
  },
  "care-record": {
    marker: "💡 顧客經營可記錄關懷結果",
    detail: () => "近 30 天尚未有關懷紀錄",
    next: "聯繫後在名單按「關懷」記錄結果與下次追蹤日，已處理的顧客就不會重複列入待關懷",
    need: "care",
  },
  // E5：只算可由顧客綁定 LINE 改善的人（未綁定、需重新綁定）；封鎖、停收不打擾，其他發送失敗交由維運。
  "line-unreachable": {
    marker: "💡 部分顧客收不到 LINE 關懷",
    detail: ({ count, parts }) => `近 30 天 ${count} 位（${[["未綁定", parts?.unbound], ["需重新綁定", parts?.rebind]]
      .filter(([, n]) => typeof n === "number" && n > 0).map(([label, n]) => `${label} ${n}`).join("、") || "未綁定或需重新綁定"}）`,
    next: "顧客到店時邀請綁定本店 LINE，名單在「會員綁定狀態」；店長無法代替顧客綁定",
    need: "care",
  },
};

export const REPORT_GUIDE_KINDS = Object.keys(GUIDES) as ReportGuideKind[];
export const reportGuideMarker = (kind: ReportGuideKind) => GUIDES[kind].marker;
export const reportGuideNeed = (kind: ReportGuideKind) => GUIDES[kind].need;
/** 一項建議的兩行文字（第二行為下一步，以 next 前綴開頭）。 */
export function reportGuideLines(guide: ReportGuide, next: string): [string, string] {
  const g = GUIDES[guide.kind];
  return [`${g.marker}｜${g.detail(guide)}`, `${next}${g.next}`];
}
/** 文字行屬於哪一類建議（遮蔽與去重用）；不是建議行時回傳 null。 */
export function reportGuideKindOf(line: string): ReportGuideKind | null {
  return REPORT_GUIDE_KINDS.find((kind) => line.startsWith(GUIDES[kind].marker)) ?? null;
}
/** 已依優先順序排好的建議中，挑出收件人看得到、且近期沒收過的第一項；沒有則不顯示。 */
export function pickReportGuide(guides: ReportGuide[] | undefined, visible: Record<ReportGuideNeed, boolean>,
  recent: ReadonlySet<ReportGuideKind> = new Set()): ReportGuide | null {
  return (guides ?? []).find((g) => visible[GUIDES[g.kind].need] && !recent.has(g.kind)) ?? null;
}

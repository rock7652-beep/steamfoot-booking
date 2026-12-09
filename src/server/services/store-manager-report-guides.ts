import "server-only";
import { prisma } from "@/lib/db";
import { addTaiwanDuration, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { FEATURES } from "@/lib/feature-flags";
import { REPORT_GUIDE_MIN_EVENTS, type ReportGuide } from "@/lib/store-manager-report-guides";
import type { CarePendingSummary } from "@/server/queries/customer-care-summary";
import type { ReportModule } from "./store-manager-report";

/**
 * 依門市實際情境挑出可給的既有功能建議（唯讀，依優先順序）。都只在門市真的用得上時出現：
 * - 體驗後關懷尚未設定（蒸足）：提醒功能三態為「開放」、門市從未設定過，且近 30 天有足夠的首次體驗完成。
 *   門市曾經設定過（含自行關閉）即視為門市的決定，不再建議。課程、美業的提醒設定各自不同，不套用蒸足規則。
 * - 顧客經營可記錄關懷結果：有足夠的待關懷顧客，但近 30 天整店沒有任何關懷紀錄。
 * - 部分顧客收不到 LINE 關懷（蒸足，E5）：近 30 天有足夠的顧客因未綁定或需重新綁定而沒收到自動關懷。
 * 讀取失敗時不給建議（建議是加分項，不以猜測補上）。
 */
export async function readReportGuides(storeId: string, module: ReportModule, care: CarePendingSummary | null | undefined,
  now: Date, database = prisma): Promise<ReportGuide[]> {
  const today = toLocalDateStr(now);
  const since = parseTaiwanDateToDbDate(addTaiwanDuration(today, -30, "DAY"));
  const guides: ReportGuide[] = [];
  if (module === "steamfoot") {
    const { getStoreFeaturePresentation } = await import("@/lib/feature-gate");
    const [presentation, setting, trials] = await Promise.all([
      getStoreFeaturePresentation(storeId, FEATURES.LINE_REMINDER).catch(() => "HIDDEN"),
      database.trialCareSetting.findUnique({ where: { storeId }, select: { storeId: true } }),
      database.booking.count({ where: { storeId, bookingType: "FIRST_TRIAL", bookingStatus: "COMPLETED", bookingDate: { gte: since, lte: parseTaiwanDateToDbDate(today) } } }),
    ]);
    if (presentation === "ENABLED" && !setting && trials >= REPORT_GUIDE_MIN_EVENTS) guides.push({ kind: "trial-care", count: trials });
  }
  if (care && care.pending >= REPORT_GUIDE_MIN_EVENTS) {
    const records = await database.customerFollowUp.count({ where: { storeId, createdAt: { gte: new Date(now.getTime() - 30 * 86_400_000) } } });
    if (records === 0) guides.push({ kind: "care-record", count: care.pending });
  }
  // E5（蒸足）：近 30 天自動關懷沒送達、且可由顧客綁定 LINE 改善的顧客；只在顧客經營開放時（care 有值）讀取。
  if (module === "steamfoot" && care) {
    // 讀取失敗只少這一項建議，不影響其他建議。
    const unreachable = await import("@/server/queries/care-outcomes")
      .then((m) => m.getSteamfootLineUnreachable(storeId, now, database)).catch(() => null);
    if (unreachable && unreachable.unbound + unreachable.rebind >= REPORT_GUIDE_MIN_EVENTS)
      guides.push({ kind: "line-unreachable", count: unreachable.unbound + unreachable.rebind, parts: unreachable });
  }
  return guides;
}

import { getAnalysisPeriodCustomers } from "@/server/queries/analysis-period";
import { isAnalysisDate, resolveAnalysisRange } from "@/lib/date-utils";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { checkPermission } from "@/lib/permissions";
import { getActiveStoreForRead } from "@/lib/store";
import { formatTWTime, toLocalMonthStr } from "@/lib/date-utils";
import { hasStoreFeature } from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { EmptyState } from "@/components/ui/empty-state";
import { PageShell, PageHeader } from "@/components/desktop";
import { DashboardLink as Link } from "@/components/dashboard-link";
import { getCustomerCareOverview } from "@/server/queries/customer-care";
import { CANCELLED_SOURCE_LABELS } from "@/server/queries/customer-care-cancelled";
import { loadSteamfootCareSources, STEAMFOOT_CARE_SECTIONS, type SteamfootCareSectionKey } from "@/server/queries/customer-care-summary";
import { CUSTOMER_KPI_SEGMENTS, getCustomerKpiSegmentCustomers, isCustomerKpiSegment } from "@/server/queries/customer-kpi-segments";
import { resolveStoreViewContextFromCookie, storeIdForViewContext, userForViewContext } from "@/lib/store-view-context-server";
import { CareSection, type CareItem } from "./_components/care-section";
import { inactiveCareText } from "./_components/inactive-care-text";
import { formatRelativeDaysTW } from "@/lib/customer-follow-up";
import { CARE_AUTO_TRACK_DAYS } from "@/lib/care-automation";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { courseCustomerStaffScope } from "@/server/queries/course-home";
import { CourseCare } from "./_components/course-care";

import { CareWorkspaceServer } from "./_components/care-workspace-server";
import { readSteamfootAiCare } from "@/server/queries/customer-care-summary";

/**
 * /dashboard/growth — 顧客經營 MVP（PR-2B）
 *
 * 把舊「成長系統」改造成店長每天會用的「今天要關心誰」一頁。
 * 純讀:吃 PR #284 的 getCustomerCareOverview read model,四區提醒,
 * 不寫 DB / 不改 schema / 不 migration。CTA 全為導向或純前端複製。
 *
 * 四區（顯示順序 = 優先序）:
 *   1. 待追蹤體驗客  2. 好久不見  3. 堂數偏低  4. 方案快到期
 *
 * 權限:沿用 customer.read（與顧客管理 / 待追蹤體驗客頁一致）,不新增 permission。
 */

export const dynamic = "force-dynamic";

const SCRIPTS = {
  trial:
    "您好～想關心您上次體驗後的感受,如果覺得不錯,我們也可以協助您安排下一次時間。",
  inactive:
    "好久不見,最近比較忙嗎?最近要不要找個時間回來好好放鬆一下呢😊",
  inactiveNoPlan:
    "好久不見～最近還好嗎？想關心您最近的狀況，需要時可以幫您安排時間，也可以聊聊適合您的方案😊",
  low: "您好～提醒您目前方案堂數快用完了,可以先幫您安排後續時間,避免中斷保養節奏。",
  expiring:
    "您好～提醒您方案快到期了,目前還有剩餘堂數,建議可以提早安排時間使用呦😊",
  birthday: "生日快樂！祝您新的一歲平安順心，也期待很快再見到您🎂",
  cancelledTrial: "您好～之前的體驗預約取消了，想關心您是否還需要幫您安排時間？",
  cancelledMember: "您好～前陣子的預約取消了，想關心您最近還好嗎？需要時再幫您安排時間。",
  general: "您好～想關心您最近的狀況，需要我們協助安排下一次服務嗎？",
} as const;

function phoneLabel(phone: string | null): string {
  return phone || "未提供電話";
}

function dateOnly(d: Date): string {
  return formatTWTime(d, { dateOnly: true });
}

function followUpText(
  followUp: { createdAt: Date; createdByName: string } | null,
): string | null {
  if (!followUp) return null;
  return `最後追蹤：${followUp.createdByName}・${formatRelativeDaysTW(followUp.createdAt)}`;
}

function CustomerCareLockedState() {
  return (
    <PageShell compact>
      <PageHeader compact
        title="顧客經營"
        subtitle="今天要關心誰,一頁看懂。"
        actions={
          <Link
            href="/dashboard"
            className="rounded-md border border-earth-200 bg-white px-3 py-1.5 text-xs font-medium text-earth-700 hover:bg-earth-50"
          >
            返回儀表板
          </Link>
        }
      />
      <EmptyState
        icon="lock"
        title="此功能尚未開通"
        description="請聯絡總部加購或升級方案後,再使用顧客經營。"
        action={{ label: "返回儀表板", href: "/dashboard" }}
      />
    </PageShell>
  );
}

export default async function CustomerCarePage({
  searchParams = Promise.resolve({}),
}: {
  searchParams: Promise<{ dataScope?:string; segment?: string; month?: string; startDate?: string; endDate?: string; preset?: string }>;
} = { searchParams: Promise.resolve({}) }) {
  const params = await searchParams;
  const requestedMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month ?? "")
    ? params.month!
    : null;
  const user = await getCurrentUser();
  if (!user || !(await checkPermission(user.role, user.staffId, "customer.read"))) {
    redirect("/dashboard");
  }

  const activeStoreId = await getActiveStoreForRead(user);
  const storeViewContext = await resolveStoreViewContextFromCookie(user);
  const isViewMode = storeViewContext?.isViewMode ?? false;
  const viewedStoreId = storeIdForViewContext(activeStoreId, storeViewContext);
  const queryUser = userForViewContext(user, storeViewContext);
  if (viewedStoreId && !(await hasStoreFeature(viewedStoreId, FEATURES.CUSTOMER_CARE))) {
    return <CustomerCareLockedState />;
  }

  const workspaceMonth = requestedMonth ?? toLocalMonthStr();
  const industryModule = viewedStoreId ? await getStoreIndustryModule(viewedStoreId) : "steamfoot";
  const [canFollowUp, canBook] = await Promise.all([checkPermission(user.role, user.staffId, "customer.update"), checkPermission(user.role, user.staffId, "booking.create")]);

  if (viewedStoreId && industryModule === "course") {
    const [canFollowUp, canBook] = await Promise.all([
      checkPermission(user.role, user.staffId, "customer.update"),
      checkPermission(user.role, user.staffId, "booking.create"),
    ]);
    return <CourseCare dataScope={params.dataScope} storeId={viewedStoreId} month={workspaceMonth} readOnly={isViewMode} canFollowUp={canFollowUp} canBook={canBook} segment={params.segment} staffScope={courseCustomerStaffScope(queryUser, viewedStoreId)}/>;
  }
  if (isCustomerKpiSegment(params.segment)) {
    const selectedSegment = params.segment;
    const period = isAnalysisDate(params.startDate) && isAnalysisDate(params.endDate) && params.startDate <= params.endDate ? resolveAnalysisRange(params) : null;
    const originalConfig = CUSTOMER_KPI_SEGMENTS[selectedSegment];
    const config = period ? { title: originalConfig.title.replaceAll("本月", "所選日期"), description: "依分析頁所選日期計算；同行者未個別建檔時，人次與名單人數可能不同。" } : originalConfig;
    const periodLabel = period ? `${period.startDate}～${period.endDate}` : workspaceMonth;
    const customers = viewedStoreId
      ? period ? await getAnalysisPeriodCustomers(viewedStoreId, period, period.preset, selectedSegment) : await getCustomerKpiSegmentCustomers(viewedStoreId, workspaceMonth, selectedSegment)
      : [];
    const segmentItems: CareItem[] = customers.map((customer) => ({
      customerId: customer.customerId,
      name: customer.customerName,
      phoneLabel: phoneLabel(customer.customerPhone),
      reason: config.description,
      meta: `統計日期 ${periodLabel}`,
      staffName: customer.assignedStaffName,
      lastFollowUpText: followUpText(customer.lastFollowUp),
      script: selectedSegment.includes("return") ? SCRIPTS.inactive : SCRIPTS.general,
      readOnly: isViewMode,
    }));

    return (
      <PageShell compact>
        <PageHeader compact
          title="顧客經營"
          subtitle={`${periodLabel}｜${config.title}`}
          actions={
            <Link
              href={period ? `/dashboard/reports?startDate=${period.startDate}&endDate=${period.endDate}&preset=${period.preset}` : `/dashboard/reports?month=${workspaceMonth}`}
              className="rounded-md border border-earth-200 bg-white px-3 py-1.5 text-xs font-medium text-earth-700 hover:bg-earth-50"
            >
              返回營運分析
            </Link>
          }
        />
        <CareSection
          title={config.title}
          description={config.description}
          emptyText={`${periodLabel} 沒有符合此條件的顧客。`}
          items={segmentItems}
          totalCount={segmentItems.length}
        />
      </PageShell>
    );
  }

  // 與 AI 數位店長日報共用同一組查詢與分區順序（customer-care-summary）。
  const sources = viewedStoreId ? await loadSteamfootCareSources(queryUser, viewedStoreId, workspaceMonth) : null;
  const overview = sources?.overview ?? await getCustomerCareOverview(queryUser, viewedStoreId);
  const monthlyUnconverted = sources?.monthlyUnconverted ?? [];
  const birthdayCustomers = sources?.birthdayCustomers ?? [];
  const cancelledCustomers = sources?.cancelledCustomers ?? [];
  const { trialFollowUps, inactiveCustomers, lowSessionCustomers, expiringPlanCustomers } =
    overview;

  // E6-AI 自主關懷的狀況與近 14 天成果（只讀，與首頁、提醒管理、日報同一來源）；讀取失敗時不顯示 AI 狀況（不影響顧客名單）。
  const aiCareData = viewedStoreId ? await readSteamfootAiCare(viewedStoreId, inactiveCustomers).catch(() => null) : null;
  const careOffers = aiCareData?.offers ?? {};

  // ---- 各區轉成統一顯示模型 ----
  const trialItems: CareItem[] = trialFollowUps.map((r) => ({
    customerId: r.customerId,
    name: r.customerName,
    phoneLabel: phoneLabel(r.customerPhone),
    reason: "體驗後尚未轉正式方案",
    meta: [
      r.trialPaidAt ? `體驗 ${dateOnly(r.trialPaidAt)}` : null,
      `NT$ ${r.trialAmount.toLocaleString()}`,
    ]
      .filter(Boolean)
      .join("｜"),
    staffName: r.assignedStaffName,
    lastFollowUpText: followUpText(r.lastFollowUp),
    script: SCRIPTS.trial,
  }));

  const inactiveItems: CareItem[] = inactiveCustomers.map((r) => {
    const text = inactiveCareText(r, dateOnly(r.lastVisitAt));
    return {
      customerId: r.customerId,
      name: r.customerName,
      phoneLabel: phoneLabel(r.phone),
      reason: text.reason,
      meta: text.meta,
      staffName: r.assignedStaffName,
      lastFollowUpText: followUpText(r.lastFollowUp),
      script: text.noPlan ? SCRIPTS.inactiveNoPlan : SCRIPTS.inactive,
    };
  });

  const lowItems: CareItem[] = lowSessionCustomers.map((r) => ({
    customerId: r.customerId,
    name: r.customerName,
    phoneLabel: phoneLabel(r.phone),
    reason:
      r.validPackageSessions === 1
        ? "剩 1 堂,建議提前關心續約"
        : `剩 ${r.validPackageSessions} 堂,可提前安排後續`,
    meta: null,
    staffName: r.assignedStaffName,
    lastFollowUpText: followUpText(r.lastFollowUp),
    script: SCRIPTS.low,
  }));

  const expiringItems: CareItem[] = expiringPlanCustomers.map((r) => ({
    customerId: r.customerId,
    name: r.customerName,
    phoneLabel: phoneLabel(r.phone),
    reason:
      r.daysUntilExpiry === 0
        ? `今天到期,仍有 ${r.remainingSessions} 堂`
        : `${r.daysUntilExpiry} 天後到期,仍有 ${r.remainingSessions} 堂`,
    meta: `到期 ${dateOnly(r.expiryDate)}｜有效共 ${r.validPackageSessions} 堂`,
    staffName: r.assignedStaffName,
    lastFollowUpText: followUpText(r.lastFollowUp),
    script: SCRIPTS.expiring,
  }));

  const monthlyUnconvertedItems: CareItem[] = monthlyUnconverted.map((r) => ({
    customerId: r.customerId,
    name: r.customerName,
    phoneLabel: phoneLabel(r.customerPhone),
    reason: "本月完成體驗・尚未購買正式方案",
    meta: `體驗完成 ${dateOnly(r.trialCompletedAt)}`,
    staffName: r.assignedStaffName,
    lastFollowUpText: r.lastFollowUp
      ? `最後追蹤：${r.lastFollowUp.createdByName}・${formatRelativeDaysTW(r.lastFollowUp.createdAt)}`
      : null,
    script: SCRIPTS.trial,
    readOnly: isViewMode,
  }));

  const birthdayItems: CareItem[] = birthdayCustomers.map((r) => ({
    customerId: r.customerId,
    name: r.customerName,
    phoneLabel: phoneLabel(r.customerPhone),
    reason: "本月生日，適合送上祝福",
    meta: `生日 ${String(r.birthday.getUTCMonth() + 1).padStart(2, "0")}/${String(r.birthday.getUTCDate()).padStart(2, "0")}`,
    staffName: r.assignedStaffName,
    lastFollowUpText: r.lastFollowUp
      ? `最後追蹤：${r.lastFollowUp.createdByName}・${formatRelativeDaysTW(r.lastFollowUp.createdAt)}`
      : null,
    script: SCRIPTS.birthday,
    readOnly: isViewMode,
  }));

  // 取消後未再預約：只列紀錄上的事實（原預約日、取消來源），不推測取消原因，也不自動發送。
  const cancelledItems: CareItem[] = cancelledCustomers.map((r) => ({
    customerId: r.customerId,
    name: r.customerName,
    phoneLabel: phoneLabel(r.phone),
    reason: r.kind === "trial" ? "體驗預約取消後未再預約，尚未到店" : "取消後未再預約，目前沒有可用方案",
    meta: [`原預約 ${r.bookingDate.replaceAll("-", "/")} ${r.slotTime}`, CANCELLED_SOURCE_LABELS[r.source], r.cancelledCount > 1 ? `近 60 天取消 ${r.cancelledCount} 次` : null].filter(Boolean).join("｜"),
    staffName: r.assignedStaffName,
    lastFollowUpText: null,
    script: r.kind === "trial" ? SCRIPTS.cancelledTrial : SCRIPTS.cancelledMember,
  }));

  const sectionContent: Record<SteamfootCareSectionKey, { description: string; emptyText: string; items: CareItem[] }> = {
    birthday: { description: "送上生日祝福。", emptyText: "本月沒有待祝福顧客。", items: birthdayItems },
    monthlyTrial: { description: "尚未購買正式方案。", emptyText: "本月沒有待關懷體驗顧客。", items: monthlyUnconvertedItems },
    inactive: { description: "有方案超過 30 天未到店；套票用完或到期的熟客，依平常到店週期提早提醒（14～30 天）。", emptyText: "目前沒有需要回店關懷的顧客。", items: inactiveItems },
    cancelled: { description: "原預約日已過 7 天仍未再預約；體驗未到店，或會員目前沒有可用方案。", emptyText: "目前沒有取消後未再預約的顧客。", items: cancelledItems },
    low: { description: "確認剩餘堂數。", emptyText: "目前沒有低額度提醒。", items: lowItems },
    expiring: { description: "提早安排使用或續約。", emptyText: "目前沒有到期提醒。", items: expiringItems },
    otherTrial: { description: "體驗已收款但尚未購買正式方案；保留供篩選與人工聯絡，不列為每日待辦。", emptyText: "目前沒有其他待關懷體驗顧客。", items: trialItems.filter(item => !monthlyUnconvertedItems.some(current => current.customerId === item.customerId)) },
  };

  return (
    <PageShell compact>
      <PageHeader compact
        title="顧客經營"
        subtitle="今天要關心誰,一頁看懂。"
        actions={
          <Link
            href="/dashboard/customers"
            className="rounded-md border border-earth-200 bg-white px-3 py-1.5 text-xs font-medium text-earth-700 hover:bg-earth-50"
          >
            顧客管理
          </Link>
        }
      />

      {viewedStoreId && <CareWorkspaceServer storeId={viewedStoreId} module="steamfoot" month={workspaceMonth} readOnly={isViewMode} canFollowUp={canFollowUp} canBook={canBook} careOffers={careOffers} aiCare={aiCareData?.summary ?? { on: null, days: CARE_AUTO_TRACK_DAYS, needsYou: 0, cared: 0, visited: 0, available: false }} sections={STEAMFOOT_CARE_SECTIONS.map(({ key, reason, title }) => ({ reason, title, ...sectionContent[key] }))}/>}
    </PageShell>
  );
}

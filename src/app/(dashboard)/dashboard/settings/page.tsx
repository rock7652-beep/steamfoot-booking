import { getStoreFeaturePresentation } from "@/lib/feature-gate";
import { SteamBookingCutoffRow } from "@/components/settings/steam-booking-cutoff-row";
import { readSteamBookingLeadMinutes } from "@/server/services/steam-booking-cutoff";
import {resolveBookingLineEntry} from "@/server/services/booking-line-entry";
import {PublicBookingLinkRow} from "@/components/settings/public-booking-link-row";
import { CustomerLabelsSettings } from "@/components/customer-labels";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { getCurrentUser } from "@/lib/session";
import { checkPermission } from "@/lib/permissions";
import { getTrialSettings } from "@/lib/shop-config";
import { getActiveStoreForRead } from "@/lib/store";
import { getCurrentStorePlan } from "@/lib/store-plan";
import { getCachedShopConfig, getCachedBusinessHours } from "@/lib/query-cache";
import { listReminderRules } from "@/server/queries/reminder";
import { PRICING_PLAN_INFO } from "@/lib/feature-flags";
import { FEATURES } from "@/lib/feature-flags";
import { FeatureEntry } from "@/components/feature-presentation";
import { prisma } from "@/lib/db";
import { notFound, redirect } from "next/navigation";
import { DashboardLink as Link } from "@/components/dashboard-link";
import { PageShell, PageHeader } from "@/components/desktop";
import { SettingsListRow, SettingsModuleWorkspace, SettingsPanel } from "@/components/settings";
import RemindersPage from "../reminders/page";

/**
 * /dashboard/settings — 設定控制台（PR5 重構）
 *
 * 從「卡片式入口頁」升級成桌機三欄控制台：
 *   左欄：分類導覽（3 類 / 5 項）
 *   中欄：5 張設定卡，每張含目前狀態 summary + 主/次入口
 *   右欄：快速操作 + 系統資訊
 *
 * 資料策略（遵守 PR5 spec「不可大幅增加首頁 query 負擔」）：
 *   - 所有 summary 都走既有 query，並行取得
 *   - 取不到資料時以保守字串取代，不報錯
 */
interface SettingsPageProps {
  searchParams: Promise<Record<string, string | undefined>>;
}

export default async function SettingsIndexPage({ searchParams }: SettingsPageProps) {
  const params = await searchParams;
  const user = await getCurrentUser();
  if (!user) return null;
  if (user.role !== "ADMIN" && user.role !== "OWNER" && user.role !== "MANAGER" && user.role !== "STAFF" && user.role !== "PARTNER") {
    notFound();
  }

  const activeStoreId = await getActiveStoreForRead(user);

  if (!activeStoreId) {
    const canManageHeadquarters = user.role === "OWNER" || user.role === "ADMIN";

    return (
      <PageShell className="flex w-full min-w-0 flex-col gap-3 py-4">
        <PageHeader
          title="總部設定"
          subtitle="管理跨店系統設定；單店設定請先切換到特定店舖"
        />
        {canManageHeadquarters ? (
          <div className="grid gap-3 md:grid-cols-2">
            <section className="rounded-xl border border-earth-200 bg-white p-5 shadow-sm">
              <h2 className="text-base font-semibold text-earth-900">LINE 官方帳號管理</h2>
              <p className="mt-2 text-sm leading-relaxed text-earth-500">
                查看竹北、新竹與台中分店的 LINE 通知狀態，並可一次重新驗證。
              </p>
              <Link
                href="/dashboard/settings/line-official-accounts"
                className="mt-4 inline-flex h-9 items-center rounded-lg bg-primary-600 px-4 text-sm font-medium text-white hover:bg-primary-700"
              >
                進入 LINE 官方帳號管理
              </Link>
            </section>
            {user.role === "ADMIN" ? (
              <section className="rounded-xl border border-earth-200 bg-white p-5 shadow-sm">
                <h2 className="text-base font-semibold text-earth-900">品牌智能 AI</h2>
                <p className="mt-2 text-sm leading-relaxed text-earth-500">
                  官方 LINE 智能客服的即時開關、服務狀態、用量與預估成本。
                </p>
                <Link
                  href="/dashboard/settings/brand-ai"
                  className="mt-4 inline-flex h-11 items-center rounded-lg bg-primary-600 px-4 text-sm font-medium text-white hover:bg-primary-700"
                >
                  進入品牌智能 AI
                </Link>
              </section>
            ) : null}
          </div>
        ) : (
          <div className="rounded-xl border border-earth-200 bg-white p-8 text-center">
            <p className="text-sm text-earth-500">
              全部分店模式不顯示或儲存單店設定，請先選擇特定店舖。
            </p>
          </div>
        )}
      </PageShell>
    );
  }

  const industry = await getStoreIndustryModule(activeStoreId);
  if (industry === "course") redirect("/dashboard/courses?view=settings");
  const canManageTrial = await checkPermission(
    user.role,
    user.staffId,
    "trial.manage",
  );


  const [
    plan,
    shopConfig,
    rules,
    weeklyHours,
    store,
    trialSettings,
    canHours,
    canPayment,
    canBooking,
    canDuty,
    canReadCustomers,
    steamLeadMinutes,
  ] = await Promise.all([
    getCurrentStorePlan().catch(() => "EXPERIENCE" as const),
    getCachedShopConfig(activeStoreId).catch(() => ({
      dutySchedulingEnabled: false,
      bankName: null as string | null,
      bankCode: null as string | null,
      bankAccountNumber: null as string | null,
      lineOfficialUrl: null as string | null,
      referralShareTemplate: null as string | null,
    })),
    listReminderRules(activeStoreId).catch(() => []),
    getCachedBusinessHours(activeStoreId).catch(() => []),
    prisma.store.findUnique({
      where: { id: activeStoreId },
      select: { name: true, slug: true },
    }),
    getTrialSettings(activeStoreId).catch(() => null),
    checkPermission(user.role, user.staffId, "business_hours.manage"),
    checkPermission(user.role, user.staffId, "plans.edit"),
    checkPermission(user.role, user.staffId, "booking.read"),
    checkPermission(user.role, user.staffId, "duty.manage"),
    checkPermission(user.role, user.staffId, "customer.read"),
    industry === "steamfoot" ? readSteamBookingLeadMinutes(activeStoreId) : Promise.resolve(30),
  ]);


  // Independent AI product: SaaS-only stores (HIDDEN) never see the section.
  const aiButlerPresentation = industry === "steamfoot" && canHours
    ? await getStoreFeaturePresentation(activeStoreId, FEATURES.AI_BUTLER).catch(() => "HIDDEN" as const)
    : "HIDDEN";
  const planInfo = PRICING_PLAN_INFO[plan];
  const planLabel = planInfo?.label ?? plan;
  const openDays = weeklyHours.filter((h) => h.isOpen);
  const sampleOpen = openDays[0];
  const hoursLine = sampleOpen
    ? `${sampleOpen.openTime}–${sampleOpen.closeTime}・每週 ${openDays.length} 天`
    : weeklyHours.length === 0
      ? "未設定"
      : "目前全週未開放";
  const dutyOn = shopConfig.dutySchedulingEnabled;
  const totalRules = rules.length;
  const enabledRules = rules.filter((rule) => rule.isEnabled).length;
  const remindersLine = totalRules === 0 ? "未建立規則" : `${enabledRules} / ${totalRules} 規則開啟`;
  const storeName = store?.name ?? "—";
  const bankLine = shopConfig.bankAccountNumber
    ? `${shopConfig.bankName || "銀行帳戶"}・末四碼 ${shopConfig.bankAccountNumber.slice(-4)}`
    : "未設定";
  const trialLine = trialSettings
    ? `${trialSettings.trialEnabled ? "開啟" : "關閉"}・預設 NT$ ${trialSettings.trialDefaultPrice}`
    : "未設定";

  // Feature availability never grants a staff permission required by the destination page.
  const commonNotificationRows = (
    <>
      {industry === "steamfoot" && canBooking && <p className="px-4 py-3 text-sm text-earth-600">門市小鈴噹持續接收營運通知；提示音可在小鈴噹內調整。</p>}
      <CustomerLabelsSettings />
      {canHours ? (
        <FeatureEntry feature={FEATURES.LINE_REMINDER} label="提醒管理">
          <SettingsListRow title="提醒管理" summary={remindersLine} href="/dashboard/settings?section=notifications&panel=reminders&panelQuery=tab%3Dcustomer" action="管理" />
        </FeatureEntry>
      ) : null}
      {canPayment ? (
        <>
          <FeatureEntry feature={FEATURES.REFERRAL_SHARE} label="推薦分享">
            <SettingsListRow
              title="推薦分享"
              summary={"referralShareTemplate" in shopConfig && shopConfig.referralShareTemplate ? "已自訂" : "系統預設"}
              href="/dashboard/settings/referral-share"
              action="編輯"
            />
          </FeatureEntry>
          <FeatureEntry feature={FEATURES.DIGITAL_BUTLER} label="LINE 自動回覆">
            <SettingsListRow title="LINE 自動回覆" summary="已開通" href="/dashboard/settings/digital-butler" action="管理" />
          </FeatureEntry>
        </>
      ) : null}
      {canReadCustomers ? (
        <FeatureEntry feature={FEATURES.DIGITAL_BUTLER} label="LINE 自動回覆名單">
          <SettingsListRow title="LINE 自動回覆名單" summary="查看顧客互動名單" href="/dashboard/digital-butler/leads" action="查看" />
        </FeatureEntry>
      ) : null}
    </>
  );

  const sections = [
        {
          id: "booking",
          label: "營業與預約",
          content: (
            <>
              <SettingsListRow title="預約開放設定" summary={hoursLine} href="/dashboard/settings/hours" action="修改" />
              {industry === "steamfoot" && <SteamBookingCutoffRow key={activeStoreId} storeId={activeStoreId} initialMinutes={steamLeadMinutes} canEdit={canHours} />}
              <SettingsListRow title="值班聯動" summary={dutyOn ? "開啟・依值班開放預約" : "關閉"} href="/dashboard/settings/duty" action="設定" />
            </>
          ),
        },
        {
          id: "payment",
          label: "收款與體驗",
          content: (
            <>
              <PublicBookingLinkRow href={store?.slug?resolveBookingLineEntry(store.slug)?.url??null:null}/>
              <SettingsListRow title="銀行轉帳資訊" summary={bankLine} href="/dashboard/settings/payment" action="修改" />
              {canManageTrial ? <SettingsListRow title="體驗設定" summary={trialLine} href="/dashboard/settings/trial" action="修改" /> : null}
            </>
          ),
        },
        {
          id: "notifications",
          label: "通知與顧客經營",
          content: commonNotificationRows,
        },
        ...(canHours && aiButlerPresentation !== "HIDDEN" ? [{
          id: "ai",
          label: "AI 數位管家",
          content: (
            <FeatureEntry feature={FEATURES.AI_BUTLER} label="AI 數位管家">
              <SettingsListRow title="AI 數位管家" summary="開關、服務時間、服務方式、工作權限與門市知識" href="/dashboard/settings/ai-butler" action="設定" />
            </FeatureEntry>
          ),
        }] : []),
        {
          id: "subscription",
          label: "系統方案與用量",
          content: (
            <SettingsListRow title="店家系統方案" summary={planLabel} href="/dashboard/settings/plans" action="查看" />
          ),
        },
      ];

  return (
    <PageShell className="flex w-full min-w-0 flex-col gap-3 py-4">
      <PageHeader
        title="設定"
        subtitle="店長控制台 · 查看狀態，需要修改時再進入"
      />
      <SettingsModuleWorkspace
        moduleLabel={"蒸足模組"}
        storeName={storeName}
        sections={sections}
      />

      {params.panel === "reminders" ? (
        <SettingsPanel title="提醒管理" sourceHref="/dashboard/reminders">
          <RemindersPage
            searchParams={Promise.resolve(
              Object.fromEntries(new URLSearchParams(params.panelQuery ?? "tab=customer")),
            )}
          />
        </SettingsPanel>
      ) : null}
    </PageShell>
  );
}

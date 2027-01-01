import {prefetchInitialStoreNoticeSummary} from '@/server/services/initial-store-notice-summary';
import { CoursePersonnelLabelProvider } from "@/components/course-personnel-label";
import { readCoursePersonnelLabel } from "@/server/services/course-personnel-label";
import {BeautySetupNavigation} from '@/components/beauty/setup-navigation';
import {beautyChargeRulesEnabled} from '@/server/beauty/charge-runtime';
import { getStoreFeaturePresentations } from "@/lib/feature-gate";
import { settingsStep, traceSettingsRead } from "@/server/services/settings-timing";
import {sportsNativePreview} from "@/lib/sports-native-preview";
import { resolveOperationAuditScope } from "@/server/services/store-operation-audit-access";
import { RosterPreviewDiagnosticsProvider } from "@/components/admin/roster-preview-diagnostics";
import { allowModuleRosterPreviewDiagnostics } from "@/lib/module-roster-preview-diagnostics";
import { coreFeatureForDashboardPath } from "@/lib/core-feature-permissions";
import { Suspense } from "react";
import { ReturnToHqButton } from "@/components/return-to-hq-button";
import { isHqStoreView } from "@/lib/hq-store-view";
import { CourseSetupGuide } from "@/components/admin/course-setup-guide";
import { getCourseSetup } from "@/server/queries/course-setup";
import { canReadInventoryFinance } from "@/server/inventory-finance-access";
import { isHqPlatformPath } from "@/lib/hq-navigation";
import { FeaturePresentationProvider } from "@/components/feature-presentation";
import { CustomerLabelsProvider } from "@/components/customer-labels";
import { loadCustomerLabels } from "@/server/actions/customer-labels";
import { isOperationGuidePreview } from "@/lib/operation-guide-preview";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { redirect, notFound } from "next/navigation";
import { AppError } from "@/lib/errors";
import { cookies, headers } from "next/headers";
import { getCurrentUser, requireHqStoreSwitchActor } from "@/lib/session";
import { logoutAction } from "@/server/actions/auth";
import { getUserPermissions, ROLE_LABELS, checkPermission, isStaffRole } from "@/lib/permissions";
import { getCachedStorePlan, getCachedTrialStatus } from "@/lib/query-cache";
import { getActiveStoreForRead, getStoreOptions } from "@/lib/store";
import { OperationAuditAccessProvider } from "@/components/operation-audit-access";
import { OperationScope } from "@/components/operations/operation-scope";
import DashboardShell from "@/components/dashboard-shell-with-hq-line";
import { LogoutButton } from "@/components/logout-button";
import { SubscriptionStatusBanner } from "@/components/subscription-status-banner";
import { trialRetentionMessage } from "@/lib/trial-retention";
import { StoreOperatingStatusBanner } from "@/components/store-operating-status-banner";
import { ViewModeBanner } from "@/components/view-mode-banner";
import { prisma } from "@/lib/db";
import { computeLifecycle } from "@/lib/subscription-lifecycle";
import { toLocalDateStr } from "@/lib/date-utils";
import { FEATURES } from "@/lib/feature-flags";
import { hasStoreFeature, requireStoreFeature } from "@/lib/feature-gate";
import { ACCESSIBLE_STORE_OPERATING_STATUSES, type StoreOperatingStatus } from "@/lib/store-operating-status";
import {
  resolveStoreViewContext,
  type StoreViewContext,
  type ViewableStoreOption,
} from "@/lib/store-organization";
import type { IndustryModuleId } from "@/lib/industry-modules";
import { PreviewNavigationReporter } from "@/components/device-preview/preview-navigation-reporter";
import { ErrorState } from "@/components/ui/error-state";

async function readDashboardLayout({
  children,
  hqPlatform = false,
}: {
  children: React.ReactNode;
  hqPlatform?: boolean;
}) {
  let user: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    user = await settingsStep("authorization", getCurrentUser);
  } catch (error) {
    if (!(error instanceof AppError) || !["FORBIDDEN", "NOT_FOUND"].includes(error.code)) throw error;
    // The old selection may have been disabled/deleted. Expose only recovery,
    // never selected-store content or platform data under an invalid scope.
    try { await requireHqStoreSwitchActor(); } catch { throw error; }
    return <main className="mx-auto max-w-lg space-y-4 p-6"><p>目前店舖已停用或無法存取，請返回總部重新選擇。</p><ReturnToHqButton /></main>;
  }
  if (!user) {
    redirect("/hq/login");
  }
  hqPlatform = hqPlatform || (user.role === "ADMIN" && isHqPlatformPath((await headers()).get("x-next-pathname") ?? ""));
  if (hqPlatform && user.role !== "ADMIN") redirect("/hq/login");
  if (hqPlatform && await isHqStoreView(user)) redirect("/hq/dashboard");
  if (user.role === "CUSTOMER") {
    // B7-4: 顧客不可進後台，導回所屬店
    const { cookies: getCookies } = await import("next/headers");
    const ck = await getCookies();
    const slug = ck.get("store-slug")?.value ?? "zhubei";
    redirect(`/s/${slug}/book`);
  }

  if (hqPlatform && !(await checkPermission(user.role, user.staffId, "staff.manage"))) notFound();

  // Resolve store access before any store-scoped layout reads. Expected access
  // denials must be rendered on the server: production error boundaries receive
  // a redacted message and cannot reliably identify AppError codes.
  let activeStoreId: string | null;
  try {
    activeStoreId = await settingsStep("store_scope", () => getActiveStoreForRead(user!));
  } catch (error) {
    if (!(error instanceof AppError) || !["FORBIDDEN", "NOT_FOUND"].includes(error.code)) throw error;
    const ownStore = user.storeId ? await prisma.store.findFirst({
      where: { id: user.storeId, operatingStatus: { in: ACCESSIBLE_STORE_OPERATING_STATUSES } },
      select: { slug: true },
    }) : null;
    return <main className="mx-auto max-w-lg p-6">
      <ErrorState
        title="無法存取此店舖"
        description="此店舖無法存取，或您沒有查看權限。請返回自己的店舖，或聯繫管理員。"
        backHref={ownStore ? `/s/${encodeURIComponent(ownStore.slug)}/admin/dashboard` : user.role === "ADMIN" ? "/hq/dashboard" : "/login"}
        backLabel={ownStore ? "返回自己的店舖" : user.role === "ADMIN" ? "返回總部" : "重新登入"}
        backReload
      />
    </main>;
  }

  const [auditScope, permissions, storeOptions] = await Promise.all([
    settingsStep("read_audit", () => resolveOperationAuditScope(user!)),
    settingsStep("read_permissions", () => getUserPermissions(user!.role, user!.staffId)),
    settingsStep("read_scope", () => getStoreOptions(user!)),
  ]);
  const canViewAudit = Boolean(auditScope);
  const roleLabel = ROLE_LABELS[user.role] ?? "";
  const isAdmin = user.role === "ADMIN";
  // Legacy sidebar ownerOnly means backend identity; individual permissions still control each item.
  const isOwnerLevel = isStaffRole(user.role);

  // Source of truth: Store.plan (PricingPlan)
  if (isAdmin && activeStoreId && !storeOptions.some(store => store.id === activeStoreId)) {
    const archived = await prisma.store.findUnique({ where: { id: activeStoreId }, select: { id: true, slug: true, name: true, isDefault: true, archivedAt: true } });
    if (archived?.archivedAt) storeOptions.push({ id: archived.id, slug: archived.slug, name: archived.name, isDefault: archived.isDefault, isArchived: true });
  }
  const routeFeature = coreFeatureForDashboardPath((await headers()).get("x-next-pathname") ?? "");
  if (!hqPlatform && activeStoreId && routeFeature) await requireStoreFeature(activeStoreId, routeFeature);
  const industryModule = !hqPlatform && activeStoreId ? await settingsStep("module_check", () => getStoreIndustryModule(activeStoreId!)) : "steamfoot";
  // Course stores must not enter legacy Steamfoot/SPA dashboard reads while
  // the remaining course-specific areas are being delivered.
  if (industryModule === "course") {
    const isOwnerChildStoreView =
      user.role === "OWNER" && !!user.storeId && activeStoreId !== user.storeId;
    if (user.role !== "ADMIN" && !isOwnerChildStoreView) {
      const {prisma}=await import("@/lib/db");
      if (!await prisma.staff.findFirst({where:{id:user.staffId ?? "",storeId:activeStoreId!,userId:user.id,status:"ACTIVE"}})) notFound();
    }
    const requestedPath = (await headers()).get("x-next-pathname") ?? "";
    if (!/\/dashboard\/?$/.test(requestedPath) && !/\/dashboard\/(?:add-ons\/?$|settings\/add-ons\/?$|image-announcements\/?$|work-orders(?:\/|$)|inventory(?:\/|$)|image-announcements\/?$|courses(?:\/|$)|customers\/merge\/?$|duty(?:\/\d{4}-\d{2}-\d{2})?\/?$|settings\/(?:duty|trial|referral-share|digital-butler)\/?$|staff(?:\/[^/]+\/edit)?\/?$|teachers\/?$|cashbook(?:\/new|\/[^/]+\/edit)?\/?$|cash-drawer\/?$|revenue\/?$|transactions\/?$|data-export\/?$|growth(?:\/consumption)?\/?$|digital-butler\/leads\/?$|reconciliation\/?$|store-revenue\/?$|service-fee-calculator\/?$|guide\/?$|frontend-preview\/?$|device-preview\/?$|operation-audits\/?$)/.test(requestedPath)) {
      redirect("/dashboard/courses");
    }
  }
  // ADMIN 看到的 plan：切到特定店時用該店 plan，全部分店時解鎖全部功能（ALLIANCE）
  // OWNER/PARTNER：用自己店的 plan
  // 走 unstable_cache（60s TTL, tag: "store-plan"）— 之前直接呼叫
  // getStorePlanById 是同步阻塞，每次切頁都打一次 prisma，現在多人切頁
  // 共享 cache。Mutation 路徑已透過 revalidation.ts 失效對應 tag。
  const effectiveStoreId = hqPlatform ? undefined : activeStoreId ?? undefined;
  // Prefetch only a bounded authorized count; notification details remain lazy.
  const noticeEnabledPromise=(async()=>{
  return !hqPlatform && !!effectiveStoreId && permissions.includes("booking.read") &&
    (industryModule==="course" || industryModule==="steamfoot" || (industryModule==="beauty" && process.env.BEAUTY_MODULE_ENABLED==="1"));
  })();
  const initialNoticeSummaryReaderPromise=noticeEnabledPromise.then(enabled=>enabled&&effectiveStoreId?prefetchInitialStoreNoticeSummary(industryModule,effectiveStoreId):async()=>null);
  // These reads depend on the already authorized store and module, but not on
  // one another. Keep their existing gates and failure behavior while avoiding
  // three consecutive round trips before the dashboard can render.
  const [trialStatus, pricingPlan, featureStates] = await Promise.all([
    hqPlatform ? undefined : industryModule === "course"
      ? settingsStep("read_trial", async () => (await import("@/lib/shop-config")).getTrialStatus(activeStoreId ?? undefined))
      : settingsStep("read_trial", () => getCachedTrialStatus(activeStoreId ?? undefined)),
    isAdmin && (hqPlatform || !activeStoreId)
      ? ("ALLIANCE" as const)
      : effectiveStoreId
        ? settingsStep("read_plan", () => getCachedStorePlan(effectiveStoreId))
        : ("EXPERIENCE" as const),
    effectiveStoreId
      ? settingsStep("read_features", () => getStoreFeaturePresentations(effectiveStoreId))
      // HQ opens a store selector; page and iframe enforce the selected store's grant.
      : {
        [FEATURES.BASIC_REPORTS]: isAdmin ? "ENABLED" as const : "LOCKED" as const,
        [FEATURES.FRONTEND_PREVIEW]: isAdmin ? "ENABLED" as const : "LOCKED" as const,
      },
  ]);
  const effectiveFeatures = Object.fromEntries(Object.entries(featureStates).map(([feature, state]) => [feature, state === "ENABLED"]));


  // 讀取 store-slug 用於 logout redirect（ADMIN 不帶 slug，回 /）
  const ckStore = await cookies();
  const dashStoreSlug = !isAdmin ? (ckStore.get("store-slug")?.value ?? null) : null;

  // §5 訂閱到期 / 暫停登入提醒（衍生狀態）。
  // 只 select status + expiresAt（既有欄位）→ prod-safe（不碰 #295 新欄位）；
  // 查詢失敗不影響後台（提醒非關鍵功能）。本階段只提醒、不限制操作。
  let subBannerState: "EXPIRED" | "SUSPENDED" | null = null;
  let operatingStatus: StoreOperatingStatus | null = null;
  let storeName: string | null = null;
  let storeViewContext: StoreViewContext | null = null;
  let viewableStores: ViewableStoreOption[] = [];
  let multiStoreEnabled = false;
  let industryModuleId: IndustryModuleId = "steamfoot";
  if (effectiveStoreId) {
    try {
      const store = await prisma.store.findUnique({
        where: { id: effectiveStoreId },
        select: { name: true, operatingStatus: true },
      });
      storeName = store?.name ?? null;
      operatingStatus = store?.operatingStatus ?? null;
      // Reuse the authoritative module already checked for this exact active store.
      // Preserve the existing metadata fallback if the store is no longer available.
      if (store) industryModuleId = industryModule;
    } catch {
      // 忽略：店名/營運狀態失敗時使用 UI fallback
    }

    try {
      const current = await prisma.store.findUnique({
        where: { id: effectiveStoreId },
        select: { currentSubscription: { select: { status: true, expiresAt: true } } },
      });
      const sub = current?.currentSubscription ?? await prisma.storeSubscription.findFirst({
        where: { storeId: effectiveStoreId },
        orderBy: { createdAt: "desc" },
        select: { status: true, expiresAt: true },
      });
      if (sub) {
        const lc = computeLifecycle(
          { status: sub.status, expiresAt: sub.expiresAt },
          toLocalDateStr(),
        );
        if (lc.state === "EXPIRED" || lc.state === "SUSPENDED") {
          subBannerState = lc.state;
        }
      }
    } catch {
      // 忽略：提醒非關鍵功能
    }
  }

  if (user.role === "OWNER" && user.storeId) {
    multiStoreEnabled = await settingsStep("feature", () => hasStoreFeature(user!.storeId!, FEATURES.MULTI_STORE));
    viewableStores = storeOptions.map((store) => ({
      id: store.id,
      name: store.name,
      isOwnStore: store.id === user.storeId,
    }));
    storeViewContext = await settingsStep("read_scope", () => resolveStoreViewContext(user!, {
      viewedStoreId: activeStoreId,
    }));
  }

  const ownStore = user.storeId
    ? viewableStores.find((store) => store.id === user.storeId)
    : null;
  const descendantStores = viewableStores.filter((store) => !store.isOwnStore);
  const viewedStore = storeViewContext?.viewedStoreId
    ? viewableStores.find((store) => store.id === storeViewContext?.viewedStoreId)
    : null;

  const noticeInitiallyEnabled=await noticeEnabledPromise;
  const operationScope = JSON.stringify([user.id, user.role, user.staffId, activeStoreId,
    storeViewContext?.viewedStoreId, industryModule, canViewAudit, auditScope?.hq, [...permissions].sort()]);
  return (
    <OperationScope key={operationScope} scope={operationScope}>
    <FeaturePresentationProvider states={featureStates}>
    <OperationAuditAccessProvider allowed={canViewAudit} hq={auditScope?.hq ?? false}>
    <CoursePersonnelLabelProvider key={effectiveStoreId??"hq"} storeId={effectiveStoreId??""} label={industryModule==="course" && effectiveStoreId ? await readCoursePersonnelLabel(effectiveStoreId) : industryModule==="beauty"&&effectiveStoreId ? ((await readCoursePersonnelLabel(effectiveStoreId))==="老師"?"老師":null) : null}>
    <DashboardShell
      steamfootAddOnsEnabled={(industryModule==='steamfoot'&&process.env.STEAMFOOT_ADD_ONS_ENABLED==='1'&&process.env.BOOKING_PARTICIPANTS_ENABLED==='true')||(industryModule==='course'&&process.env.COURSE_ADD_ONS_ENABLED==='1')||(industryModule==='beauty'&&process.env.BEAUTY_MODULE_ENABLED==='1')}
      canViewAudit={canViewAudit}
      courseNoticeStoreId={effectiveStoreId}
      noticeInitiallyEnabled={noticeInitiallyEnabled}
      initialNoticeSummary={await (await initialNoticeSummaryReaderPromise)()}
      cashDrawerStoreId={effectiveStoreId && permissions.includes("cashDrawer.read") && effectiveFeatures[FEATURES.CASH_DRAWER] && await canReadInventoryFinance(effectiveStoreId, user) ? effectiveStoreId : undefined}
      operationGuidePreview={isOperationGuidePreview()}
      guideFitnessEnabled={industryModule === "course" && !!effectiveStoreId && isOperationGuidePreview() &&
        !!await prisma.storeFeatureEntitlement.findFirst({
          where: { storeId: effectiveStoreId, featureKey: "business.fitness", status: "ENABLED" },
          select: { storeId: true },
        })}
      hqOperationGuide={isAdmin && !effectiveStoreId && await checkPermission(user.role, user.staffId, "audit.read")}
      industryModule={industryModule}
      isOwner={isOwnerLevel}
      canOpenCourseSettings={["ADMIN", "OWNER", "PARTNER"].includes(user.role)}
      permissions={permissions}
      pricingPlan={pricingPlan}
      effectiveFeatures={effectiveFeatures}
      featureStates={featureStates}
      initialSidebarCollapsed={(await sportsNativePreview(effectiveStoreId??undefined)) && ["0", "1"].includes(ckStore.get("sports-sidebar-collapsed-v1")?.value ?? "") ? ckStore.get("sports-sidebar-collapsed-v1")?.value === "1" : undefined}
      sportsNative={(await sportsNativePreview(effectiveStoreId??undefined))}
      musicEnabled={industryModule==="course" && !!effectiveStoreId && !!await prisma.storeFeatureEntitlement.findFirst({where:{storeId:effectiveStoreId,featureKey:"business.music",status:"ENABLED"},select:{storeId:true}})}
      userName={user.name ?? ""}
      roleLabel={roleLabel}
      logoutButton={
        <form action={logoutAction}>
          {dashStoreSlug && dashStoreSlug !== "__hq__" && (
            <input type="hidden" name="storeSlug" value={dashStoreSlug} />
          )}
          <LogoutButton
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-earth-600 hover:bg-earth-50"
            iconClassName="text-earth-400"
            iconSize={14}
          />
        </form>
      }
      trialStatus={trialStatus}
      storeName={storeName}
      storeOptions={isAdmin ? storeOptions : undefined}
      activeStoreId={isAdmin ? activeStoreId : undefined}
      viewMode={
        user.role === "OWNER" && ownStore && storeViewContext
          ? {
              ownStore,
              descendantStores,
              viewedStoreId: storeViewContext.viewedStoreId ?? ownStore.id,
              multiStoreEnabled,
            }
          : undefined
      }
      industryModuleId={industryModuleId}
      notices={
        <>
          {storeViewContext?.isViewMode && viewedStore ? (
            <ViewModeBanner viewedStoreName={viewedStore.name} />
          ) : null}
          {operatingStatus ? (
            <StoreOperatingStatusBanner status={operatingStatus} />
          ) : null}
          {subBannerState ? (
            <SubscriptionStatusBanner state={subBannerState} retentionMessage={trialStatus?.retention ? trialRetentionMessage(trialStatus.retention) : undefined} />
          ) : null}
        </>
      }
    >
      <PreviewNavigationReporter />
      <CustomerLabelsProvider key={`${user.id}:${activeStoreId}:${user.role}:${user.staffId ?? ""}`} initial={permissions.includes("customer.read") ? await settingsStep("read_labels", loadCustomerLabels) : undefined}>{industryModule === "course" && !hqPlatform && activeStoreId && !storeViewContext?.isViewMode && ["OWNER", "ADMIN"].includes(user.role) && <Suspense fallback={null}><CourseSetupProgress storeId={activeStoreId} userId={user.id}/></Suspense>}
      {industryModule==='beauty'&&!hqPlatform&&!storeViewContext?.isViewMode&&activeStoreId&&beautyChargeRulesEnabled(activeStoreId)&&permissions.includes('business_hours.view')&&permissions.includes('plans.edit')&&permissions.includes('staff.view')&&<Suspense fallback={null}><BeautySetupNavigation/></Suspense>}
      <RosterPreviewDiagnosticsProvider enabled={allowModuleRosterPreviewDiagnostics(process.env, { role: user.role, storeId: activeStoreId })}>{children}</RosterPreviewDiagnosticsProvider></CustomerLabelsProvider>
    </DashboardShell>
    </CoursePersonnelLabelProvider>
    </OperationAuditAccessProvider>
    </FeaturePresentationProvider>
    </OperationScope>
  );
}

async function CourseSetupProgress({storeId,userId}:{storeId:string;userId:string}) {
  let setup:Awaited<ReturnType<typeof getCourseSetup>>|null=null;
  try { setup=await settingsStep("read_setup", () => getCourseSetup(storeId,userId)); } catch { /* Daily operations remain accessible if progress cannot load. */ }
  return setup ? <CourseSetupGuide storeId={storeId} key={storeId} {...setup} localSections/> : <p role="status" className="text-sm text-earth-600">設定進度暫時無法讀取，請稍後重新整理。</p>;
}

export default function DashboardLayout(props: Parameters<typeof readDashboardLayout>[0]) {
  return traceSettingsRead("layout", () => readDashboardLayout(props));
}

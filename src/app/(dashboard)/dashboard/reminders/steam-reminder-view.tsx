"use client";
import {ReminderSettingsScope} from "@/components/admin/reminder-settings-list";
import {LineMessagePolicy,lineMessageListClass} from "@/components/admin/line-message-policy";
import { ReminderScheduleNote } from '@/components/admin/reminder-schedule-note';
import { PlanActivationNotificationSetting } from "@/components/admin/plan-activation-notification-setting";
import type { SteamReminderData } from "@/server/queries/reminder-panel";
import { ReminderSectionPicker } from "./reminder-section-picker";
import { LineQuotaEmailSetting } from "./line-quota-email-setting";
import { WorkOrderNotificationSetting } from "@/components/admin/work-order-notification-setting";
import { TrialCareCard } from "./trial-care-card";
import { ReturnCareCard } from "./return-care-card";
import { defaultTrialCareRules, readTrialCareRules } from "@/lib/trial-care";
import { FeatureGate } from "@/components/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import { DashboardLink as Link } from "@/components/dashboard-link";
import { PageShell, PageHeader } from "@/components/desktop";
import { CronRunBanner } from "./cron-run-banner";
import { StoreLineHealthCard } from "./store-line-health-card";
import { SimpleSessionBalanceReminders } from "./simple-session-balance-reminders";
import { LineNotificationRecipientsCard } from "./line-notification-recipients-card";
import { PackageLineCardReminderSettingCard } from "./package-line-card-reminder-setting-card";
import { TrialLineCardReminderSettingCard } from "./trial-line-card-reminder-setting-card";
import { PlanExpiryReminderSettingCard } from "./plan-expiry-reminder-setting-card";
import { ReminderTabs } from "./reminder-tabs";
import { NotificationLogList } from "./notification-log-list";
export function SteamReminderView({ data }: { data: SteamReminderData }) {
  const { storeId, plan, params, activeTab, workOrdersEnabled, previewBlocked, health, quotaEmail, customerSection } = data;
  const enabled = true;
  let content;
  if (data.content.kind === "manager") {
    const { recipients, managerReport } = data.content;
    content = (
      <LineNotificationRecipientsCard storeId={storeId} key={storeId} recipients={recipients} readOnly={data.readOnly} showHeading={false} managerReport={managerReport} />
    );
  } else if (data.content.kind === "logs") {
    content = (
      <NotificationLogList
        data={data.content.logs}
        params={params}
      />
    );
  } else {
    const { state, balance, packageBody, trial, expiry, cron, care, careLogs, careStore, workOrderEnabled, activationEnabled, returnCare } = data.content;
    content = (
      <><LineMessagePolicy preview={previewBlocked} paused={data.deliveryPaused} resumeAt={data.deliveryResumeAt}/><ReminderSectionPicker key={storeId} initial={customerSection} sections={[
        { key: "booking-reminders", label: "預約前提醒", content: (

          <section className="min-w-0">
            {!previewBlocked && <CronRunBanner data={cron} />}
            <div className={lineMessageListClass}>
              <PackageLineCardReminderSettingCard key={`${storeId}-package`} initialBody={packageBody} hasMapLink={!!trial.mapUrl} initialEnabled={state.packageBookingEnabled} />
              <TrialLineCardReminderSettingCard key={`${storeId}-trial`} initialBody={trial.body} initialMapUrl={trial.mapUrl} initialEnabled={state.trialBookingEnabled} />
            </div>
          </section>
        ) },
        { key: "trial-care", label: "體驗後關懷", content: (
          <section className="min-w-0">
            <TrialCareCard key={`${storeId}-${care?.updatedAt.toISOString() ?? "new"}`} storeId={storeId} storeName={careStore.name} initialEnabled={care?.enabled ?? false} initialRules={care ? readTrialCareRules(care.rules) : defaultTrialCareRules()} logs={careLogs.map(log => ({ id: log.id, customerId: log.customerId, customerName: log.customer.name, stage: log.stage, status: log.status, reason: log.reason, createdAt: log.createdAt.toISOString() }))} />
          </section>
        ) },
        // HQ 三態：顧客經營為 HIDDEN 時不顯示此項。
        ...(returnCare.hidden ? [] : [{ key: "return-care", label: "AI 自動關懷", content: (
          <section className="min-w-0">
            <ReturnCareCard key={`${storeId}-${returnCare.on}`} storeId={storeId} storeName={careStore.name} panel={returnCare} readOnly={data.readOnly} />
          </section>
        ) }]),
        { key: "plan-reminders", label: "方案提醒", content: (
          <section className="min-w-0">
            <PlanActivationNotificationSetting key={`${storeId}-activation`} storeId={storeId} initialEnabled={activationEnabled} readOnly={data.readOnly}/>
            <div className={lineMessageListClass}>
              <SimpleSessionBalanceReminders key={`${storeId}-balance`} initialSetting={balance} />
              <PlanExpiryReminderSettingCard key={`${storeId}-expiry`} initialEnabled={expiry} />
            </div>
          </section>
        ) },
        ...(workOrdersEnabled ? [{ key: "work-orders", label: "工單取件提醒", content: <WorkOrderNotificationSetting initialEnabled={workOrderEnabled} /> }] : []),
      ]} /></>
    );
  }
  const tabIntro =
    activeTab === "manager"
      ? {
          title: "店長通知",
          description: "設定通知人員與接收項目。",
        }
      : activeTab === "logs"
        ? {
            title: "發送紀錄",
            description: "搜尋通知紀錄、查看發送結果與異常。",
          }
        : {
            title: "顧客提醒",
            description: "管理預約前提醒、體驗後關懷與方案使用提醒。",
          };

  return (
    <ReminderSettingsScope key={storeId}><FeatureGate plan={plan} feature={FEATURES.LINE_REMINDER} enabled={enabled}>
      <PageShell>
        <PageHeader
          title="提醒管理"
          subtitle="設定通知對象、發送時機，並查看發送結果"
          actions={
            <Link
              href="/dashboard/settings"
              className="text-sm text-primary-700"
            >
              ← 返回設定
            </Link>
          }
        />
        <ReminderScheduleNote/>
        <div className="sticky top-0 z-20 bg-white pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-earth-200 bg-white px-4 py-3 text-sm">
            <span
              className={
                health?.status === "NORMAL"
                  ? "text-green-700"
                  : health
                    ? "text-amber-700"
                    : "text-earth-500"
              }
            >
              {previewBlocked ? (
                "預覽環境：不會實際發送 LINE 通知"
              ) : (
                <>
                  LINE{" "}
                  {health?.status === "NORMAL"
                    ? "連線正常"
                    : health
                      ? "連線需要處理"
                      : "暫時無法確認連線"}
                </>
              )}
            </span>
            <Link
              href="/dashboard/reminders?tab=logs&status=FAILED"
              className="text-primary-700"
            >
              查看發送異常 →
            </Link>
          </div>
      <ReminderTabs
            active={activeTab}
            explicit={!!params.tab}
            storeId={storeId}
          />
        </div>

        <div className="min-h-[64px]">
          <h2 className="text-lg font-semibold text-earth-900">{tabIntro.title}</h2>
          <p className="mt-1 text-sm text-earth-500">{tabIntro.description}</p>
        </div>

        {activeTab === "manager" && quotaEmail && <details className="rounded-lg border border-earth-200 bg-white px-4"><summary className="min-h-11 cursor-pointer py-3 text-sm text-primary-700">進階：額度 Email 提醒</summary><LineQuotaEmailSetting key={`quota-email:${storeId}`} initial={quotaEmail} /></details>}
        {content}
        {(health || data.hqMaintainer) && <details className="rounded-xl border border-earth-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-medium text-earth-700">
            {data.hqMaintainer ? "進階工具" : "LINE 連線與用量"}
          </summary>
          <div className="mt-4 space-y-4">
            {health && <StoreLineHealthCard initialStatus={health} />}
            {data.hqMaintainer && <Link
              href="/dashboard/reminders/tools"
              className="inline-block text-sm text-primary-700"
            >
              總部維護：手動測試與舊版模板 →
            </Link>}
          </div>
        </details>}
      </PageShell>
    </FeatureGate></ReminderSettingsScope>
  );
}

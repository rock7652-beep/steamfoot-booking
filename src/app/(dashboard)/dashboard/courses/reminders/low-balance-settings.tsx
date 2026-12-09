"use client";
import { PlanReminderManager, type PlanReminderWorkspace } from "@/components/admin/plan-reminder-manager";
import { saveCoursePlanReminderBatch } from "@/server/actions/course-plan-reminders";

/** 運動／音樂：沿用 Reminder Management 共用工作區，只注入課程模組的儲存接點與全店到期開關。 */
export function CourseLowBalanceSettings({ workspace, music = false, readOnly = false, masterExpiryEnabled }: { workspace: PlanReminderWorkspace; music?: boolean; readOnly?: boolean; masterExpiryEnabled?: boolean }) {
  return <PlanReminderManager module="course" music={music} workspace={workspace} readOnly={readOnly} masterExpiryEnabled={masterExpiryEnabled} save={saveCoursePlanReminderBatch as never} />;
}

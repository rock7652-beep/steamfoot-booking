"use client";
import {ReminderSettingRow} from "@/components/admin/reminder-settings-list";
import { useSettingsPanelGuard } from "@/components/admin/settings-panel-context";

import { useState } from "react";
import { ReminderSettingToggle, useReminderSettingMutation } from "./reminder-setting-feedback";
import { toast } from "sonner";
import { setPlanExpiryReminderEnabled } from "@/server/actions/reminder";
import { setCourseExpiryReminderEnabled } from "@/server/actions/course-reminders";

export function PlanExpiryReminderSettingCard({ initialEnabled, course=false, onEnabledChange }: { initialEnabled: boolean; course?:boolean; music?:boolean; onEnabledChange?:(enabled:boolean)=>void }) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const mutation = useReminderSettingMutation();
  useSettingsPanelGuard(false, mutation.pending);

  function toggle() {
    const next = !enabled;
    void mutation.run("toggle", () => (course ? setCourseExpiryReminderEnabled : setPlanExpiryReminderEnabled)(next), () => {
      setEnabled(next);
      onEnabledChange?.(next);
      toast.success(next ? "已開啟方案到期提醒" : "已關閉方案到期提醒");
    }, () => { setEnabled(next); return () => setEnabled(!next); });
  }

  // The card content is fixed by the system, so only the switch is shown; per-plan days live in 管理方案.
  return (
    <ReminderSettingRow title="方案到期提醒" description={course ? "18:00・全店開關；各方案天數在「管理方案」設定" : "到期前 14、7 天 18:00；已全部預約時不發送"} control={<ReminderSettingToggle enabled={enabled} pending={mutation.togglePending} disabled={mutation.pending} label="切換方案即將到期提醒" onToggle={toggle} />} pending={mutation.pending} error={mutation.toggleError || mutation.formError} />
  );
}

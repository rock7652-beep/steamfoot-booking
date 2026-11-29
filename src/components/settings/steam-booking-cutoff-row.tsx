"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { SettingsListRow } from "./settings-workspace";
import { DurationInput } from "./duration-input";
import { useSettingsSave } from "@/components/admin/use-settings-save";
import { savedSteamCutoff } from "@/lib/steam-booking-cutoff-settings";

export function SteamBookingCutoffRow({ storeId, initialMinutes, canEdit }: { storeId: string; initialMinutes: number; canEdit: boolean }) {
  const pathname = usePathname();
  const [saved, setSaved] = useState(initialMinutes);
  const [draft, setDraft] = useState(String(initialMinutes));
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState("");
  const mutation = useSettingsSave(`${pathname.split("/dashboard")[0]}/dashboard/settings-save/steam-cutoff`, storeId, savedSteamCutoff);
  const dirty = draft !== String(saved);
  const locked = mutation.pending || mutation.uncertain;
  useEffect(() => {
    if (!dirty && !locked) return;
    const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    const leave = (event: Event) => { if (locked || !window.confirm("尚有未儲存的截止設定，要捨棄嗎？")) event.preventDefault(); };
    const navigate = (event: MouseEvent) => {
      const link = (event.target as Element)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || link.target === "_blank" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || link.href === location.href) return;
      if (locked || !window.confirm("尚有未儲存的截止設定，要捨棄嗎？")) { event.preventDefault(); event.stopPropagation(); }
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("course-draft-leave", leave);
    document.addEventListener("click", navigate, true);
    return () => { window.removeEventListener("beforeunload", unload); window.removeEventListener("course-draft-leave", leave); document.removeEventListener("click", navigate, true); };
  }, [dirty, locked]);
  return <><SettingsListRow title="顧客預約截止" summary={`開始前 ${saved} 分鐘`} expanded={expanded} keepMounted onEdit={canEdit ? () => setExpanded(true) : undefined}>
    <form aria-label="編輯顧客預約截止" onSubmit={event => {
      event.preventDefault();
      if (mutation.pending || (!dirty && !mutation.uncertain) || !event.currentTarget.reportValidity()) return;
      void mutation.save({ values: { minutes: Number(draft) }, expectedRevision: String(saved) }).then(result => {
        if (!result.success) { setMessage(result.error); return; }
        setSaved(result.data.values.minutes); setDraft(String(result.data.values.minutes)); setExpanded(false);
        setMessage(result.syncWarning ? "已儲存；其他頁面更新失敗，請重新整理核對。" : "已儲存 ✓");
      });
    }}>
      <fieldset disabled={locked || !canEdit} className="max-w-md"><DurationInput name="customerBookingLeadMinutes" label="顧客預約截止時間" value={draft} onChange={value => { setDraft(value); setMessage(""); }} /></fieldset>
      <p className="mt-2 text-sm text-earth-600">適用顧客預約及改期的新時段；店長代訂依原有規則。</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={mutation.pending || (!dirty && !mutation.uncertain)} className="min-h-11 rounded-lg bg-primary-600 px-4 text-sm text-white disabled:opacity-50">{mutation.pending ? "儲存中…" : mutation.uncertain ? "重試核對" : "儲存"}</button>
        <button type="button" disabled={locked} className="min-h-11 rounded-lg border px-4 text-sm" onClick={() => { setDraft(String(saved)); setExpanded(false); setMessage(""); }}>取消</button>
        {dirty && <span className="text-sm text-earth-600">未儲存</span>}
      </div>
      {expanded && message && <p role="status" className="mt-2 text-sm text-earth-700">{message}</p>}
    </form>
  </SettingsListRow>{!expanded && message && <p role="status" className="text-sm text-earth-700">{message}</p>}</>;
}

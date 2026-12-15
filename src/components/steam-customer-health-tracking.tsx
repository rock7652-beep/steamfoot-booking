"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getCustomerHealthTracking } from "@/server/actions/customer-panel-summary";
import { deleteSteamCustomerHealth, saveSteamCustomerHealth } from "@/server/actions/steam-customer-health";
import type { SaveCustomerHealthRecordState } from "@/server/actions/customer-health-record";
import { usePanelReader } from "@/components/operations/panel-read-cache";
import { useSettingsPanelGuard } from "@/components/admin/settings-panel-context";
import { CustomerHealthTracking } from "@/components/customer-health-tracking";
import { HealthRecordForm } from "@/app/(customer)/health/new/health-record-form";
import { toLocalDateStr } from "@/lib/date-utils";

type ReadResult = Awaited<ReturnType<typeof getCustomerHealthTracking>>;
type HealthData = Extract<ReadResult, { management: unknown }>;
type Management = NonNullable<HealthData["management"]>;
type Record = Management["records"][number];

export function SteamCustomerHealthTracking({
  customerId, revision, manage = false, initialRead,
}: { customerId: string; revision: number; manage?: boolean; initialRead?: HealthData }) {
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState("");
  const key = JSON.stringify([customerId, revision, manage, attempt]);
  const load = useCallback((id: string) => getCustomerHealthTracking(id, manage), [manage]);
  const reader = usePanelReader("steam-customer-health-tracking", load, key, 0);
  const [result, setResult] = useState<{ key: string; value: ReadResult } | null>(null);
  const initial = attempt === 0 ? initialRead : undefined;
  useEffect(() => {
    if (initial) return;
    let active = true;
    const timeout = setTimeout(() => {
      if (!active) return;
      active = false;
      setResult({ key, value: { success: false, error: "健康紀錄讀取逾時，請重試" } });
    }, 15_000);
    reader.read(customerId).then(value => {
      if (active) setResult({ key, value });
    }).catch(() => {
      if (active) setResult({ key, value: { success: false, error: "健康紀錄讀取失敗" } });
    }).finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); };
  }, [reader, customerId, key, initial]);

  const refresh = (message = "") => {
    setNotice(message);
    setAttempt(value => value + 1);
  };
  const value = initial ?? (result?.key === key ? result.value : null);
  return <section className="min-w-0 space-y-3">
    {notice && <p role="status" className="text-primary-700">{notice}</p>}
    {!value ? <p role="status">讀取健康紀錄…</p> :
      !value.success ? <div role="alert">{value.error}<button type="button" className="min-h-11 px-3 text-primary-700" onClick={() => refresh()}>重新讀取</button></div> :
      manage && "management" in value && value.management ? <HealthManagement
        key={key} customerId={customerId} data={value} management={value.management} onRefresh={refresh}
      /> : <CustomerHealthTracking summary={value.data} />}
  </section>;
}

function HealthManagement({
  customerId, data, management, onRefresh,
}: {
  customerId: string;
  data: HealthData;
  management: Management;
  onRefresh: (notice?: string) => void;
}) {
  const { storeId, records } = management;
  const [editor, setEditor] = useState<{ record: Record | null; requestId: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const busy = useRef(false);
  useSettingsPanelGuard(dirty, pending);

  function openEditor(record: Record | null) {
    setDeleteError("");
    setEditor({ record, requestId: crypto.randomUUID() });
  }

  function closeEditor() {
    if (busy.current || (dirty && !window.confirm("尚有未儲存的修改，確定返回量測紀錄？"))) return;
    setDirty(false);
    setEditor(null);
  }

  async function save(_previous: SaveCustomerHealthRecordState, form: FormData) {
    if (!editor || busy.current) return { error: "量測紀錄處理中" };
    busy.current = true;
    setPending(true);
    try {
      const record = editor.record && { id: editor.record.id, updatedAt: editor.record.updatedAt };
      return await saveSteamCustomerHealth({ storeId, customerId }, record, form);
    } catch {
      return { error: "連線中斷，請重試儲存或返回核對量測紀錄" };
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function remove(record: Record) {
    const weight = record.weight == null ? "" : `（體重 ${record.weight} kg）`;
    if (busy.current || !window.confirm(`確定刪除 ${record.measuredAt} 的量測紀錄${weight}？刪除後無法復原。`)) return;
    busy.current = true;
    setPending(true);
    setDeleteError("");
    try {
      const result = await deleteSteamCustomerHealth(
        { storeId, customerId }, { id: record.id, updatedAt: record.updatedAt },
      );
      if (result.success) onRefresh("量測紀錄已刪除");
      else setDeleteError(result.error);
    } catch {
      setDeleteError("連線中斷，請重新讀取以確認刪除結果");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  const recordById = new Map(records.map(record => [record.id, record]));
  return <>
    <div hidden={editor !== null} className="space-y-3">
      <button type="button" disabled={pending} className="min-h-11 rounded-lg bg-primary-700 px-4 text-white disabled:opacity-50" onClick={() => openEditor(null)}>新增量測</button>
      {deleteError && <div role="alert" className="flex flex-wrap items-center gap-2 text-red-700">
        <span>{deleteError}</span>
        <button type="button" disabled={pending} className="min-h-11 px-3" onClick={() => onRefresh()}>重新讀取</button>
      </div>}
      {pending && !editor && <p role="status">正在刪除量測紀錄…</p>}
      <CustomerHealthTracking summary={data.data} records={records} actionsDisabled={pending}
        onEdit={id => { const record = recordById.get(id); if (record) openEditor(record); }}
        onDelete={id => { const record = recordById.get(id); if (record) void remove(record); }}
      />
    </div>
    {editor && <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{editor.record ? "編輯量測" : "新增量測"}</h3>
        <button type="button" disabled={pending} className="min-h-11 px-3 text-primary-700" onClick={closeEditor}>返回量測紀錄</button>
      </div>
      <div onChangeCapture={() => setDirty(true)}>
        <HealthRecordForm compact preserveDraft createLabel="儲存量測" requestId={editor.requestId}
          today={toLocalDateStr()} mode={editor.record ? "edit" : "create"}
          initialValues={editor.record ?? undefined} submitAction={save}
          onSaved={() => onRefresh("量測紀錄已儲存")}
        />
      </div>
    </>}
  </>;
}

"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { formatTWDateTime } from "@/lib/date-utils";
import type { BrandAiServiceState } from "@/server/services/brand-ai-control";
import type { BrandAiAuditEntry } from "@/server/queries/brand-ai-switch-audits";

export const BRAND_AI_STATE_TEXT: Record<BrandAiServiceState, { label: string; tone: string; note?: string }> = {
  SERVING: { label: "服務中", tone: "text-green-700" },
  HQ_STOPPED: { label: "已停用", tone: "text-amber-700" },
  DEPLOYMENT_STOPPED: { label: "緊急停止中", tone: "text-red-700", note: "部署層已停用，需由部署設定恢復，無法從這裡開啟" },
  DELIVERY_BLOCKED: { label: "LINE 發送暫停", tone: "text-red-700", note: "目前不會回覆顧客" },
  UNKNOWN: { label: "無法確認狀態", tone: "text-red-700", note: "為安全起見，系統暫不回覆" },
};

/** Server-confirmed switch state. Updated only from a successful action result. */
export type BrandAiControlSnapshot = {
  enabled: boolean;
  state: BrandAiServiceState;
  updatedAt: string | null;
  audits: BrandAiAuditEntry[];
};

const Context = createContext<{ snapshot: BrandAiControlSnapshot; confirm: (next: BrandAiControlSnapshot) => void } | null>(null);

const snapshotKey = (s: BrandAiControlSnapshot) => `${s.enabled}|${s.state}|${s.updatedAt ?? ""}|${s.audits[0]?.id ?? ""}`;
/** Server snapshot wins unless the locally confirmed write is strictly newer. */
const newer = (local: BrandAiControlSnapshot, server: BrandAiControlSnapshot) =>
  (local.updatedAt ?? "") > (server.updatedAt ?? "") ? local : server;

export function BrandAiControlProvider({ initial, children }: { initial: BrandAiControlSnapshot; children: ReactNode }) {
  const [snapshot, setSnapshot] = useState(initial);
  const [sourceKey, setSourceKey] = useState(() => snapshotKey(initial));
  // A period change re-renders the page with fresh server data while keeping this
  // provider mounted: adopt it (e.g. another admin changed the switch meanwhile).
  if (snapshotKey(initial) !== sourceKey) {
    setSourceKey(snapshotKey(initial));
    setSnapshot(newer(snapshot, initial));
  }
  return <Context.Provider value={{ snapshot, confirm: setSnapshot }}>{children}</Context.Provider>;
}

export function useBrandAiControl() {
  const value = useContext(Context);
  if (!value) throw new Error("BrandAiControlProvider missing");
  return value;
}

export function BrandAiStatusText() {
  const text = BRAND_AI_STATE_TEXT[useBrandAiControl().snapshot.state];
  return (
    <p className="text-sm text-earth-600">
      <span role="status" className={`font-semibold ${text.tone}`}>{text.label}</span>
      {text.note ? `・${text.note}` : ""}
    </p>
  );
}

export function BrandAiLastChange() {
  const { updatedAt } = useBrandAiControl().snapshot;
  return <>{updatedAt ? `最近變更 ${formatTWDateTime(new Date(updatedAt))}` : "尚未由總部變更"}</>;
}

export function BrandAiAuditList() {
  const { audits } = useBrandAiControl().snapshot;
  if (!audits.length) return <p className="text-sm text-earth-500">尚無總部開關紀錄。</p>;
  return (
    <ul className="divide-y divide-earth-100 text-sm">
      {audits.map((entry) => (
        <li key={entry.id} className="flex flex-wrap justify-between gap-2 py-1.5">
          <span>{entry.enabled ? "啟用" : "停用"}・{entry.actor ?? "總部人員"}</span>
          <span className="tabular-nums text-earth-500">{formatTWDateTime(new Date(entry.at))}</span>
        </li>
      ))}
    </ul>
  );
}

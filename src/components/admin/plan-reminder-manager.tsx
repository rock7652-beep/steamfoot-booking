"use client";

import { useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { RightSheet } from "./right-sheet";
import { ReminderSettingRow } from "./reminder-settings-list";
import { NotificationSwitch } from "./notification-switch";
import { useSettingsPanelGuard } from "./settings-panel-context";
import { LineCardPreview } from "@/app/(dashboard)/dashboard/reminders/line-card-preview";
import {
  MAX_EXPIRY_DAYS, QUOTA_UNIT_LABEL, balanceText, computePlanReminderSave, defaultsBalanceText, expiryText, normalizeDays,
  sameDefaults, thresholdMax, type BalanceRule, type ExpiryRule, type PlanChange, type PlanReminderConfig,
  type PlanReminderModule, type PlanReminderPlan, type PlanRule, type QuotaUnit, type ReminderField, type StoreDefaults,
} from "@/lib/plan-reminder-rules";
import styles from "./plan-reminder-manager.module.css";

export type PlanReminderWorkspace = { storeId: string; plans: PlanReminderPlan[]; config: PlanReminderConfig; configRevision: string | null; configInvalid?: boolean };
type SaveResult = { success: true; workspace: PlanReminderWorkspace | null; summary?: unknown } | { success: false; error: string };
type Focus = { kind: "defaults" } | { kind: "plan"; id: string } | { kind: "batch" };
type BatchField<T> = { mode: "skip" } | { mode: "default" } | { mode: "custom"; value: T };
type BatchDraft = { scope: "all" | "filtered" | "selected"; balance: BatchField<{ enabled: boolean; thresholds: Partial<Record<QuotaUnit, number | null>> }>; expiry: BatchField<ExpiryRule> };
const PAGE = 60;
const btn = "min-h-11 rounded-lg border border-earth-200 bg-white px-3 text-sm text-earth-800 hover:bg-earth-50 disabled:opacity-40";
const primaryBtn = "min-h-11 rounded-lg bg-primary-700 px-4 text-sm font-medium text-white disabled:opacity-40";
const FILTERS = [["all", "全部方案"], ["default", "沿用預設"], ["custom", "有個別設定"], ["enabled", "已開啟提醒"], ["changed", "未儲存"], ["inactive", "已下架"]] as const;

/**
 * Reminder Management Framework 共用工作區（運動／音樂／美業）。
 * 提醒管理列保留在背景；「管理方案」開啟大型子視窗，關閉不捨棄草稿、不重新載入。
 */
export function PlanReminderManager({ module, music = false, workspace, readOnly = false, save, masterExpiryEnabled }: {
  module: PlanReminderModule; music?: boolean; workspace: PlanReminderWorkspace; readOnly?: boolean;
  save: (input: unknown) => Promise<SaveResult>;
  /** 全店到期提醒開關（僅課程模組有）；undefined＝本模組沒有全店開關。 */
  masterExpiryEnabled?: boolean;
}) {
  const [saved, setSaved] = useState(workspace);
  const [stale, setStale] = useState(false);
  const [draftDefaults, setDraftDefaults] = useState<StoreDefaults | null>(null);
  const [draftPlans, setDraftPlans] = useState<Record<string, PlanChange>>({});
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<Focus>({ kind: "defaults" });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [pane, setPane] = useState<"settings" | "preview">("settings");
  const [batchOpen, setBatchOpen] = useState(false);
  const [batch, setBatch] = useState<BatchDraft>({ scope: "filtered", balance: { mode: "skip" }, expiry: { mode: "skip" } });
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "error" | "info"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const busy = useRef(false);
  const scrollTop = useRef(0);
  const settingsRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const unit = (p: PlanReminderPlan) => QUOTA_UNIT_LABEL[p.unit];

  const computed = useMemo(() => computePlanReminderSave({ module, plans: saved.plans, config: saved.config, changes: { defaults: draftDefaults ?? undefined, plans: draftPlans } }), [module, saved, draftDefaults, draftPlans]);
  const defaults = computed.config.defaults;
  const units = useMemo(() => { const set = [...new Set(saved.plans.map(p => p.unit))]; return set.length ? set : [module === "beauty" ? "VISIT" : "SESSION"] as QuotaUnit[]; }, [saved.plans, module]);
  const defaultsDirty = !!draftDefaults && !sameDefaults(draftDefaults, saved.config.defaults);
  const dirty = defaultsDirty || computed.summary.affected > 0;
  useSettingsPanelGuard(dirty, pending);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return computed.states.filter(s => {
      if (q && !s.plan.name.toLocaleLowerCase().includes(q)) return false;
      if (filter === "default") return s.modes.balance === "default" && s.modes.expiry === "default";
      if (filter === "custom") return s.modes.balance === "custom" || s.modes.expiry === "custom";
      if (filter === "enabled") return s.rule.balance.enabled || s.rule.expiry.enabled;
      if (filter === "changed") return s.changed;
      if (filter === "inactive") return !s.plan.isActive;
      return true;
    });
  }, [computed.states, query, filter]);
  const visible = filtered.slice(0, limit);
  const counts = useMemo(() => ({ custom: computed.states.filter(s => s.modes.balance === "custom" || s.modes.expiry === "custom").length }), [computed.states]);
  const errorsByPlan = useMemo(() => new Map(computed.errors.filter(e => e.planId).map(e => [e.planId!, e.message])), [computed.errors]);
  const defaultsError = computed.errors.find(e => e.field === "defaults")?.message;

  useEffect(() => { if (open && settingsRef.current) settingsRef.current.scrollTop = scrollTop.current; }, [open]);
  function close() { if (pending) return; scrollTop.current = settingsRef.current?.scrollTop ?? 0; setConfirming(false); setOpen(false); }

  function setPlanField(id: string, field: ReminderField, change: PlanChange[ReminderField]) {
    setDraftPlans(prev => ({ ...prev, [id]: { ...prev[id], [field]: change } }));
    setMessage(null); setConfirming(false);
  }
  function editDefaults(patch: (d: StoreDefaults) => StoreDefaults) {
    setDraftDefaults(prev => patch(prev ?? saved.config.defaults)); setMessage(null); setConfirming(false); setFocus({ kind: "defaults" });
  }
  function restorePlan(id: string) { setPlanField(id, "balance", { mode: "default" }); setPlanField(id, "expiry", { mode: "default" }); }
  function discardAll() { setDraftDefaults(null); setDraftPlans({}); setConfirming(false); setMessage(null); }

  const batchTargets = useMemo(() => batch.scope === "all" ? computed.states : batch.scope === "selected" ? computed.states.filter(s => selected.has(s.plan.id)) : filtered, [batch.scope, computed.states, selected, filtered]);
  const batchUnits = [...new Set(batchTargets.map(s => s.plan.unit))];
  function applyBatch() {
    if (batch.balance.mode === "skip" && batch.expiry.mode === "skip") { setMessage({ tone: "error", text: "請選擇要修改的提醒項目。" }); return; }
    if (!batchTargets.length) { setMessage({ tone: "error", text: "沒有符合範圍的方案。" }); return; }
    setDraftPlans(prev => {
      const next = { ...prev };
      for (const s of batchTargets) {
        const change: PlanChange = { ...next[s.plan.id] };
        if (batch.balance.mode === "default") change.balance = { mode: "default" };
        if (batch.balance.mode === "custom") change.balance = { mode: "custom", value: { enabled: batch.balance.value.enabled, threshold: batch.balance.value.thresholds[s.plan.unit] ?? (batch.balance.value.enabled ? null : s.rule.balance.threshold) } };
        if (batch.expiry.mode === "default") change.expiry = { mode: "default" };
        if (batch.expiry.mode === "custom") change.expiry = { mode: "custom", value: { enabled: batch.expiry.value.enabled, days: batch.expiry.value.enabled && batch.expiry.value.days.length ? batch.expiry.value.days : s.rule.expiry.days } };
        next[s.plan.id] = change;
      }
      return next;
    });
    setMessage({ tone: "info", text: `已套用到 ${batchTargets.length} 個方案，尚未儲存；仍可逐一微調。` });
    setConfirming(false);
  }

  function submit() {
    if (busy.current || readOnly || stale || !dirty || computed.errors.length) return;
    busy.current = true;
    const plans = Object.fromEntries(Object.entries(draftPlans).filter(([id]) => computed.byId.get(id)?.explicit));
    const payload = {
      expectedStoreId: saved.storeId, expectedConfigRevision: saved.configRevision,
      ...(defaultsDirty ? { defaults: draftDefaults } : {}), plans,
      ...(module === "beauty" ? { revisions: Object.fromEntries(Object.keys(plans).map(id => [id, computed.byId.get(id)?.plan.revision ?? 0])) } : { baseline: Object.fromEntries(Object.keys(plans).map(id => [id, computed.byId.get(id)!.plan.rule])) }),
    };
    const affected = computed.summary.affected;
    start(async () => {
      try {
        const result = await save(payload);
        if (!result.success) { setMessage({ tone: "error", text: `${result.error}（修改已保留）` }); return; }
        setDraftDefaults(null); setDraftPlans({}); setConfirming(false);
        if (!result.workspace) { setStale(true); setMessage({ tone: "info", text: "已儲存 ✓。最新設定載入失敗，請重新整理頁面後再修改。" }); return; }
        setSaved(result.workspace);
        setMessage({ tone: "ok", text: `已儲存 ✓${affected ? `（${affected} 個方案）` : ""}` });
      } catch {
        setMessage({ tone: "error", text: "連線失敗，修改已保留，請重試。" });
      } finally { busy.current = false; }
    });
  }

  const status = pending ? "儲存中…" : message?.text ?? (dirty ? `${[defaultsDirty ? "全店預設" : "", computed.summary.affected ? `${computed.summary.affected} 個方案` : ""].filter(Boolean).join("、")}尚未儲存` : "所有設定已儲存");
  const focused = focus.kind === "plan" ? computed.byId.get(focus.id) : undefined;
  const masterOff = masterExpiryEnabled === false;

  return <>
    <ReminderSettingRow
      title="方案餘額與到期設定"
      description={<>全店預設：剩餘 {defaultsBalanceText(saved.config.defaults, units)}｜到期 {expiryText(saved.config.defaults.expiry)}<br />{saved.plans.length} 項方案・{counts.custom} 項有個別設定{dirty ? <span className="ml-2 text-amber-800">未儲存</span> : null}</>}
      action="管理方案" onAction={() => setOpen(true)} pending={pending}
    />
    {open && typeof document !== "undefined" && createPortal(
      <RightSheet useDashboardHost={false} open presentation="centered" fixedHeight width={1280} maxHeight={960} labelledById={titleId} closeOnEscape={!pending} onClose={close}>
        <div className={styles.root}>
          <header className={`${styles.stickyTop} flex shrink-0 flex-nowrap items-start justify-between gap-2 border-b border-earth-100 bg-white px-4 py-3`}>
            <div className="min-w-0">
              <h2 id={titleId} className="text-lg font-semibold text-earth-900">管理方案提醒</h2>
              <p className="text-sm text-earth-500">{saved.plans.length} 項方案・全店預設與個別例外・儲存只更新設定，不會立即發送</p>
              {masterExpiryEnabled !== undefined && <p className={`mt-1 text-sm ${masterOff ? "text-amber-800" : "text-earth-600"}`}>全店到期提醒：{masterOff ? "關閉中，各方案設定保留但目前不發送" : "開啟"}</p>}
              {readOnly && <p className="mt-1 text-sm text-amber-800">唯讀檢視：可查看設定與預覽，不能修改。</p>}
            </div>
            <button type="button" onClick={close} disabled={pending} className={`${btn} shrink-0`} aria-label="關閉管理方案提醒">關閉</button>
          </header>
          <div role="tablist" aria-label="設定或預覽" className={styles.switcher}>
            {(["settings", "preview"] as const).map(key => <button key={key} type="button" role="tab" aria-selected={pane === key} onClick={() => setPane(key)} className={`min-h-11 flex-1 rounded-lg border px-3 text-sm ${pane === key ? "border-primary-700 bg-primary-50 font-semibold text-primary-800" : "border-earth-200 bg-white text-earth-600"}`}>{key === "settings" ? "設定" : "通知預覽"}</button>)}
          </div>
          <div className={styles.layout}>
            <div ref={settingsRef} className={`${styles.settings} ${pane === "settings" ? "" : styles.paneHidden}`}>
              <div className="min-w-0 space-y-3 p-4">
                <fieldset disabled={readOnly || stale || pending} className="min-w-0"><DefaultsCard module={module} defaults={defaults} units={units} error={defaultsError} dirty={defaultsDirty} masterOff={masterOff} onEdit={editDefaults} onFocus={() => setFocus({ kind: "defaults" })} inherit={computed.states.length - counts.custom} /></fieldset>

                <section aria-label="方案清單" className="rounded-xl border border-earth-200 bg-white">
                  <div className="flex flex-wrap items-center gap-2 p-3">
                    <input aria-label="搜尋提醒方案" placeholder="搜尋方案名稱" value={query} onChange={e => { setQuery(e.target.value); setLimit(PAGE); }} className="min-h-11 min-w-0 flex-1 basis-48 rounded-lg border border-earth-300 px-3 text-sm" />
                    <select aria-label="篩選提醒方案" value={filter} onChange={e => { setFilter(e.target.value as typeof filter); setLimit(PAGE); }} className="min-h-11 rounded-lg border border-earth-300 bg-white px-3 text-sm">
                      {FILTERS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                    <button type="button" aria-expanded={batchOpen} onClick={() => { setBatchOpen(v => !v); setFocus({ kind: "batch" }); }} className={btn}>批次設定</button>
                  </div>
                  {batchOpen && <fieldset disabled={readOnly || stale || pending} className="min-w-0"><BatchPanel module={module} batch={batch} setBatch={setBatch} counts={{ all: computed.states.length, filtered: filtered.length, selected: selected.size }} units={batchUnits} onApply={applyBatch} onFocus={() => setFocus({ kind: "batch" })} /></fieldset>}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-earth-100 px-3 py-2 text-sm text-earth-600">
                    <span role="status">符合 {filtered.length} 項{selected.size ? `・已勾選 ${selected.size} 項` : ""}</span>
                    <span className="flex flex-wrap gap-2">
                      <button type="button" className={btn} onClick={() => setSelected(prev => new Set([...prev, ...filtered.map(s => s.plan.id)]))}>勾選全部篩選結果（{filtered.length}）</button>
                      {selected.size > 0 && <button type="button" className={btn} onClick={() => setSelected(new Set())}>清除勾選</button>}
                    </span>
                  </div>
                  <div role="row" className={`${styles.planGrid} ${styles.listHead} border-y border-earth-100 bg-earth-50 px-3 py-2 text-xs font-medium text-earth-600`}>
                    <span /><span>方案</span><span>剩餘提醒</span><span>到期提醒</span><span className="text-right">操作</span>
                  </div>
                  {!filtered.length && <p className="p-4 text-sm text-earth-600">{saved.plans.length ? "沒有符合條件的方案。" : music ? "建立堂數方案後，可在此設定提醒。" : "建立方案後，可在此設定提醒。"}</p>}
                  <ul className="divide-y divide-earth-100">
                    {visible.map(s => {
                      const p = s.plan, isOpen = expanded === p.id, err = errorsByPlan.get(p.id);
                      return <li key={p.id} className={p.isActive ? "" : "bg-earth-50/60"}>
                        <div className={`${styles.planGrid} px-3 py-2`}>
                          <label className="flex min-h-11 min-w-11 items-center justify-center"><input type="checkbox" aria-label={`勾選 ${p.name}`} checked={selected.has(p.id)} onChange={e => setSelected(prev => { const next = new Set(prev); if (e.target.checked) next.add(p.id); else next.delete(p.id); return next; })} className="h-5 w-5" /></label>
                          <div className="min-w-0">
                            <p className={`break-words text-sm font-medium ${p.isActive ? "text-primary-900" : "text-earth-500"}`}>{p.name}</p>
                            <p className="flex flex-wrap gap-x-2 text-xs text-earth-500"><span>{unit(p)}數制</span>{!p.isActive && <span>已下架</span>}{s.changed && <span className="text-amber-800">未儲存</span>}</p>
                          </div>
                          <div className={styles.planCols}>
                            <RuleCell label="剩餘" text={balanceText(s.rule.balance, p.unit)} mode={s.modes.balance} />
                            <RuleCell label="到期" text={expiryText(s.rule.expiry)} mode={s.modes.expiry} muted={masterOff && s.rule.expiry.enabled ? "全店關閉中" : undefined} />
                            <div className="flex justify-end">
                              <button type="button" aria-expanded={isOpen} onClick={() => { setExpanded(isOpen ? null : p.id); setFocus({ kind: "plan", id: p.id }); setPane("settings"); }} className={`${btn} min-w-20 font-medium text-primary-700`}>{isOpen ? "收起" : "修改"}</button>
                            </div>
                          </div>
                        </div>
                        {err && <p role="alert" className="px-3 pb-2 text-sm text-red-700">{err}</p>}
                        {isOpen && <fieldset disabled={readOnly || stale || pending} className="min-w-0"><PlanEditor module={module} plan={p} rule={s.rule} modes={s.modes} defaults={defaults} onField={(field, change) => { setPlanField(p.id, field, change); setFocus({ kind: "plan", id: p.id }); }} onRestore={() => restorePlan(p.id)} onPreview={() => { setFocus({ kind: "plan", id: p.id }); setPane("preview"); }} /></fieldset>}
                      </li>;
                    })}
                  </ul>
                  {filtered.length > limit && <div className="border-t border-earth-100 p-3 text-center"><button type="button" className={btn} onClick={() => setLimit(l => l + PAGE)}>顯示更多（尚有 {filtered.length - limit} 項）</button></div>}
                </section>
              </div>
            </div>
            <aside aria-label="通知預覽" className={`${styles.preview} ${pane === "preview" ? "" : styles.paneHidden}`}>
              <ReminderPreview module={module} focus={focus} state={focused} defaults={defaults} units={units} batch={batch} batchUnits={batchUnits} masterOff={masterOff} />
            </aside>
          </div>
          <footer className={`${styles.footer} shrink-0 border-t border-earth-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]`}>
            {confirming && <SaveSummary computed={computed} defaultsDirty={defaultsDirty} before={saved.config.defaults} after={defaults} units={units} />}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p role="status" aria-live="polite" className={`min-w-0 break-words text-sm ${message?.tone === "error" || (!message && computed.errors.length) ? "text-red-700" : message?.tone === "ok" ? "text-primary-800" : "text-earth-700"}`}>{!message && computed.errors.length ? computed.errors[0].message : status}</p>
              <div className="flex flex-wrap gap-2">
                {confirming
                  ? <><button type="button" className={btn} disabled={pending} onClick={() => setConfirming(false)}>返回修改</button><button type="button" className={primaryBtn} disabled={pending} onClick={submit}>{pending ? "儲存中…" : "確認儲存"}</button></>
                  : <><button type="button" className={btn} disabled={readOnly || stale || pending || !dirty} onClick={discardAll}>取消全部修改</button><button type="button" className={primaryBtn} disabled={readOnly || stale || pending || !dirty || computed.errors.length > 0} onClick={() => setConfirming(true)}>儲存全部修改</button></>}
              </div>
            </div>
          </footer>
        </div>
      </RightSheet>, document.body)}
  </>;
}

function RuleCell({ label, text, mode, muted }: { label: string; text: string; mode: "default" | "custom"; muted?: string }) {
  return <p className="min-w-0 text-sm text-earth-700"><span className={`text-earth-500 ${styles.cellLabel}`}>{label}：</span><span className={`tabular-nums ${muted ? "text-earth-400 line-through" : ""}`}>{text}</span>{" "}<span className={`whitespace-nowrap rounded px-1.5 text-xs ${mode === "default" ? "bg-earth-100 text-earth-600" : "bg-amber-50 text-amber-800"}`}>{mode === "default" ? "預設" : "自訂"}</span>{muted && <span className="ml-1 text-xs text-amber-800">{muted}</span>}</p>;
}

function ThresholdInput({ label, value, unit, max, onChange }: { label: string; value: number | null | undefined; unit: string; max: number; onChange: (value: number | null) => void }) {
  return <label className="flex items-center gap-2 text-sm text-earth-700">剩<input aria-label={label} type="number" inputMode="numeric" min={0} max={max} step={1} value={value ?? ""} onChange={e => onChange(e.target.value === "" ? null : Math.trunc(Number(e.target.value)))} className="min-h-11 w-24 rounded-lg border border-earth-300 px-3 text-sm tabular-nums" />{unit}時提醒</label>;
}

/** 到期天數標籤：可新增、移除，阻擋重複與超出範圍。 */
export function DayTagInput({ label, days, onChange }: { label: string; days: number[]; onChange: (days: number[]) => void }) {
  const [text, setText] = useState(""), [hint, setHint] = useState("");
  function add() {
    const value = Number(text);
    if (!Number.isInteger(value) || value < 1 || value > 365) { setHint("請輸入 1–365 的整數天數"); return; }
    if (days.includes(value)) { setHint(`已有 ${value} 天`); return; }
    if (days.length >= MAX_EXPIRY_DAYS) { setHint(`最多 ${MAX_EXPIRY_DAYS} 個天數`); return; }
    onChange(normalizeDays([...days, value])); setText(""); setHint("");
  }
  return <div className="min-w-0">
    <ul aria-label={`${label}已設定天數`} className="flex flex-wrap gap-2">
      {days.map(day => <li key={day} className="flex min-h-11 items-center gap-1 rounded-full border border-earth-200 bg-earth-50 pl-3 text-sm tabular-nums">{day} 天前<button type="button" aria-label={`移除 ${day} 天`} onClick={() => onChange(days.filter(d => d !== day))} className="flex h-11 w-11 items-center justify-center rounded-full text-earth-500 hover:text-red-700">×</button></li>)}
      {!days.length && <li className="text-sm text-red-700">請至少新增一個天數</li>}
    </ul>
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <input aria-label={`${label}新增天數`} type="number" inputMode="numeric" min={1} max={365} value={text} placeholder="天數" onChange={e => { setText(e.target.value); setHint(""); }} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }} className="min-h-11 w-24 rounded-lg border border-earth-300 px-3 text-sm tabular-nums" />
      <button type="button" onClick={add} disabled={days.length >= MAX_EXPIRY_DAYS} className={btn}>新增天數</button>
      {hint && <span role="alert" className="text-sm text-red-700">{hint}</span>}
    </div>
  </div>;
}

function DefaultsCard({ module, defaults, units, error, dirty, masterOff, onEdit, onFocus, inherit }: { module: PlanReminderModule; defaults: StoreDefaults; units: QuotaUnit[]; error?: string; dirty: boolean; masterOff: boolean; inherit: number; onEdit: (patch: (d: StoreDefaults) => StoreDefaults) => void; onFocus: () => void }) {
  return <section aria-label="全店預設" onFocus={onFocus} className="rounded-xl border border-earth-200 bg-white p-3">
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="font-semibold text-earth-900">全店預設{dirty && <span className="ml-2 text-sm font-normal text-amber-800">未儲存</span>}</h3><p className="text-sm text-earth-500">{inherit} 項方案沿用・新增方案自動沿用・個別設定不受影響</p></div>
    <div className="mt-2 grid gap-3 md:grid-cols-2">
      <div className="rounded-lg border border-earth-100 p-3">
        <label className="flex min-h-11 items-center justify-between gap-3"><span className="text-sm font-medium text-earth-800">剩餘額度提醒</span><NotificationSwitch aria-label="全店預設剩餘提醒" checked={defaults.balance.enabled} onChange={e => onEdit(d => ({ ...d, balance: { ...d.balance, enabled: e.target.checked } }))} /></label>
        {defaults.balance.enabled ? <div className="mt-1 space-y-2">{units.map(u => <ThresholdInput key={u} label={`全店預設${QUOTA_UNIT_LABEL[u]}數門檻`} unit={QUOTA_UNIT_LABEL[u]} max={thresholdMax(module)} value={defaults.balance.thresholds[u]} onChange={value => onEdit(d => { const thresholds = { ...d.balance.thresholds }; if (value === null) delete thresholds[u]; else thresholds[u] = value; return { ...d, balance: { ...d.balance, thresholds } }; })} />)}{units.length > 1 && <p className="text-xs text-earth-500">不同額度單位分開設定門檻，不互相套用。</p>}</div> : <p className="mt-1 text-xs text-earth-500">關閉；原門檻保留，再開啟可沿用。</p>}
      </div>
      <div className="rounded-lg border border-earth-100 p-3">
        <label className="flex min-h-11 items-center justify-between gap-3"><span className="text-sm font-medium text-earth-800">到期提醒</span><NotificationSwitch aria-label="全店預設到期提醒" checked={defaults.expiry.enabled} onChange={e => onEdit(d => ({ ...d, expiry: { ...d.expiry, enabled: e.target.checked } }))} /></label>
        {defaults.expiry.enabled ? <DayTagInput label="全店預設到期提醒" days={defaults.expiry.days} onChange={days => onEdit(d => ({ ...d, expiry: { ...d.expiry, days } }))} /> : <p className="mt-1 text-xs text-earth-500">關閉；天數 {defaults.expiry.days.join("、")} 保留。</p>}
        {masterOff && <p className="mt-2 text-xs text-amber-800">全店到期提醒開關目前關閉，設定保留但不發送。</p>}
      </div>
    </div>
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
  </section>;
}

function ModePicker({ name, mode, onChange }: { name: string; mode: "default" | "custom"; onChange: (mode: "default" | "custom") => void }) {
  return <div role="radiogroup" aria-label={name} className="flex gap-1">{(["default", "custom"] as const).map(m => <label key={m} className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-lg border px-3 text-sm ${mode === m ? "border-primary-700 bg-primary-50 font-semibold text-primary-800" : "border-earth-200 bg-white text-earth-600"}`}><input type="radio" className="sr-only" name={name} checked={mode === m} onChange={() => onChange(m)} />{m === "default" ? "沿用預設" : "個別設定"}</label>)}</div>;
}

function PlanEditor({ module, plan, rule, modes, defaults, onField, onRestore, onPreview }: { module: PlanReminderModule; plan: PlanReminderPlan; rule: PlanRule; modes: Record<ReminderField, "default" | "custom">; defaults: StoreDefaults; onField: (field: ReminderField, change: PlanChange[ReminderField]) => void; onRestore: () => void; onPreview: () => void }) {
  const u = QUOTA_UNIT_LABEL[plan.unit];
  const setBalance = (value: BalanceRule) => onField("balance", { mode: "custom", value });
  const setExpiry = (value: ExpiryRule) => onField("expiry", { mode: "custom", value });
  return <div className="border-t border-earth-100 bg-earth-50/40 p-3">
    <div className="grid gap-3 md:grid-cols-2">
      <section className="space-y-2 rounded-lg border border-earth-200 bg-white p-3">
        <p className="text-sm font-medium text-earth-800">剩餘額度提醒</p>
        <ModePicker name={`${plan.name} 剩餘提醒來源`} mode={modes.balance} onChange={m => m === "default" ? onField("balance", { mode: "default" }) : setBalance(rule.balance)} />
        {modes.balance === "default" ? <p className="text-sm text-earth-600">沿用全店預設：{balanceText(rule.balance, plan.unit)}</p> : <>
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm text-earth-700">開啟<NotificationSwitch aria-label={`${plan.name} 啟用提醒`} checked={rule.balance.enabled} onChange={e => setBalance({ ...rule.balance, enabled: e.target.checked })} /></label>
          {rule.balance.enabled ? <ThresholdInput label={`${plan.name} 提醒門檻`} unit={u} max={thresholdMax(module)} value={rule.balance.threshold} onChange={threshold => setBalance({ ...rule.balance, threshold })} /> : <p className="text-xs text-earth-500">關閉，原門檻保留。</p>}
        </>}
      </section>
      <section className="space-y-2 rounded-lg border border-earth-200 bg-white p-3">
        <p className="text-sm font-medium text-earth-800">到期提醒</p>
        <ModePicker name={`${plan.name} 到期提醒來源`} mode={modes.expiry} onChange={m => m === "default" ? onField("expiry", { mode: "default" }) : setExpiry(rule.expiry)} />
        {modes.expiry === "default" ? <p className="text-sm text-earth-600">沿用全店預設：{expiryText(defaults.expiry.enabled ? defaults.expiry : rule.expiry.enabled ? rule.expiry : { enabled: false, days: [] })}</p> : <>
          <label className="flex min-h-11 items-center justify-between gap-3 text-sm text-earth-700">開啟<NotificationSwitch aria-label={`${plan.name} 啟用到期提醒`} checked={rule.expiry.enabled} onChange={e => setExpiry({ ...rule.expiry, enabled: e.target.checked })} /></label>
          {rule.expiry.enabled ? <DayTagInput label={`${plan.name} 到期提醒`} days={rule.expiry.days} onChange={days => setExpiry({ ...rule.expiry, days })} /> : <p className="text-xs text-earth-500">關閉，原天數保留。</p>}
        </>}
      </section>
    </div>
    <div className="mt-3 flex flex-wrap gap-2">
      <button type="button" className={btn} onClick={onRestore} disabled={modes.balance === "default" && modes.expiry === "default"}>恢復沿用預設</button>
      <button type="button" className={`${btn} text-primary-700`} onClick={onPreview}>查看預覽</button>
    </div>
  </div>;
}

function BatchPanel({ module, batch, setBatch, counts, units, onApply, onFocus }: { module: PlanReminderModule; batch: BatchDraft; setBatch: (fn: (b: BatchDraft) => BatchDraft) => void; counts: { all: number; filtered: number; selected: number }; units: QuotaUnit[]; onApply: () => void; onFocus: () => void }) {
  const scopes = [["all", `全部方案（${counts.all}）`], ["filtered", `篩選結果（${counts.filtered}）`], ["selected", `已勾選（${counts.selected}）`]] as const;
  const fieldSelect = (field: "balance" | "expiry", label: string) => <select aria-label={`${label}批次動作`} value={batch[field].mode} onFocus={onFocus} onChange={e => {
    const mode = e.target.value as "skip" | "default" | "custom";
    setBatch(b => ({ ...b, [field]: mode === "custom" ? (field === "balance" ? { mode, value: { enabled: true, thresholds: {} } } : { mode, value: { enabled: true, days: [14, 7] } }) : { mode } }));
  }} className="min-h-11 rounded-lg border border-earth-300 bg-white px-3 text-sm"><option value="skip">不修改</option><option value="custom">設為個別設定</option><option value="default">恢復沿用預設</option></select>;
  return <div className="space-y-3 border-t border-earth-100 bg-earth-50 p-3" onFocus={onFocus}>
    <div role="radiogroup" aria-label="批次範圍" className="flex flex-wrap gap-2">{scopes.map(([key, label]) => <label key={key} className={`flex min-h-11 cursor-pointer items-center rounded-lg border px-3 text-sm ${batch.scope === key ? "border-primary-700 bg-white font-semibold text-primary-800" : "border-earth-200 bg-white text-earth-600"}`}><input type="radio" className="sr-only" name="batch-scope" checked={batch.scope === key} onChange={() => setBatch(b => ({ ...b, scope: key }))} />{label}</label>)}</div>
    <p className="text-xs text-earth-500">範圍不受目前顯示筆數限制；只修改選擇的提醒項目，其他設定不變。</p>
    <div className="grid gap-3 md:grid-cols-2">
      <div className="space-y-2 rounded-lg border border-earth-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">剩餘額度提醒</span>{fieldSelect("balance", "剩餘提醒")}</div>
        {batch.balance.mode === "custom" && (() => { const value = batch.balance.value; return <>
          <label className="flex min-h-11 items-center justify-between text-sm">開啟<NotificationSwitch aria-label="批次剩餘提醒開啟" checked={value.enabled} onChange={e => setBatch(b => ({ ...b, balance: { mode: "custom", value: { ...value, enabled: e.target.checked } } }))} /></label>
          {value.enabled && units.map(u => <ThresholdInput key={u} label={`批次${QUOTA_UNIT_LABEL[u]}數門檻`} unit={QUOTA_UNIT_LABEL[u]} max={thresholdMax(module)} value={value.thresholds[u]} onChange={n => setBatch(b => ({ ...b, balance: { mode: "custom", value: { ...value, thresholds: { ...value.thresholds, [u]: n } } } }))} />)}
          {value.enabled && units.length > 1 && <p className="text-xs text-earth-500">範圍內含{units.map(u => `${QUOTA_UNIT_LABEL[u]}數`).join("、")}方案，已依單位分組設定門檻。</p>}
        </>; })()}
      </div>
      <div className="space-y-2 rounded-lg border border-earth-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium">到期提醒</span>{fieldSelect("expiry", "到期提醒")}</div>
        {batch.expiry.mode === "custom" && (() => { const value = batch.expiry.value; return <>
          <label className="flex min-h-11 items-center justify-between text-sm">開啟<NotificationSwitch aria-label="批次到期提醒開啟" checked={value.enabled} onChange={e => setBatch(b => ({ ...b, expiry: { mode: "custom", value: { ...value, enabled: e.target.checked } } }))} /></label>
          {value.enabled && <DayTagInput label="批次到期提醒" days={value.days} onChange={days => setBatch(b => ({ ...b, expiry: { mode: "custom", value: { ...value, days } } }))} />}
        </>; })()}
      </div>
    </div>
    <div className="flex justify-end"><button type="button" className={primaryBtn} onClick={onApply}>套用到 {batch.scope === "all" ? counts.all : batch.scope === "filtered" ? counts.filtered : counts.selected} 個方案</button></div>
  </div>;
}

function sampleBalance(module: PlanReminderModule, name: string, unit: QuotaUnit, threshold: number) {
  const u = QUOTA_UNIT_LABEL[unit], held = threshold > 0 ? 1 : 0, remaining = threshold + held;
  if (module === "beauty") return `「${name}」剩餘 ${remaining} 次，已預約占用 ${held} 次，可用 ${threshold} 次。各張共用方案分開計算。`;
  return `「${name}」剩餘 ${remaining} ${u}，已預約占用 ${held} ${u}，可用 ${threshold} ${u}。預約占用尚未正式使用額度；同張共卡成員共用此額度，各張卡分開計算。`;
}
function PreviewCards({ module, name, unit, rule, masterOff }: { module: PlanReminderModule; name: string; unit: QuotaUnit; rule: PlanRule; masterOff: boolean }) {
  const u = QUOTA_UNIT_LABEL[unit];
  return <div className="space-y-4">
    {rule.balance.enabled && rule.balance.threshold !== null
      ? <LineCardPreview title="方案可用額度提醒" subtitle={`示意：可用剩 ${rule.balance.threshold} ${u}時`} actions={[{ label: "查看我的方案" }, { label: "立即預約", variant: "outline" }, { label: "購買／續購方案", variant: "outline" }, { label: "諮詢店長", variant: "link" }]}>{sampleBalance(module, name, unit, rule.balance.threshold)}</LineCardPreview>
      : <p className="rounded-lg border border-dashed border-earth-300 p-3 text-sm text-earth-600">剩餘額度提醒關閉：此方案不發送剩餘／用完提醒。</p>}
    {rule.expiry.enabled
      ? <div className={masterOff ? "opacity-60" : ""}><LineCardPreview title="方案即將到期提醒" subtitle={`到期前 ${rule.expiry.days.join("、")} 天各一次・示意為 ${rule.expiry.days[0]} 天前`} actions={[{ label: "查看方案與期限" }, { label: "立即預約", variant: "outline" }, { label: "購買／續購方案", variant: "outline" }, { label: "諮詢店長", variant: "link" }]}><p className="font-semibold">王小美 您好</p><p>方案名稱　{name}</p><p>示意：剩餘 5 {u}／占用 3 {u}／可用 2 {u}</p><p>通知會帶入該張方案的實際到期日。</p></LineCardPreview>{masterOff && <p className="mt-2 text-sm text-amber-800">全店到期提醒關閉中，目前不會發送。</p>}</div>
      : <p className="rounded-lg border border-dashed border-earth-300 p-3 text-sm text-earth-600">到期提醒關閉：此方案不發送到期提醒。</p>}
  </div>;
}
function ReminderPreview({ module, focus, state, defaults, units, batch, batchUnits, masterOff }: { module: PlanReminderModule; focus: Focus; state?: { plan: PlanReminderPlan; rule: PlanRule }; defaults: StoreDefaults; units: QuotaUnit[]; batch: BatchDraft; batchUnits: QuotaUnit[]; masterOff: boolean }) {
  let title: string, body: ReactNode;
  if (focus.kind === "plan" && state) {
    title = state.plan.name;
    body = <PreviewCards module={module} name={state.plan.name} unit={state.plan.unit} rule={state.rule} masterOff={masterOff} />;
  } else if (focus.kind === "batch") {
    title = "批次設定";
    const list = batchUnits.length ? batchUnits : units;
    body = <div className="space-y-6">{list.map(u => <div key={u}>{list.length > 1 && <p className="mb-2 text-sm font-medium text-earth-700">{QUOTA_UNIT_LABEL[u]}數方案</p>}<PreviewCards module={module} name={`示意${QUOTA_UNIT_LABEL[u]}數方案`} unit={u} masterOff={masterOff} rule={{
      balance: batch.balance.mode === "custom" ? { enabled: batch.balance.value.enabled, threshold: batch.balance.value.thresholds[u] ?? null } : batch.balance.mode === "default" ? { enabled: defaults.balance.enabled && defaults.balance.thresholds[u] !== undefined, threshold: defaults.balance.thresholds[u] ?? null } : { enabled: false, threshold: null },
      expiry: batch.expiry.mode === "custom" ? batch.expiry.value : batch.expiry.mode === "default" ? defaults.expiry : { enabled: false, days: [] },
    }} />{batch.balance.mode === "skip" && batch.expiry.mode === "skip" && <p className="mt-2 text-sm text-earth-500">選擇批次動作後即時顯示。</p>}</div>)}</div>;
  } else {
    title = "全店預設";
    body = <div className="space-y-6">{units.map(u => <div key={u}>{units.length > 1 && <p className="mb-2 text-sm font-medium text-earth-700">{QUOTA_UNIT_LABEL[u]}數方案</p>}<PreviewCards module={module} name={`示意${QUOTA_UNIT_LABEL[u]}數方案`} unit={u} masterOff={masterOff} rule={{ balance: { enabled: defaults.balance.enabled && defaults.balance.thresholds[u] !== undefined, threshold: defaults.balance.thresholds[u] ?? null }, expiry: defaults.expiry }} /></div>)}</div>;
  }
  return <div className="p-4">
    <div className="mb-3"><p className="text-xs font-medium tracking-wide text-earth-500">通知預覽・{title}</p><p className="text-sm text-amber-800">示意資料，預覽不會發送通知；實際內容帶入顧客與方案資料。</p></div>
    {body}
  </div>;
}

function SaveSummary({ computed, defaultsDirty, before, after, units }: { computed: ReturnType<typeof computePlanReminderSave>; defaultsDirty: boolean; before: StoreDefaults; after: StoreDefaults; units: QuotaUnit[] }) {
  const s = computed.summary;
  return <div role="region" aria-label="儲存前確認" className="mb-3 max-h-[40dvh] overflow-y-auto rounded-lg border border-primary-200 bg-primary-50 p-3 text-sm text-earth-800">
    <p className="font-semibold">確認儲存：影響 {s.affected} 個方案</p>
    <ul className="mt-1 list-disc space-y-0.5 pl-5">
      {defaultsDirty && computed.defaultsChanged.balance && <li>全店預設・剩餘提醒：{defaultsBalanceText(before, units)} → {defaultsBalanceText(after, units)}</li>}
      {defaultsDirty && computed.defaultsChanged.expiry && <li>全店預設・到期提醒：{expiryText(before.expiry)} → {expiryText(after.expiry)}</li>}
      {s.followDefault > 0 && <li>沿用預設而一併更新：{s.followDefault} 項</li>}
      {s.toCustom > 0 && <li>改為個別設定：{s.toCustom} 項</li>}
      {s.toDefault > 0 && <li>恢復沿用預設：{s.toDefault} 項</li>}
      {s.customEdited > 0 && <li>調整個別設定：{s.customEdited} 項</li>}
    </ul>
    <p className="mt-2 text-xs text-earth-600">只更新提醒設定，不會立即發送通知，也不變更顧客方案餘額、期限、扣課或帳務。</p>
  </div>;
}

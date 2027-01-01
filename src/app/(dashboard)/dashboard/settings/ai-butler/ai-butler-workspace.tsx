"use client";

import { MessengerConnectionRow, type LegacyMigrationStatus, type MessengerConnectionStatus } from "./messenger-connection-row";
import { useState, useTransition, type ReactNode } from "react";
import { NotificationSwitch } from "@/components/admin/notification-switch";
import { DashboardLink } from "@/components/dashboard-link";
import { ReminderSettingRow, ReminderSettingsList, ReminderSettingsScope, closeReminderRow } from "@/components/admin/reminder-settings-list";
import {
  AI_BUTLER_ALWAYS_HUMAN, AI_BUTLER_CAPABILITIES, AI_BUTLER_LATE_CANCEL_POLICIES, STORE_AI_MODULE_CAPABILITIES, type StoreAiModule,
  AI_BUTLER_HANDOFF_IDLE_MAX, AI_BUTLER_HANDOFF_IDLE_MIN, AI_BUTLER_HANDOFF_IDLE_PRESETS, AI_BUTLER_DEFAULT_NAME, AI_BUTLER_HOURS_LABEL, AI_BUTLER_KNOWLEDGE_FIELDS,
  AI_BUTLER_KNOWLEDGE_MAX, AI_BUTLER_NAME_MAX, AI_BUTLER_STYLE_MAX,
  describeAiButlerHours, isAiButlerOnDuty,
  type AiButlerCustomWindow, type AiButlerHoursMode, type AiButlerSettings,
} from "@/lib/ai-butler-settings";
import type { AiButlerSettingsSnapshot } from "@/server/services/ai-butler-settings";
import { readKnowledgeReviewSources, saveAiButlerSection } from "./actions";
import { AiButlerTrialChat, type TrialToday } from "./ai-butler-trial-chat";

type Section = "enabled" | "profile" | "serviceHours" | "capabilities" | "knowledge" | "humanHandoff";
type DutyContext = Omit<Parameters<typeof isAiButlerOnDuty>[0], "settings">;
const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const inline = "min-h-11 rounded-lg border border-earth-300 px-3 text-sm";
const input = `${inline} w-full`;
const primary = "min-h-11 rounded-lg bg-primary-600 px-4 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60";
const secondary = "min-h-11 rounded-lg border border-earth-300 px-4 text-sm text-earth-700 hover:bg-earth-50";

export function AiButlerWorkspace({ storeId, module = "steamfoot", initial, dutyContext, lineConnected, trialToday, messengerConnection, messengerReady, messengerMigration }: {
  messengerConnection: MessengerConnectionStatus; messengerReady: boolean; messengerMigration?: LegacyMigrationStatus;
  storeId: string; module?: StoreAiModule; initial: AiButlerSettingsSnapshot; dutyContext: DutyContext; lineConnected: boolean; trialToday: TrialToday;
}) {
  // Only what this module can do is shown; saved choices for the rest stay unchanged.
  const offered = AI_BUTLER_CAPABILITIES.filter((c) => STORE_AI_MODULE_CAPABILITIES[module].includes(c.key));
  const [snapshot, setSnapshot] = useState(initial);
  const [pending, setPending] = useState<Section | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Section, string>>>({});
  // M5 K5: short hints after saving 門市知識 when a note clearly contradicts a back-office price (saved as is).
  const [knowledgeHints, setKnowledgeHints] = useState<string[]>([]);
  // Bumped only when that section itself saved: its draft syncs and the row collapses.
  const [saved, setSaved] = useState<Record<Section, number>>({ enabled: 0, profile: 0, serviceHours: 0, capabilities: 0, knowledge: 0, humanHandoff: 0 });
  const [, startTransition] = useTransition();
  const s = snapshot.settings;

  /** Saves one section; only the server-confirmed settings replace local state (Framework §18). */
  const save = (section: Section, value: unknown, onDone?: () => void) => {
    setPending(section);
    setErrors((e) => ({ ...e, [section]: undefined }));
    startTransition(async () => {
      try {
        const result = await saveAiButlerSection({ storeId, section, value });
        if (!result.success) setErrors((e) => ({ ...e, [section]: result.error }));
        else {
          const { knowledgeHints: hints, ...next } = result.data;
          if (section === "knowledge") setKnowledgeHints(hints ?? []);
          setSnapshot(next); setSaved((v) => ({ ...v, [section]: v[section] + 1 })); onDone?.();
        }
      } catch {
        setErrors((e) => ({ ...e, [section]: "結果未確認，請重新整理後核對" }));
      } finally {
        setPending(null);
      }
    });
  };

  const onDuty = isAiButlerOnDuty({ settings: s, ...dutyContext });
  const readCount = offered.filter((c) => c.kind === "read" && s.capabilities[c.key]).length;
  const writeCount = offered.filter((c) => c.kind === "write" && s.capabilities[c.key]).length;
  const knowledgeCount = Object.keys(s.knowledge).length;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section aria-label="AI 數位管家狀態" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-earth-200 bg-white px-4 py-3 shadow-sm">
        <div className="min-w-0">
          <p className="font-semibold text-earth-900">{s.assistantName ?? AI_BUTLER_DEFAULT_NAME}</p>
          <p className="text-sm text-earth-600">
            <span role="status" className={`font-semibold ${s.enabled ? "text-green-700" : "text-earth-600"}`}>
              {s.enabled ? (onDuty ? "已開啟・目前在服務時段" : "已開啟・目前非服務時段") : "已關閉"}
            </span>
            {s.enabled
              ? onDuty ? "・會回覆官方 LINE 上其他功能未處理的訊息" : "・非服務時段不回覆，維持原有 LINE 行為"
              : "・目前不回覆官方 LINE 訊息"}
          </p>
          {errors.enabled ? <p role="alert" className="text-sm text-red-700">{errors.enabled}</p> : null}
        </div>
        <label className="flex min-h-11 items-center gap-2">
          <span className="text-sm text-earth-600">{pending === "enabled" ? "儲存中…" : s.enabled ? "開啟" : "關閉"}</span>
          <NotificationSwitch aria-label="AI 數位管家開關" checked={s.enabled} disabled={pending !== null}
            onChange={(e) => save("enabled", { enabled: e.target.checked })} />
        </label>
      </section>

      <ReminderSettingsScope>
        <ReminderSettingsList label="AI 數位管家設定">
          <HoursRow settings={s} pending={pending === "serviceHours"} error={errors.serviceHours} save={save} savedVersion={saved.serviceHours} />
          <ProfileRow settings={s} pending={pending === "profile"} error={errors.profile} save={save} savedVersion={saved.profile} />
          <ReminderSettingRow title="工作權限" description={offered.some((c) => c.kind === "write") ? `查詢 ${readCount} 項・店務操作 ${writeCount} 項` : `查詢 ${readCount} 項`} action="修改"
            pending={pending === "capabilities"} error={errors.capabilities} resetToken={saved.capabilities}>
            <CapabilitiesEditor offered={offered} savedVersion={saved.capabilities} settings={s} pending={pending === "capabilities"} onSave={(value, done) => save("capabilities", value, done)} />
          </ReminderSettingRow>
          <ReminderSettingRow title="門市知識" description={<>{`沿用門市營運資料${knowledgeCount ? `・補充 ${knowledgeCount} 項` : ""}`}
            {knowledgeHints.length ? <span role="status" className="mt-1 block break-words text-amber-800">{knowledgeHints.map((hint) => <span key={hint} className="block">{hint}</span>)}</span> : null}</>} action="修改"
            pending={pending === "knowledge"} error={errors.knowledge} resetToken={saved.knowledge}>
            <KnowledgeEditor key={storeId} storeId={storeId} savedVersion={saved.knowledge} settings={s} pending={pending === "knowledge"} onSave={(knowledge, done) => save("knowledge", { knowledge }, done)} />
          </ReminderSettingRow>
          <HandoffRow settings={s} pending={pending === "humanHandoff"} error={errors.humanHandoff} save={save} savedVersion={saved.humanHandoff} />
          <ReminderSettingRow title="官方 LINE" description={lineConnected ? "已串接門市官方 LINE・開啟且在服務時段時，AI 回覆其他功能未處理的訊息；已綁定會員可查詢與處理本人預約" : "尚未設定門市官方 LINE，AI 無法在 LINE 服務"}
            control={<span className={`text-sm ${lineConnected ? "text-green-700" : "text-earth-500"}`}>{lineConnected ? "已串接" : "未串接"}</span>} />
          <MessengerConnectionRow key={storeId} storeId={storeId} initial={messengerConnection} ready={messengerReady} initialMigration={messengerMigration} />
          <ReminderSettingRow title="AI 試聊" description="以本店設定模擬顧客對話；不影響真實資料" action="開始試聊">
            <AiButlerTrialChat storeId={storeId} initialToday={trialToday} assistantName={s.assistantName ?? AI_BUTLER_DEFAULT_NAME} />
          </ReminderSettingRow>
        </ReminderSettingsList>
      </ReminderSettingsScope>
    </div>
  );
}

type SaveFn = (section: Section, value: unknown, onDone?: () => void) => void;

/**
 * Local draft of one section. It follows the confirmed value while untouched,
 * keeps the user's edits when someone else changes the section meanwhile, and
 * resyncs after this section's own successful save (savedVersion changes).
 */
function useSectionDraft<T>(confirmed: T, savedVersion: number) {
  const key = JSON.stringify(confirmed);
  const [draft, setDraft] = useState(confirmed);
  const [base, setBase] = useState({ key, savedVersion });
  if (base.key !== key || base.savedVersion !== savedVersion) {
    const untouched = JSON.stringify(draft) === base.key;
    if (untouched || base.savedVersion !== savedVersion) setDraft(confirmed);
    setBase({ key, savedVersion });
  }
  return [draft, setDraft, JSON.stringify(draft) !== key] as const;
}

function Actions({ pending, onSave, saveLabel = "儲存" }: { pending: boolean; onSave: () => void; saveLabel?: string }) {
  return (
    <div className="mt-3 flex flex-wrap justify-end gap-2">
      <button type="button" className={secondary} disabled={pending} onClick={closeReminderRow}>取消</button>
      <button type="button" className={primary} disabled={pending} onClick={onSave}>{pending ? "儲存中…" : saveLabel}</button>
    </div>
  );
}

function HoursRow({ settings, pending, error, save, savedVersion }: { settings: AiButlerSettings; pending: boolean; error?: string; save: SaveFn; savedVersion: number }) {
  const [draft, setDraft, dirty] = useSectionDraft(settings.serviceHours, savedVersion);
  const mode = draft.mode;
  const custom: AiButlerCustomWindow[] = draft.custom.length ? draft.custom : [{ weekday: 1, start: "21:00", end: "09:00" }];
  const setMode = (next: AiButlerHoursMode) => setDraft({ mode: next, custom: next === "CUSTOM" ? custom : [] });
  const setCustom = (next: AiButlerCustomWindow[]) => setDraft({ mode, custom: next });
  return (
    <ReminderSettingRow title="服務時間" description={describeAiButlerHours(settings.serviceHours)} action="修改" pending={pending} error={error} dirty={dirty} resetToken={savedVersion}>
      <fieldset className="flex flex-col gap-2 text-sm">
        <legend className="sr-only">服務時間</legend>
        {(Object.keys(AI_BUTLER_HOURS_LABEL) as AiButlerHoursMode[]).map((key) => (
          <label key={key} className="flex min-h-11 items-center gap-2">
            <input type="radio" name="ai-hours" checked={mode === key} onChange={() => setMode(key)} />
            {AI_BUTLER_HOURS_LABEL[key]}
          </label>
        ))}
        {mode === "CUSTOM" ? (
          <div className="flex flex-col gap-2 pl-6">
            {custom.map((w, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select aria-label="星期" value={w.weekday} className={`${inline} w-24`}
                  onChange={(e) => setCustom(custom.map((x, j) => (j === i ? { ...x, weekday: Number(e.target.value) } : x)))}>
                  {WEEKDAYS.map((d, n) => <option key={n} value={n}>週{d}</option>)}
                </select>
                <input type="time" aria-label="開始" value={w.start} className={`${inline} w-32`}
                  onChange={(e) => setCustom(custom.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                <span>～</span>
                <input type="time" aria-label="結束" value={w.end} className={`${inline} w-32`}
                  onChange={(e) => setCustom(custom.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
                <button type="button" className={secondary} onClick={() => setCustom(custom.filter((_, j) => j !== i))} disabled={custom.length === 1}>移除</button>
              </div>
            ))}
            <button type="button" className={`${secondary} self-start`} onClick={() => setCustom([...custom, { weekday: 1, start: "09:00", end: "18:00" }])}>新增時段</button>
            <p className="text-earth-500">結束早於開始代表跨午夜，例如 21:00～09:00 會服務到隔天早上。</p>
          </div>
        ) : null}
        <p className="text-earth-500">AI 服務時間不等於可預約時間；預約仍依門市規則。門市開關關閉時，任何時段都不服務。</p>
      </fieldset>
      <Actions pending={pending} onSave={() => save("serviceHours", { serviceHours: { mode, custom: mode === "CUSTOM" ? custom : [] } })} />
    </ReminderSettingRow>
  );
}

function HandoffRow({ settings, pending, error, save, savedVersion }: { settings: AiButlerSettings; pending: boolean; error?: string; save: SaveFn; savedVersion: number }) {
  const [draft, setDraft, dirty] = useSectionDraft(settings.humanHandoff, savedVersion);
  const summary = settings.humanHandoff.resume === "MANUAL" ? "手動恢復：店長處理完成後恢復" : `自動恢復：顧客閒置 ${settings.humanHandoff.idleMinutes} 分鐘`;
  return (
    <ReminderSettingRow title="真人接手" description={summary} action="修改" pending={pending} error={error} dirty={dirty} resetToken={savedVersion}>
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-earth-600">顧客要求真人客服後，AI 只暫停這位顧客，不影響其他顧客。恢復後仍依開關、服務時間與工作權限運作。</p>
        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">恢復方式</legend>
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="handoff-resume" checked={draft.resume === "MANUAL"} onChange={() => setDraft({ ...draft, resume: "MANUAL" })} />
            手動恢復：在「LINE 自動回覆名單」把這位顧客的真人客服案件結案後恢復
          </label>
          <label className="flex min-h-11 items-center gap-2">
            <input type="radio" name="handoff-resume" checked={draft.resume === "AUTO"} onChange={() => setDraft({ ...draft, resume: "AUTO" })} />
            自動恢復：門市人員已接手後，顧客閒置一段時間再恢復
          </label>
        </fieldset>
        {draft.resume === "AUTO" ? (
          <div className="flex flex-col gap-2 pl-6">
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="閒置分鐘快速選擇">
              {AI_BUTLER_HANDOFF_IDLE_PRESETS.map((m) => (
                <button key={m} type="button" onClick={() => setDraft({ ...draft, idleMinutes: m })} aria-pressed={draft.idleMinutes === m}
                  className={`min-h-11 rounded-lg border px-3 ${draft.idleMinutes === m ? "border-primary-600 bg-primary-50 font-medium text-primary-700" : "border-earth-300 text-earth-700 hover:bg-earth-50"}`}>
                  {m} 分鐘
                </button>
              ))}
            </div>
            <label className="flex flex-wrap items-center gap-2">
              <span className="text-earth-600">自訂</span>
              <input type="number" inputMode="numeric" min={AI_BUTLER_HANDOFF_IDLE_MIN} max={AI_BUTLER_HANDOFF_IDLE_MAX} value={draft.idleMinutes}
                onChange={(e) => setDraft({ ...draft, idleMinutes: Number(e.target.value) })} className={`${inline} w-28`} aria-label="閒置分鐘" />
              <span className="text-earth-600">分鐘（{AI_BUTLER_HANDOFF_IDLE_MIN}～{AI_BUTLER_HANDOFF_IDLE_MAX}）</span>
            </label>
            <p className="text-earth-500">
              尚未有人處理的案件不會因逾時恢復；需在 LINE 自動回覆名單標記「聯繫中」或記錄聯繫後才開始計時，顧客每傳新訊息就重新計時。
              在 LINE 官方帳號後台直接回覆顧客，系統無法偵測，不會延後計時。
            </p>
          </div>
        ) : null}
        <DashboardLink href="/dashboard/digital-butler/leads?handoff=waiting" className="inline-flex min-h-11 items-center self-start text-primary-700 underline">查看等待真人的顧客</DashboardLink>
      </div>
      <Actions pending={pending} onSave={() => save("humanHandoff", { humanHandoff: draft })} />
    </ReminderSettingRow>
  );
}

function ProfileRow({ settings, pending, error, save, savedVersion }: { settings: AiButlerSettings; pending: boolean; error?: string; save: SaveFn; savedVersion: number }) {
  const [draft, setDraft, dirty] = useSectionDraft({ name: settings.assistantName ?? "", note: settings.styleNote ?? "" }, savedVersion);
  const { name, note } = draft;
  const setName = (value: string) => setDraft({ ...draft, name: value });
  const setNote = (value: string) => setDraft({ ...draft, note: value });
  return (
    <ReminderSettingRow title="服務方式" description={`智能適應${settings.styleNote ? "・已補充說明" : ""}`} action="修改" pending={pending} error={error} dirty={dirty} resetToken={savedVersion}>
      <div className="flex flex-col gap-3 text-sm">
        <p className="text-earth-600">AI 依門市特色、顧客需求與對話情境自行調整語氣與說明方式，不需另外選擇固定風格。名稱用於 AI 自我介紹與試聊；補充說明是回覆語氣與服務方式的參考，不會改變門市資料、預約規則或工作權限。</p>
        <Field label={`AI 數位管家名稱（最多 ${AI_BUTLER_NAME_MAX} 字）`}>
          <input value={name} maxLength={AI_BUTLER_NAME_MAX} placeholder={AI_BUTLER_DEFAULT_NAME} onChange={(e) => setName(e.target.value)} className={input} />
        </Field>
        <Field label={`補充說明（選填，最多 ${AI_BUTLER_STYLE_MAX} 字）`}>
          <textarea value={note} maxLength={AI_BUTLER_STYLE_MAX} rows={3} onChange={(e) => setNote(e.target.value)} className={`${input} py-2`}
            placeholder="例如：希望像店長一樣親切自然，先了解顧客需求再建議，不過度推銷。" />
        </Field>
        <p className="text-earth-500">顧客會清楚知道正在與 AI 對話。</p>
      </div>
      <Actions pending={pending} onSave={() => save("profile", { assistantName: name, styleNote: note })} />
    </ReminderSettingRow>
  );
}

function CapabilitiesEditor({ offered, settings, pending, onSave, savedVersion }: { offered: typeof AI_BUTLER_CAPABILITIES[number][]; settings: AiButlerSettings; pending: boolean; onSave: (v: Pick<AiButlerSettings, "capabilities" | "lateCancelPolicy">, done: () => void) => void; savedVersion: number }) {
  const [draft, setDraft] = useSectionDraft({ capabilities: settings.capabilities, lateCancelPolicy: settings.lateCancelPolicy }, savedVersion);
  const caps = draft.capabilities;
  const setCaps = (capabilities: AiButlerSettings["capabilities"]) => setDraft({ ...draft, capabilities });
  const group = (kind: "read" | "write", title: string) => (
    <div>
      <p className="mb-1 font-medium text-earth-800">{title}</p>
      {offered.filter((c) => c.kind === kind).map((c) => {
        // A sub-option sits under the permission it extends and only works while that one is on.
        const parent = "dependsOn" in c ? c.dependsOn : null;
        const inactive = !!parent && !caps[parent];
        return (
          <label key={c.key} className={`flex min-h-11 items-center justify-between gap-3 border-b border-earth-100 ${parent ? "pl-6" : ""}`}>
            <span className={inactive ? "text-earth-500" : "text-earth-800"}>
              {c.label}{inactive && <span className="block text-earth-500">需先開啟「{offered.find((p) => p.key === parent)?.label}」</span>}
            </span>
            <NotificationSwitch aria-label={c.label} checked={caps[c.key]} disabled={inactive} onChange={(e) => setCaps({ ...caps, [c.key]: e.target.checked })} />
          </label>
        );
      })}
    </div>
  );
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-earth-500">工作能力將逐步開放；開放前不會執行，開放後依此授權，並由系統核對顧客身分、門市規則與即時狀態。</p>
      {group("read", "查詢")}
      {offered.some((c) => c.kind === "write") && group("write", "店務操作")}
      {offered.some((c) => c.key === "no_show_makeup") && <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 font-medium text-earth-800">臨時無法前來（超過自行取消期限）</legend>
        {AI_BUTLER_LATE_CANCEL_POLICIES.map((p) => (
          <label key={p.key} className="flex min-h-11 items-center gap-2">
            <input type="radio" name="late-cancel-policy" checked={draft.lateCancelPolicy === p.key} onChange={() => setDraft({ ...draft, lateCancelPolicy: p.key })} />
            {p.label}
          </label>
        ))}
        <p className="text-earth-500">期限內由 AI 依「協助取消預約」權限處理；超過期限後依此選擇。扣堂與發券需同時開啟「依門市規則處理未到與補課券」；補課預約未到不會再發補課券。處理後即時通知店長。</p>
      </fieldset>}
      <p className="text-earth-600">一律交由真人：{AI_BUTLER_ALWAYS_HUMAN.join("、")}。</p>
      <Actions pending={pending} onSave={() => onSave(draft, () => undefined)} />
    </div>
  );
}

function KnowledgeEditor({ storeId, settings, pending, onSave, savedVersion }: { storeId: string; settings: AiButlerSettings; pending: boolean; onSave: (v: AiButlerSettings["knowledge"], done: () => void) => void; savedVersion: number }) {
  const [values, setValues] = useSectionDraft<Record<string, string>>(Object.fromEntries(AI_BUTLER_KNOWLEDGE_FIELDS.map((f) => [f.key, settings.knowledge[f.key] ?? ""])), savedVersion);
  const [reviewSources, setReviewSources] = useState<string[] | null>(null);
  const [reviewError, setReviewError] = useState<string>();
  const [reviewLoading, startReview] = useTransition();
  const loadReviewSources = () => {
    setReviewError(undefined);
    startReview(async () => {
      try {
        const result = await readKnowledgeReviewSources(storeId);
        if (result.success) setReviewSources(result.data);
        else setReviewError(result.error);
      } catch {
        setReviewError("暫時無法取得待查證來源，請重試");
      }
    });
  };
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-earth-600">
        AI 直接沿用門市已建立的營業時間與公休、服務項目與價格、方案、預約規則與聯絡資訊，同一份資料只維護一次；修改請到原本的設定頁。以下只補充系統沒有的資訊。
      </p>
      <div className="min-w-0 space-y-2">
        <button type="button" className={secondary} disabled={reviewLoading} onClick={loadReviewSources}>
          {reviewLoading ? "載入中…" : "查看待查證公開來源"}
        </button>
        {reviewError ? <p role="alert" className="break-words text-red-700">{reviewError}</p> : null}
        {reviewSources?.length ? <>
          <p className="text-earth-600">請核對原始來源。確認後在下方填寫適用於本店的知識，儲存後供 AI 使用。</p>
          <ul className="space-y-1">
            {reviewSources.map((url) => <li key={url}>
              <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 max-w-full items-center break-all underline">{url}</a>
            </li>)}
          </ul>
        </> : reviewSources ? <p role="status" className="text-earth-600">近期沒有待查證的公開來源。</p> : null}
      </div>
      {AI_BUTLER_KNOWLEDGE_FIELDS.map((f) => (
        <Field key={f.key} label={`${f.label}（選填，最多 ${AI_BUTLER_KNOWLEDGE_MAX} 字）`}>
          <textarea value={values[f.key]} rows={2} maxLength={AI_BUTLER_KNOWLEDGE_MAX} className={`${input} py-2`}
            onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
        </Field>
      ))}
      <p className="text-earth-500">顧客對話不會自動變成門市知識。</p>
      <Actions pending={pending} onSave={() => onSave(values, () => undefined)} />
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-earth-600">{label}</span>
      {children}
    </label>
  );
}

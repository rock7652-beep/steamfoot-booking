"use client";
import { useEffect, useRef, useState } from "react";
import { useCourseDraftGuard } from "@/components/admin/use-course-draft-guard";
import { announcementImageUrl, announcementStatus, type AnnouncementDisplayMode, type AnnouncementSnapshot, type ImageAnnouncement } from "@/lib/image-announcements";
import { readAnnouncementInsights, reRecognizeAnnouncement, setAnnouncementCited, type AnnouncementInsightsResult, type AnnouncementInsightView } from "@/server/actions/announcement-insights";
import { AnnouncementAiInsight } from "./ai-insight";

type Draft = Omit<ImageAnnouncement, "displayMode"> & { displayMode: AnnouncementDisplayMode; file?: File; url: string; notice?: string };
const button = "min-h-11 min-w-11 rounded-lg border border-earth-200 px-3 text-sm disabled:opacity-40";
async function prepareImage(file: File): Promise<{ file: File; notice: string }> {
  if (!["image/jpeg", "image/png"].includes(file.type)) throw Error("請上傳 JPG 或 PNG 圖片");
  if (file.size > 20 * 1024 * 1024) throw Error("原始圖片請小於 20 MB");
  const bitmap = await createImageBitmap(file);
  try {
    const { width, height } = bitmap;
    if (width * height > 50_000_000) throw Error("圖片尺寸過大，請縮小後上傳");
    const notices: string[] = [];
    if (Math.min(width, height) < 800) notices.push("解析度偏低，請確認放大後文字清楚");
    let scale = Math.min(1, 2400 / Math.max(width, height));
    for (let attempt = 0; attempt < 6; attempt++) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d")!;
      context.fillStyle = "white"; context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.88));
      if (blob && blob.size <= 650_000) return { file: new File([blob], "announcement.jpg", { type: "image/jpeg" }), notice: notices.join("・") };
      scale *= 0.8;
    }
    throw Error("圖片壓縮失敗，請縮小圖片後重試");
  } finally { bitmap.close(); }
}
export function ImageAnnouncementManager({ initial, storeId, storeSlug, canManage }: { initial: AnnouncementSnapshot; storeId: string; storeSlug: string; canManage: boolean }) {
  const fromSnapshot = (snapshot: AnnouncementSnapshot): Draft[] => snapshot.items.map(item => ({ ...item, displayMode: item.displayMode ?? "original", url: announcementImageUrl(storeSlug, item.id, true) }));
  const [saved, setSaved] = useState(initial);
  const [items, setItems] = useState<Draft[]>(() => fromSnapshot(initial));
  const [editing, setEditing] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const urls = useRef(new Set<string>());
  const drag = useRef<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const replacement = useRef<string | null>(null);
  useEffect(() => () => { urls.current.forEach(url => URL.revokeObjectURL(url)); }, []);
  // What the store AI read from each saved image (only when the store AI is on). Refreshed while reading.
  const [insights, setInsights] = useState<{ enabled: boolean; items: AnnouncementInsightView[] }>({ enabled: false, items: [] });
  const [insightBusy, setInsightBusy] = useState(false);
  const [insightRound, setInsightRound] = useState(0);
  function applyInsights(r: AnnouncementInsightsResult) { if (r.success && r.storeId === storeId) setInsights({ enabled: r.enabled, items: r.items }); else if (!r.success) setError(r.error); }
  useEffect(() => {
    let live = true, polls = 0, timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      const r = await readAnnouncementInsights({ storeId }).catch(() => null);
      if (!live || !r?.success || r.storeId !== storeId) return;
      setInsights({ enabled: r.enabled, items: r.items });
      const waiting = r.enabled && saved.items.some(item => ["顯示中", "排程中"].includes(announcementStatus(item)) && !r.items.some(i => i.assetId === item.id && i.status !== "PENDING"));
      if (waiting && ++polls < 24) timer = setTimeout(tick, 5000);
    };
    void tick();
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [storeId, saved, insightRound]);
  async function insightAction(run: () => Promise<AnnouncementInsightsResult>) {
    setInsightBusy(true); setError("");
    try { applyInsights(await run()); setInsightRound(v => v + 1); } catch { setError("操作失敗，請重試"); } finally { setInsightBusy(false); }
  }
  useCourseDraftGuard(dirty, pending);
  function changed(next: Draft[]) { setItems(next); setDirty(true); setMessage(""); setError(""); }
  function patch(id: string, values: Partial<Draft>) { changed(items.map(item => item.id === id ? { ...item, ...values } : item)); }
  function reorder(source: string, target: string) {
    const from = items.findIndex(item => item.id === source), to = items.findIndex(item => item.id === target);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...items]; next.splice(to, 0, next.splice(from, 1)[0]); changed(next);
  }
  async function upload(files: FileList | null) {
    if (!files?.length) return;
    const replacing = replacement.current;
    if (files.length > (replacing ? 1 : 5 - items.length)) { setError("最多 5 張圖片"); return; }
    setPending(true); setError("");
    try {
      const added: Draft[] = [];
      for (const original of Array.from(files)) {
        const prepared = await prepareImage(original);
        const url = URL.createObjectURL(prepared.file); urls.current.add(url);
        const old = items.find(item => item.id === replacing);
        added.push({ id: crypto.randomUUID(), enabled: old?.enabled ?? true, startsOn: old?.startsOn ?? "", endsOn: old?.endsOn ?? "", displayMode: old?.displayMode ?? "original", ...prepared, url });
      }
      changed(replacing ? items.map(item => item.id === replacing ? added[0] : item) : [...items, ...added]);
      if (replacing) setEditing(added[0].id);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "圖片讀取失敗"); }
    finally { setPending(false); replacement.current = null; if (input.current) input.current.value = ""; }
  }
  async function save() {
    setPending(true); setError(""); setMessage("");
    try {
      const body = new FormData();
      body.set("storeId", storeId); body.set("revision", String(saved.revision));
      body.set("items", JSON.stringify(items.map(({ id, startsOn, endsOn, enabled, displayMode }) => ({ id, startsOn, endsOn, enabled, displayMode }))));
      items.forEach(item => { if (item.file) body.set(item.id, item.file); });
      const response = await fetch("/api/image-announcements", { method: "POST", body });
      const result = await response.json();
      if (!response.ok) throw Error(result.error ?? "儲存失敗");
      setSaved(result); setItems(fromSnapshot(result)); setDirty(false); setEditing(null); setMessage("已儲存 ✓");
      urls.current.forEach(url => URL.revokeObjectURL(url)); urls.current.clear();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "儲存失敗，請重試"); }
    finally { setPending(false); }
  }
  return <div className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-earth-600">最多 5 張・可拖曳排序・每張圖片可選版型</p>
      {canManage && <div className="flex flex-wrap items-center gap-2">
        <span role="status" className="text-sm text-earth-600">{pending ? "處理中…" : dirty ? "未儲存" : message}</span>
        {dirty && <button type="button" disabled={pending} className={button} onClick={() => { if (confirm("放棄尚未儲存的變更？")) { setItems(fromSnapshot(saved)); setDirty(false); setEditing(null); setError(""); } }}>取消</button>}
        <button type="button" disabled={pending || items.length >= 5} className={button} onClick={() => { replacement.current = null; input.current?.click(); }}>＋上傳圖片</button>
        <button type="button" disabled={!dirty || pending} className={`${button} border-primary-700 bg-primary-700 text-white`} onClick={save}>儲存</button>
      </div>}
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    <input ref={input} type="file" accept="image/jpeg,image/png" multiple hidden onChange={event => void upload(event.target.files)} />
    {!items.length && <div className="rounded-xl border border-dashed border-earth-300 p-8 text-center text-sm text-earth-500">尚未上傳圖片</div>}
    <div className="grid min-w-0 grid-cols-1 items-start gap-3 md:grid-cols-2 2xl:grid-cols-3">
      {items.map((item, position) => <article key={item.id} data-image-id={item.id} className="min-w-0 overflow-hidden rounded-xl border border-earth-200 bg-white" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); if (canManage && !pending && drag.current) reorder(drag.current, item.id); drag.current = null; }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <div data-display-mode={item.displayMode} className={`flex w-full items-center justify-center overflow-hidden bg-earth-50 ${item.displayMode === "landscape" ? "mx-auto aspect-video max-w-[228px]" : "h-32"}`}>
          <img src={item.url} alt={`公告圖片 ${position + 1}`} className={item.displayMode === "landscape" ? "h-full w-full object-cover" : item.displayMode === "portrait" ? "h-full max-w-1/2 object-contain" : "h-full max-w-full object-contain"} />
        </div>
        <div className="space-y-1.5 p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium text-earth-700">{announcementStatus(item)}</span>{canManage && <button type="button" disabled={pending} className={`${button} min-h-9`} onClick={() => setEditing(editing === item.id ? null : item.id)}>{editing === item.id ? "收合" : "編輯"}</button>}</div>
          {item.notice && <p className="text-sm text-amber-700">{item.notice}</p>}
          {canManage && <div className="flex gap-1">
            <button type="button" aria-label={`拖曳第 ${position + 1} 張圖片`} draggable={!pending} disabled={pending} className={`${button} touch-none cursor-grab`} onDragStart={() => { drag.current = item.id; }} onPointerDown={event => { if (event.pointerType !== "mouse") { drag.current = item.id; event.currentTarget.setPointerCapture(event.pointerId); } }} onPointerUp={event => { if (event.pointerType !== "mouse") { const target = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-image-id]")?.getAttribute("data-image-id"); if (target && drag.current) reorder(drag.current, target); drag.current = null; } }}>⠿</button>
            <button type="button" aria-label={`上移第 ${position + 1} 張圖片`} className={button} disabled={pending || !position} onClick={() => reorder(item.id, items[position - 1].id)}>↑</button>
            <button type="button" aria-label={`下移第 ${position + 1} 張圖片`} className={button} disabled={pending || position === items.length - 1} onClick={() => reorder(item.id, items[position + 1].id)}>↓</button>
          </div>}
          {editing === item.id && <fieldset disabled={pending} className="min-w-0 space-y-2 border-t border-earth-100 pt-2">
            <button type="button" className={`${button} min-h-9 w-full`} onClick={() => { replacement.current = item.id; input.current?.click(); }}>更換圖片</button>
            <label className="block text-sm">前台版型
              <select aria-label={`第 ${position + 1} 張圖片前台版型`} value={item.displayMode} onChange={event => patch(item.id, { displayMode: event.target.value as AnnouncementDisplayMode })} className="mt-1 block min-h-11 w-full rounded-lg border border-earth-200 bg-white px-3">
                <option value="original">原比例・完整顯示</option>
                <option value="landscape">橫式橫幅・中央裁切</option>
                <option value="portrait">直式海報・完整顯示</option>
              </select>
            </label>
            <p className="text-xs text-earth-500">前台輪播高度固定；點圖片可檢視完整原圖。</p>
            <div className="grid min-w-0 grid-cols-2 gap-2">
              <label className="min-w-0 text-xs">上架日期 {!item.startsOn && <span className="text-earth-500">（立即）</span>}<input aria-label={`第 ${position + 1} 張上架日期`} type="date" value={item.startsOn} onChange={event => patch(item.id, { startsOn: event.target.value })} className="mt-1 block min-h-10 w-full min-w-0 rounded-lg border border-earth-200 px-2 text-sm" /></label>
              <label className="min-w-0 text-xs">下架日期 {!item.endsOn && <span className="text-earth-500">（不限）</span>}<input aria-label={`第 ${position + 1} 張下架日期`} type="date" min={item.startsOn} value={item.endsOn} onChange={event => patch(item.id, { endsOn: event.target.value })} className="mt-1 block min-h-10 w-full min-w-0 rounded-lg border border-earth-200 px-2 text-sm" /></label>
            </div>
            {item.startsOn && item.endsOn && item.endsOn < item.startsOn && <p className="text-sm text-red-700">下架日期不可早於上架日期</p>}
            <div className="flex items-center justify-between gap-2"><label className="flex min-h-9 items-center gap-2 text-sm"><input type="checkbox" checked={item.enabled} onChange={event => patch(item.id, { enabled: event.target.checked })} />啟用</label><button type="button" className={`${button} min-h-9 text-red-700`} onClick={() => { if (confirm("刪除此圖片？儲存後將從本店首頁移除，無法復原。")) { changed(items.filter(row => row.id !== item.id)); setEditing(null); } }}>刪除圖片</button></div>
          </fieldset>}
          {insights.enabled && saved.items.some(savedItem => savedItem.id === item.id && !item.file) && <AnnouncementAiInsight
            insight={insights.items.find(i => i.assetId === item.id)} canManage={canManage} busy={insightBusy || pending}
            shown={announcementStatus(saved.items.find(savedItem => savedItem.id === item.id)!) === "顯示中"}
            onRecognize={() => void insightAction(() => reRecognizeAnnouncement({ storeId, assetId: item.id }))}
            onCite={cited => void insightAction(() => setAnnouncementCited({ storeId, assetId: item.id, cited }))} />}
        </div>
      </article>)}
    </div>
  </div>;
}

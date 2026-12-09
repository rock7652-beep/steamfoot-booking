"use client";
import { useEffect, useRef, useState } from "react";
import { fixedReplyDefinition, type FixedReplyItem } from "@/lib/digital-butler-reply-content";
export function FixedReplyEditor({ storeId, keywords, items, disabled, onChange, onUploadingChange }: {
  storeId: string; keywords: string[]; items: FixedReplyItem[]; disabled: boolean;
  onUploadingChange: (busy: boolean) => void;
  onChange: (definition: ReturnType<typeof fixedReplyDefinition>) => void;
}) {
  const [uploading, setUploading] = useState(false); const [error, setError] = useState("");
  const alive = useRef(true); const current = useRef({ items, keywords });
  current.current = { items, keywords };
  useEffect(() => { alive.current = true; return () => { alive.current = false; onUploadingChange(false); }; }, [onUploadingChange]);
  const locked = disabled || uploading;
  const change = (next: FixedReplyItem[]) => onChange(fixedReplyDefinition(keywords, next));
  async function upload(file?: File) {
    if (!file) return;
    setError("");
    if (file.size > 2 * 1024 * 1024) { setError("圖片請小於 2 MB"); return; }
    setUploading(true); onUploadingChange(true);
    try {
      const response = await fetch("/api/digital-butler/reply-assets", { method: "POST", headers: { "content-type": file.type, "x-store-id": storeId }, body: file });
      const result = await response.json();
      if (!response.ok || !result.id) throw Error(result.error ?? "圖片上傳失敗，請重試");
      if (alive.current && current.current.items.length < 5) onChange(fixedReplyDefinition(current.current.keywords, [...current.current.items, { type: "image", assetId: result.id }]));
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "上傳失敗，請重試"); }
    finally { if (alive.current) { setUploading(false); onUploadingChange(false); } }
  }
  return <div className="mt-4 min-w-0 space-y-4">
    <label className="block font-medium">選單傳來的文字
      <input className="mt-1 min-h-11 w-full rounded-lg border border-earth-200 p-3" value={keywords.join("、")} disabled={locked}
        onChange={(e) => onChange(fixedReplyDefinition(e.target.value.split("、"), items))} />
      <span className="mt-1 block text-sm font-normal text-earth-500">與圖文選單文字相同；多個文字可用「、」分隔。</span>
    </label>
    <p className="text-sm text-earth-600">依序回覆以下內容（最多 5 則），只上傳可公開給顧客的素材。連結可直接貼在文字中；圖片會提供給 AI 理解，外部影片不會自動讀取。</p>
    {items.map((item, index) => <div key={index} className="min-w-0 rounded-lg border border-earth-200 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2"><span className="mr-auto font-medium">{index + 1}. {item.type === "text" ? "文字與連結" : "圖片"}</span>
        <button type="button" className="min-h-11 rounded border px-3 disabled:opacity-40" disabled={locked || index === 0} aria-label={`上移第 ${index + 1} 則`} onClick={() => { const next = [...items]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; change(next); }}>↑</button>
        <button type="button" className="min-h-11 rounded border px-3 disabled:opacity-40" disabled={locked || index === items.length - 1} aria-label={`下移第 ${index + 1} 則`} onClick={() => { const next = [...items]; [next[index + 1], next[index]] = [next[index], next[index + 1]]; change(next); }}>↓</button>
        <button type="button" className="min-h-11 rounded border px-3 disabled:opacity-40" disabled={locked || items.length === 1} onClick={() => change(items.filter((_, i) => i !== index))}>移除</button>
      </div>
      {item.type === "text" ? <textarea aria-label={`第 ${index + 1} 則文字`} rows={5} maxLength={5000} disabled={locked} value={item.text} className="w-full rounded-lg border border-earth-200 p-3 text-base" onChange={(e) => change(items.map((v, i) => i === index ? { type: "text", text: e.target.value } : v))} />
        // eslint-disable-next-line @next/next/no-img-element -- authenticated, store-bound private preview.
        : <img src={`/api/digital-butler/reply-assets/${item.assetId}?store=${encodeURIComponent(storeId)}&preview=1`} alt={`第 ${index + 1} 則回覆圖片`} className="max-h-80 max-w-full rounded object-contain" />}
    </div>)}
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={locked || items.length >= 5} className="min-h-11 rounded-lg border px-4 disabled:opacity-40" onClick={() => change([...items, { type: "text", text: "" }])}>＋ 文字／連結</button>
      <label className={`flex min-h-11 items-center rounded-lg border px-4 ${locked || items.length >= 5 ? "opacity-40" : "cursor-pointer"}`}>＋ 圖片
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={locked || items.length >= 5} className="sr-only" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
      </label>
    </div>
    {uploading ? <p role="status">圖片上傳中，請稍候…</p> : null}
    {error ? <p role="alert" className="break-words text-sm text-red-700">{error}</p> : null}
    <p className="text-sm text-amber-800">正式切換前，須停用 LINE 後台同一組原生自動回覆，避免重複發送。儲存草稿不會切換。</p>
  </div>;
}

"use client";

import { useEffect, useRef, useState } from "react";
import { changeStoreAiReplyAction, readStoreAiReplyAction, sendStoreAiReplyAction } from "@/server/actions/store-ai-manual-reply";

type Snapshot = NonNullable<Awaited<ReturnType<typeof readStoreAiReplyAction>>>;

export function ReplyComposer({ thread, initial }: { thread: string; initial: Snapshot }) {
  const [snapshot, setSnapshot] = useState(initial);
  const [returnedToAi, setReturnedToAi] = useState(initial.returnedToAi);
  const [draft, setDraft] = useState(initial.pending?.text ?? "");
  const [requestId, setRequestId] = useState(initial.pending?.id ?? null);
  const [lockedDraft, setLockedDraft] = useState(Boolean(initial.pending));
  const [status, setStatus] = useState(initial.active ? "" : initial.returnedToAi ? "已交還 AI。" : "正在接手…");
  const [working, setWorking] = useState(!initial.active && !initial.returnedToAi);
  const submitting = useRef(false);
  const taking = useRef<ReturnType<typeof changeStoreAiReplyAction> | null>(null);

  useEffect(() => {
    if (initial.active || initial.returnedToAi) return;
    let current = true;
    void (async () => {
      try {
        taking.current ??= changeStoreAiReplyAction(thread, "take");
        await taking.current;
        const update = await readStoreAiReplyAction(thread);
        if (!current) return;
        if (update) {
          setSnapshot(update);
          setReturnedToAi(update.returnedToAi);
        }
        setStatus(update?.active ? "" : "無法接手，請從最新的通知重新開啟。");
      } catch {
        if (current) setStatus("暫時無法接手，請重新整理再試。");
      } finally {
        if (current) setWorking(false);
      }
    })();
    return () => { current = false; };
  }, [initial.active, initial.returnedToAi, thread]);

  async function submit(action: "send" | "return" | "refresh") {
    if (submitting.current) return;
    submitting.current = true;
    setWorking(true);
    setStatus("");
    try {
      if (action === "send") {
        const id = requestId ?? crypto.randomUUID();
        setRequestId(id);
        const result = await sendStoreAiReplyAction(thread, id, draft);
        if (result === "SENT") {
          setDraft("");
          setRequestId(null);
          setLockedDraft(false);
          setStatus("已送出");
        } else if (result === "PENDING") {
          setLockedDraft(true);
          setStatus("LINE 尚未確認，請重試這則訊息。");
        } else {
          setRequestId(null);
          setLockedDraft(false);
          setStatus(result === "NOT_TAKEN" ? "這段對話目前未由門市接手。" : "LINE 無法送出，請確認後再試。");
        }
      } else if (action === "return") {
        const result = await changeStoreAiReplyAction(thread, "return");
        const returned = result === "RETURNED" || result === "ALREADY_AI";
        setReturnedToAi(returned);
        setStatus(returned ? "已交還 AI。" : "暫時無法交還，請先確認待發回覆。");
      }
      const update = await readStoreAiReplyAction(thread);
      if (update) {
        setSnapshot(update);
        setReturnedToAi(update.returnedToAi);
        if (update.pending) {
          setDraft(update.pending.text);
          setRequestId(update.pending.id);
          setLockedDraft(true);
        }
      }
    } catch {
      if (action === "send") setLockedDraft(true);
      setStatus("連線中斷，請重試。");
    } finally {
      setWorking(false);
      submitting.current = false;
    }
  }

  return (
    <section className="mx-auto grid w-full max-w-2xl min-w-0 gap-4 rounded-2xl border border-earth-200 bg-white p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="min-w-0 break-words text-lg font-semibold">{snapshot.name ?? "LINE 顧客"}</h2>
        <span className="text-sm text-earth-600">{snapshot.active ? "人工處理中 · AI 已暫停" : returnedToAi ? "AI 回覆中" : "尚未接手"}</span>
      </header>
      {snapshot.messages.length > 0 && (
        <div className="grid max-h-[36dvh] gap-3 overflow-y-auto rounded-xl bg-earth-50 p-3" aria-label="近期對話">
          {snapshot.messages.map(({ speaker, text }, index) => (
            <p key={index} className="whitespace-pre-wrap break-words text-base"><span className="text-sm font-medium">{speaker === "user" ? "顧客" : speaker === "staff" ? "門市" : "AI"}　</span>{text}</p>
          ))}
        </div>
      )}
      {snapshot.active && (
        <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); if (draft.trim()) void submit("send"); }}>
          <label htmlFor="store-line-reply" className="font-medium">回覆內容</label>
          <textarea id="store-line-reply" rows={3} maxLength={500} value={draft} readOnly={lockedDraft}
            onChange={(event) => setDraft(event.target.value)} className="w-full min-w-0 resize-y rounded-xl border border-earth-300 p-3 text-base max-md:text-[16px]!" />
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={working || !draft.trim()} className="min-h-11 rounded-xl bg-primary-700 px-4 text-white disabled:opacity-50">{lockedDraft ? "重試原訊息" : "送出 LINE"}</button>
            <button type="button" disabled={working || Boolean(draft.trim()) || lockedDraft} onClick={() => void submit("return")} className="min-h-11 rounded-xl border border-earth-300 px-4 disabled:opacity-50">交還 AI</button>
            <button type="button" disabled={working} onClick={() => void submit("refresh")} className="min-h-11 rounded-xl px-3 text-earth-700 disabled:opacity-50">更新對話</button>
          </div>
        </form>
      )}
      <p role="status" className="text-sm text-earth-700">{status}</p>
    </section>
  );
}

// Only server-owned roles and source IDs establish provenance. Never derive
// permission, consent or a booking operation from the text of a reply.
export function storeTurnContext(
  recent: readonly { speaker: "user" | "assistant"; text: string }[],
  sources: readonly { id: string }[],
  choosingSlot: boolean,
) {
  const has = (id: string) => sources.some(s => s.id === id);
  if (has("conversation-context")) return "先核對本輪引用與未回覆事項，引用缺失勿套用舊問題。";
  if (choosingSlot) return "待顧客選改期時段，仍須確認。";
  if (has("store-manual-replies")) return "有店長原文，按時間比對提議與顧客回覆。意願不代表已辦理。";
  if (has("store-delivered-replies")) return "先核對門市已送出的訊息，有待辦才接續。";
  const last = recent.at(-1);
  if (!last && sources.length) return "先核對可見來源，沒有新需求勿查個資。";
  if (!last) return "無前文。單純婉拒邀約不代表取消預約，勿查個資，wait。";
  if (last.speaker !== "assistant") return "前輪是顧客補充，合看未答需求。";
  // Identify the requested field from the previous assistant turn only.
  // The model still decides whether the customer is supplying it or changing topic.
  const tail = last.text.slice(-180);
  const requests = /(?:請問|請提供|請告訴|告訴我|想確認|方便提供|請回覆|請選擇|[?？])/u;
  if (!requests.test(tail)) return "前輪是你回覆顧客，核對有無未完需求。";
  if (/(?:人數|幾位|幾人|多少人)/u.test(tail)) return "你剛詢問人數。補人數時接續原需求並回覆，若為活動意願只轉達，不查預約。";
  return "你上輪有提問。顧客補資料時接續處理並回覆。";
}

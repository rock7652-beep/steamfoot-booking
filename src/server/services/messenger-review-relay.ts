import { createHmac } from "node:crypto";
import type { MessengerInquiryInput } from "./messenger-inquiry";

const PAGE = "1480746798455714";
const ENDPOINT = "https://steamfoot-meta-review.vercel.app/api/messenger/webhook";
const QUESTION = "測試 蒸管家明天下午有哪些空位？";

// Called only after Meta signature verification. Disabled outside the short review window.
export async function relayReview(
  entry: { id: string; messaging?: MessengerInquiryInput[] },
  secret: string,
): Promise<boolean> {
  if (entry.id !== PAGE || process.env.VERCEL_ENV !== "production") return false;
  const config = process.env.MESSENGER_REVIEW_WINDOW;
  if (!config) return false;
  const [until, owner, extra] = config.split(":");
  const now = Date.now();
  if (extra !== undefined || !/^\d{13}$/.test(until) || !/^[a-f0-9]{64}$/.test(owner)
    || Number(until) <= now || Number(until) > now + 1800000) return false;

  // Reserve only this page during review. Never forward raw envelopes or other entries.
  if (!Array.isArray(entry.messaging) || entry.messaging.length !== 1) return true;
  const event = entry.messaging[0];
  const sender = event?.sender?.id;
  const msg = event?.message;
  const ts = event?.timestamp;
  if (typeof sender !== "string" || !/^\d{6,24}$/.test(sender) || sender === PAGE
    || event.recipient?.id !== PAGE || typeof ts !== "number" || !Number.isSafeInteger(ts)
    || Math.abs(now - ts) > 60000 || msg?.text !== QUESTION || msg.is_echo
    || typeof msg.mid !== "string" || !msg.mid || msg.mid.length > 256
    || msg.attachments || msg.quick_reply || event.postback) return true;

  const mac = (s: string) => createHmac("sha256", secret).update(s).digest("hex");
  if (mac("review-owner:" + PAGE + "/" + sender) !== owner) return true;
  const body = JSON.stringify({ page: PAGE, sender, mid: msg.mid, timestamp: ts, text: QUESTION });
  try {
    const result = await fetch(ENDPOINT, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
      headers: { "content-type": "application/json", "x-review-proof": mac("relay-v1:" + body) },
      body,
    });
    console.info("[Messenger Review]", result.status);
  } catch {
    console.warn("[Messenger Review] isolated endpoint unreachable");
  }
  return true;
}

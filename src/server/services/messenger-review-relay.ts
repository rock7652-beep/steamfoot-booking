import { createHash, createHmac } from "node:crypto";
import type { MessengerInquiryInput } from "./messenger-inquiry";

const OWNER_PAGE = "1480746798455714";
const TEST_PAGE = "1618814324642473";

// An invalid override disables review routing, never redirecting a store.
function reviewPage() {
  const selected = process.env.MESSENGER_REVIEW_TEST_PAGE;
  return selected === undefined ? OWNER_PAGE : selected === TEST_PAGE ? TEST_PAGE : null;
}
const ENDPOINT = "https://steamfoot-meta-review.vercel.app/api/messenger/webhook";
const QUESTION = "測試 蒸管家明天下午有哪些空位？";

// Called only after Meta signature verification. Disabled outside the short review window.
export async function relayReview(
  entry: { id: string; messaging?: MessengerInquiryInput[] },
  secret: string,
): Promise<boolean> {
  const PAGE = reviewPage();
  if (!PAGE || entry.id !== PAGE || process.env.VERCEL_ENV !== "production") return false;
  const config = process.env.MESSENGER_REVIEW_WINDOW;
  if (!config) return false;
  const renewable = PAGE === TEST_PAGE && config.startsWith("review:");
  const [until, owner, extra] = (renewable ? config.slice(7) : config).split(":");
  const now = Date.now();
  const pairing = owner?.startsWith("pair-");
  if ((renewable && pairing) || extra !== undefined || !/^\d{13}$/.test(until) || !/^(?:pair-)?[a-f0-9]{64}$/.test(owner)
    || Number(until) <= now || Number(until) > now + (renewable ? 370 * 86400000 : pairing ? 600000 : 1800000)) return false;

  // The caller isolates each event. Unmatched traffic stays in the store pipeline.
  if (!Array.isArray(entry.messaging) || entry.messaging.length !== 1) return false;
  const event = entry.messaging[0];
  const sender = event?.sender?.id;
  const msg = event?.message;
  const ts = event?.timestamp;
  if (typeof sender !== "string" || !/^\d{6,24}$/.test(sender) || sender === PAGE
    || event.recipient?.id !== PAGE || typeof ts !== "number" || !Number.isSafeInteger(ts)
    || Math.abs(now - ts) > 60000 || typeof msg?.text !== "string" || msg.is_echo
    || typeof msg.mid !== "string" || !msg.mid || msg.mid.length > 256
    || msg.attachments || msg.quick_reply || event.postback) return false;

  const mac = (s: string) => createHmac("sha256", secret).update(s).digest("hex");
  const fingerprint = mac("review-owner:" + PAGE + "/" + sender);
  let body: string;
  if (pairing) {
    // A pairing receipt cannot carry a recipient or authorize a send.
    if (!/^蒸管家本人配對 [a-f0-9]{32}$/.test(msg.text)
      || "pair-" + createHash("sha256").update(msg.text).digest("hex") !== owner) return false;
    body = JSON.stringify({ page: PAGE, fingerprint, timestamp: ts, challenge: owner });
  } else if (renewable) {
    if (fingerprint !== owner || !msg.text.startsWith(QUESTION + " ")) return false;
    const code = msg.text.slice(QUESTION.length + 1);
    if (!/^\d{13}\.[a-f0-9]{24}\.[a-f0-9]{32}$/.test(code)) return false;
    const [deadline, sid, proof] = code.split(".");
    if (Number(deadline) <= now || Number(deadline) > now + 1800000 || Number(deadline) > Number(until)
      || mac("review-session:" + PAGE + ":" + deadline + "." + sid).slice(0, 32) !== proof) return false;
    body = JSON.stringify({ page: PAGE, sender, mid: msg.mid, timestamp: ts, text: QUESTION, sid, until: Number(deadline) });
  } else {
    if (msg.text !== QUESTION || fingerprint !== owner) return false;
    body = JSON.stringify({ page: PAGE, sender, mid: msg.mid, timestamp: ts, text: QUESTION });
  }
  try {
    const result = await fetch(ENDPOINT, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(3000),
      headers: { "content-type": "application/json", "x-review-proof": mac("relay-v1:" + body) },
      body,
    });
    if (renewable && result.status !== 204) return false;
    console.info("[Messenger Review]", result.status);
  } catch {
    if (renewable) return false;
    console.warn("[Messenger Review] isolated endpoint unreachable");
  }
  return true;
}

export async function storeEventsAfterReview(
  entry: { id: string; messaging?: MessengerInquiryInput[] },
  secret: string,
): Promise<MessengerInquiryInput[]> {
  const events = Array.isArray(entry.messaging) ? entry.messaging : [];
  if (entry.id !== reviewPage() || !process.env.MESSENGER_REVIEW_WINDOW) return events;
  const remaining: MessengerInquiryInput[] = [];
  for (const event of events) {
    if (!(await relayReview({ id: entry.id, messaging: [event] }, secret))) remaining.push(event);
  }
  return remaining;
}


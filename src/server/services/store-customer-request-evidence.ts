import "server-only";
import { prisma } from "@/lib/db";
import { formatTWDateTime } from "@/lib/date-utils";
import { recentStoreActionsForCustomer, type StoreActionFact, type StoreActionKind } from "./store-ai-store-actions";

/**
 * AI 工作閉環: when the store has already executed what an open customer request asked for, the reminder item
 * suggests closing it. Deterministic and read-only: the request must state an action this system records with its
 * own evidence (延期 with the old and new expiry, 取消), the same verified member must have that executed action in the operation audit after the request was
 * created or last updated by the customer, and staff still close it themselves. A reschedule is not matched: its audit (UPDATE) records no
 * before/after date, and a later booking creation is not proof that the requested one was moved (Codex P2). Same customer or nearby time alone is never evidence; a claim the
 * system cannot see (e.g. 「已轉帳」) has no executed action and never gets a hint, and nothing is closed
 * automatically. "Executed" is not "closed" and neither is "customer notified".
 */
const INTENTS: Array<{ pattern: RegExp; kinds: StoreActionKind[] }> = [
  { pattern: /延期|延長|展延|延後.*(期限|到期|效期)|(期限|到期|效期).*(延|調整|延後)/, kinds: ["PLAN_EXPIRY_CHANGED"] },
  { pattern: /取消(預約|課程|這次|明天|今天)|不能去|無法前往/, kinds: ["BOOKING_CANCELLED_BY_STORE"] },
];

/** The executed actions that would fulfil this request's stated need (empty: nothing the system can verify). */
export function requestActionKinds(summary: string): StoreActionKind[] {
  const text = summary.normalize("NFKC");
  return [...new Set(INTENTS.filter((i) => i.pattern.test(text)).flatMap((i) => i.kinds))];
}

/**
 * When the current need was stated: the request's creation, or its latest content update (the customer changed what
 * they asked, e.g. a further extension). An action before that cannot prove the revised need (Codex P2).
 */
export function requestNeedStatedAt(request: { createdAt: Date; history?: unknown }): Date {
  let at = request.createdAt.getTime();
  for (const entry of Array.isArray(request.history) ? request.history : []) {
    if (!entry || typeof entry !== "object" || ("kind" in entry && entry.kind !== "update")) continue;
    const t = Date.parse(String((entry as { at?: unknown }).at));
    if (Number.isFinite(t) && t > at) at = t;
  }
  return new Date(at);
}

/**
 * An expiry change proves an extension only when it moved the expiry later; a shortening is the opposite. A
 * cancellation proves the request only when the request names a booking date and the cancelled booking is on it: a
 * member's other booking is not the one asked about, and without a date the link cannot be verified (Codex P2).
 */
function fulfils(fact: StoreActionFact, preferredDate: string | null | undefined) {
  if (fact.kind === "PLAN_EXPIRY_CHANGED") return !!fact.expiry && DAY.test(fact.expiry.from) && DAY.test(fact.expiry.to) && fact.expiry.to > fact.expiry.from;
  if (fact.kind === "BOOKING_CANCELLED_BY_STORE") return !!preferredDate && DAY.test(preferredDate) && fact.bookingDate === preferredDate;
  return false;
}
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The first executed action after the current need was stated that matches it, or null. */
export function matchClosureEvidence(request: { summary: string; createdAt: Date; history?: unknown; preferredDate?: string | null }, facts: StoreActionFact[]): StoreActionFact | null {
  const kinds = requestActionKinds(request.summary);
  if (!kinds.length) return null;
  const since = requestNeedStatedAt(request).getTime();
  const matching = facts.filter((f) => kinds.includes(f.kind) && f.at.getTime() > since && fulfils(f, request.preferredDate));
  return matching.sort((a, b) => a.at.getTime() - b.at.getTime())[0] ?? null;
}

export function closureEvidenceText(fact: StoreActionFact) {
  return `系統紀錄 ${formatTWDateTime(fact.at)} 已執行：${fact.text}。如確認已滿足需求，可標為已處理。`;
}

/**
 * Hints for open requests of verified members, keyed by request id. Fail-closed: any read error means no hint.
 * Each member's actions are read once however many requests they have.
 */
export async function customerRequestClosureEvidence(
  storeId: string,
  requests: Array<{ id: string; customerId: string | null; summary: string; createdAt: Date; status: string; history?: unknown; preferredDate?: string | null }>,
  database: typeof prisma = prisma, now = new Date(),
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  const candidates = requests.filter((r) => r.status !== "DONE" && r.customerId && requestActionKinds(r.summary).length);
  const customers = [...new Set(candidates.map((r) => r.customerId!))];
  const facts = new Map(await Promise.all(customers.map(async (customerId) =>
    [customerId, await recentStoreActionsForCustomer({ storeId, customerId, now, database }).catch(() => [] as StoreActionFact[])] as const)));
  for (const r of candidates) {
    const fact = matchClosureEvidence(r, facts.get(r.customerId!) ?? []);
    if (fact) result.set(r.id, closureEvidenceText(fact));
  }
  return result;
}

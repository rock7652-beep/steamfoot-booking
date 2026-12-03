import "server-only";
import { prisma } from "@/lib/db";
import { formatTWDateTime } from "@/lib/date-utils";
import { recentStoreActionsForCustomer, type StoreActionFact, type StoreActionKind } from "./store-ai-store-actions";

/**
 * AI 工作閉環: when the store has already executed what an open customer request asked for, the reminder item
 * suggests closing it. Deterministic and read-only: the request must state an action this system records (延期,
 * 改期, 取消), the same verified member must have that executed action in the operation audit after the request was
 * created, and staff still close it themselves. Same customer or nearby time alone is never evidence; a claim the
 * system cannot see (e.g. 「已轉帳」) has no executed action and never gets a hint, and nothing is closed
 * automatically. "Executed" is not "closed" and neither is "customer notified".
 */
const INTENTS: Array<{ pattern: RegExp; kinds: StoreActionKind[] }> = [
  { pattern: /延期|延長|展延|延後.*(期限|到期|效期)|(期限|到期|效期).*(延|調整|延後)/, kinds: ["PLAN_EXPIRY_CHANGED"] },
  { pattern: /改期|改約|改時間|換時間|更改預約|調整預約|預約.*(改到|改成|換到)/, kinds: ["BOOKING_CREATED_BY_STORE"] },
  { pattern: /取消(預約|課程|這次|明天|今天)|不能去|無法前往/, kinds: ["BOOKING_CANCELLED_BY_STORE"] },
];

/** The executed actions that would fulfil this request's stated need (empty: nothing the system can verify). */
export function requestActionKinds(summary: string): StoreActionKind[] {
  const text = summary.normalize("NFKC");
  return [...new Set(INTENTS.filter((i) => i.pattern.test(text)).flatMap((i) => i.kinds))];
}

/** The first executed action after the request that matches its need, or null. */
export function matchClosureEvidence(request: { summary: string; createdAt: Date }, facts: StoreActionFact[]): StoreActionFact | null {
  const kinds = requestActionKinds(request.summary);
  if (!kinds.length) return null;
  const matching = facts.filter((f) => kinds.includes(f.kind) && f.at.getTime() > request.createdAt.getTime());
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
  requests: Array<{ id: string; customerId: string | null; summary: string; createdAt: Date; status: string }>,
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

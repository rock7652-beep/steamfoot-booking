import { AI_BUTLER_KNOWLEDGE_FIELDS } from "./ai-butler-settings";

/**
 * M5 K5 知識矛盾: a supplementary note that states a price for a plan or service the back office prices differently.
 * Only a clear contradiction is reported: one sentence naming exactly one priced item and exactly one amount, with no
 * wording of an offer or condition (promotions, trials, member or period prices are the store's own valid terms) and
 * no fee tied to the item (a refund fee or deposit is not its price), and it must assert the amount (not deny or
 * correct it).
 * Nothing is blocked or changed: the store sees a short hint after saving.
 */
export type PricedItem = { name: string; prices: number[] };
export type KnowledgeConflict = { field: string; item: string; written: number; prices: number[] };

/** Wording of an offer, condition or a different kind of price: such a sentence is not a contradiction. */
const CONDITION = /優惠|週年|慶|節|開幕|限定|專案|檔期|新年|特價|特惠|限時|限量|活動|折|送|贈|加購|首次|首購|體驗|試上|會員價|早鳥|期間|截至|以前|之前|起|團購|團報|組合|套組|加價|另加|另計|含|不含|原價|定價|每人|平均|約/;
/** A fee or charge tied to the item (refund fee, deposit, penalty, transfer…), not its selling price (Codex #1706). */
const FEE = /手續|違約|押金|訂金|定金|保證金|罰|退|補|差額|延期|展延|轉讓|逾期|遲到|取消|改期|工本|費(?!用)/;
/** A denied, former or changed amount is not the price being asserted (Codex #1706). */
const NEGATED = /不是|並非|非|不再|不會|沒有|無|舊|調整|改|誤/;
const AMOUNT = /(?:NT\$|NTD|\$|＄)\s*([\d,，]+)|([\d,，]+)\s*(?:元|塊)/gi;
const MAX_HINTS = 3;

export function knowledgeConflicts(knowledge: Partial<Record<string, string>>, items: PricedItem[]): KnowledgeConflict[] {
  // Longest names first, so 「10堂方案」 is not also read as 「10堂」.
  const named = items.filter((i) => i.name.trim().length >= 2 && i.prices.length).sort((a, b) => b.name.length - a.name.length);
  const out: KnowledgeConflict[] = [];
  for (const field of AI_BUTLER_KNOWLEDGE_FIELDS) {
    const text = knowledge[field.key];
    if (!text) continue;
    for (const sentence of text.split(/[。！？!?\n；;]+/)) {
      if (!sentence.trim() || CONDITION.test(sentence) || FEE.test(sentence) || NEGATED.test(sentence)) continue;
      const amounts = [...sentence.matchAll(AMOUNT)].map((m) => Number((m[1] ?? m[2]).replace(/[,，]/g, ""))).filter((n) => Number.isFinite(n) && n > 0);
      if (amounts.length !== 1) continue;
      let rest = sentence;
      const hits: PricedItem[] = [];
      for (const item of named) if (rest.includes(item.name)) { hits.push(item); rest = rest.split(item.name).join(" "); }
      // Two items with the same name (a plan and a service) are ambiguous as well.
      if (hits.length !== 1 || named.filter((i) => i.name === hits[0].name).length !== 1) continue;
      const [item] = hits, written = amounts[0];
      if (item.prices.includes(written)) continue;
      if (!out.some((c) => c.field === field.label && c.item === item.name)) out.push({ field: field.label, item: item.name, written, prices: item.prices });
      if (out.length >= MAX_HINTS) return out;
    }
  }
  return out;
}

const money = (n: number) => `NT$${n.toLocaleString("en-US")}`;
/** One short line per contradiction, for the settings row (no dialog, nothing blocked). */
export function knowledgeConflictHint(c: KnowledgeConflict) {
  return `「${c.field}」寫 ${c.item} ${money(c.written)}，後台為 ${c.prices.map(money).join("／")}；若是優惠請註明期間或條件，否則請更正其中一處。`;
}

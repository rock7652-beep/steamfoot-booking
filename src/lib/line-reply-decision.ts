/**
 * LINE reply decision shared by the brand OA and every store OA (AI Core Framework, 「LINE 規則回覆與 AI」):
 * system commands first, then the channel's own rule replies, and the AI only for a message no rule took. A rule
 * reply is the only reply to its message. Each channel keeps its own rules, data and permissions:
 * - store OA: the store's published LINE 自動回覆 flows (Digital Butler runtime, matched by their saved keywords);
 * - brand OA: the brand's own plan commands below (existing texts, kept in this one place).
 */

/** Brand OA command that sends the plan recommendation card. */
export const BRAND_PLAN_COMMAND = "找到適合方案";

/** Brand OA texts answered by the brand's own guidance, never by the brand AI. */
const BRAND_RULE_TEXTS: ReadonlySet<string> = new Set([BRAND_PLAN_COMMAND, "我想了解適合我的方案"]);

export function isBrandRuleText(text: string): boolean {
  return BRAND_RULE_TEXTS.has(text);
}

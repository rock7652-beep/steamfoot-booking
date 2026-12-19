import "server-only";
import { availableGuides, hqOperationGuideIds, operationGuides, matchesCourseScope } from "@/lib/operation-guide";
import type { GuideAccess, OperationGuide } from "@/lib/operation-guide-types";

const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const noise = new Set(["下一", "一步", "步呢", "如何", "怎麼", "為什", "什麼", "麼辦", "哪裡", "麼改", "可以", "請問", "哪邊", "想問", "怎樣", "一個", "店長", "顧客", "學員", "客想", "麼看", "在哪", "我要", "為何", "要試", "麼退", "試用", "價格", "方案", "請給"]);
function grams(s: string) {
  const terms = new Set<string>();
  for (const word of normalize(s).split(" ")) {
    if (/^[a-z0-9]+$/u.test(word)) { if (word.length >= 2) terms.add(word); continue; }
    for (let i = 1; i < word.length; i++) terms.add(word.slice(i - 1, i + 1));
  }
  for (const term of noise) terms.delete(term);
  return terms;
}

function index(g: OperationGuide) {
  return {
    guide: g, title: grams(g.title), path: grams(g.path), keywords: grams(g.keywords),
    body: grams([g.summary, g.answer, ...g.steps].join(" "))
  };
}
const catalog = new Map(operationGuides.map(g => [g.id, index(g)]));
const frequencies = new Map<string, number>();
for (const row of catalog.values()) {
  for (const term of new Set([...row.title, ...row.path, ...row.keywords, ...row.body]))
    frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
}

// Character pairs recover short Chinese fragments without inferring identity or intent.
function rank(query: string, rows: ReturnType<typeof index>[], previous: readonly string[]) {
  // Expand vocabulary only. No extra sources or changes to access checks.
  const synonyms: string[] = [];
  if (/自己打訊息|自訂訊息|自己寫訊息/u.test(query)) synonyms.push("自行編寫訊息");
  if (/挑顧客|挑客人/u.test(query)) synonyms.push("篩選顧客");
  if (/剩幾堂|幾堂沒用|剩多少堂/u.test(query)) synonyms.push("剩餘堂數");
  if (/這個月|這月/u.test(query)) synonyms.push("本月");
  if (/之前的|過去的|以前的/u.test(query)) synonyms.push("歷史");
  const wording = query.replace(/客人/gu, "顧客").replace(/(之前|以前|過去)的/gu, "的").replace(/這個月(?=營收|收入|支出)/gu, "本月的");
  const terms = grams([wording, ...synonyms].join(" "));
  const normalized = normalize(query);
  const phrases = new Set(Array.from(normalized.matchAll(/(?=(\p{Script=Han}{4}))/gu), m => m[1]));
  const hits: { guide: OperationGuide; score: number }[] = [];
  for (const row of rows) {
    let score = 0;
    let strong = 0;
    let titleHits = 0;
    for (const term of terms) {
      const weight = Math.log((catalog.size + 1) / (frequencies.get(term) ?? 1));
      const match = row.title.has(term) ? 4 : row.keywords.has(term) ? 3 : row.path.has(term) ? 2 : row.body.has(term) ? 1 : 0;
      if (match === 4) titleHits++;
      if (match > 1 && weight > 1) strong++;
      score += weight * match;
    }
    // Prefer concentrated title matches over incidental words across a long article.
    score += 3 * titleHits * titleHits / Math.max(1, row.title.size);
    for (const phrase of phrases) if (row.guide.title.includes(phrase)) score += 6;
    if (normalized.includes(normalize(row.guide.title))) { score += 100; strong += 2; }
    const id = "operation-" + row.guide.id;
    if (terms.size === 1 && strong && [...terms].some(t => row.title.has(t))) score += 12;
    if (previous.includes(id) && (terms.size <= 5 || strong)) score += 16;
    if ((previous.includes(id) && terms.size <= 5) || (strong && score >= 12))
      hits.push({ guide: row.guide, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 4);
}

// Pass only server-resolved scope. Never substitute a claimed role, LINE profile or store name.
export function searchAuthorizedGuides(query: string, access: GuideAccess, previous: readonly string[] = []) {
  if (access.module === "course" && (access.fitness === undefined || access.music === undefined ||
    access.sharedCardState === undefined || (!access.music && !access.fitness))) return [];
  const visible = availableGuides(access).filter(g => g.verification === "source-reviewed" &&
    (access.hqScope || !hqOperationGuideIds.some(id => id === g.id)));
  // Index the projected copy, including music terminology and locked shared-card redactions.
  return rank(query, visible.map(g => catalog.get(g.id)?.guide === g ? catalog.get(g.id)! : index(g)), previous)
    .map(({ guide: g }) => ({
      id: "operation-" + g.id, title: g.title, url: "",
      text: [g.path, g.answer, ...g.steps, g.important].filter(Boolean).join("\n")
    }));
}

// Public teaching is independent of tenant access. Unclassified areas default to login.
// Eligibility is editorial policy only; all text comes from the live backend catalog.
const audience = { slots: "蒸足", fitness: "運動", music: "音樂", beauty: "美業" };
type Industry = keyof typeof audience;
function applicable(g: OperationGuide, industry: Industry) {
  if (industry === "slots") return g.modules.includes("steamfoot");
  if (industry === "beauty") return g.modules.includes("beauty");
  return g.modules.includes("course") && matchesCourseScope(g.id, { module: "course", music: industry === "music", fitness: industry === "fitness" });
}
const reviewed = [...catalog.values()].filter(({ guide: g }) => g.verification === "source-reviewed");
const login = {
  id: "operation-login", title: "受限操作", url: "",
  text: "請登入所屬門市後台，在「操作指南」搜尋該項目。若未顯示，請由店主確認權限。不要在聊天提供密碼、驗證碼或個資。"
};

export function publicOperationGuides(query: string, industries: readonly string[], previous: readonly string[] = []) {
  const selected = (Object.keys(audience) as Industry[]).filter(key => industries.includes(key));
  const pool = selected.length === 1 ? reviewed.filter(({ guide }) => applicable(guide, selected[0])) : reviewed;
  const safePrevious = previous.filter(id => pool.some(({ guide: g }) => g.publicHelp && !hqOperationGuideIds.some(hq => hq === g.id) && id === "operation-" + g.id));
  // Expand short, informal questions only for public retrieval. Keep the original
  // question and apply the same industry and visibility checks to every result.
  let expanded = query;
  if (/退錢|退費/u.test(query)) expanded += " 退款";
  if (!/退錢|退款|退費|綁定|權限|匯出/u.test(query) && /量測|體重|體脂/u.test(query) && /新增|輸入|打在哪|登錄|填寫|打錯/u.test(query))
    expanded += query.includes("打錯") ? " 編輯量測 健康追蹤" : " 新增量測 健康追蹤";
  const hits = rank(expanded, pool, safePrevious);
  if (!hits.length && previous.includes(login.id) && grams(query).size === 0) return [login];
  const results: typeof login[] = [];
  for (const { guide: g, score } of hits) {
    const prior = safePrevious.includes("operation-" + g.id);
    if (!prior && (score < 12 || score < hits[0].score * 0.60)) continue;
    if (g.publicHelp !== true || hqOperationGuideIds.some(id => id === g.id)) {
      if (!results.length && score >= 12) return [login];
      continue;
    }
    const modules = (Object.keys(audience) as Industry[]).filter(key => applicable(g, key)).map(key => audience[key]);
    const fields = [g.path, g.answer, g.important].filter(Boolean);
    // Keep cautions intact. Omit whole steps when space runs out.
    const steps: string[] = [];
    for (const step of g.steps.slice(0, g.publicStepLimit)) {
      if (Buffer.byteLength([...fields, ...steps, step].join("\n")) > 1150) break;
      steps.push(step);
    }
    const text = [g.path, g.answer, ...steps, g.important].filter(Boolean).join("\n");
    // Never send links, repository paths, identifiers or contact data from an article.
    if (/business\.|inventory\.|https?:|www\.|(?:src|docs|dashboard|api)\/|@|09\d{8}|\bU[a-f\d]{32}\b|\bsk-|DATABASE_URL|OPENAI_API_KEY/iu.test(g.title + text)) continue;
    results.push({ id: "operation-" + g.id, title: "【" + modules.join("／") + "】" + g.title, url: "", text });
    if (results.length === 2) break;
  }
  return results;
}

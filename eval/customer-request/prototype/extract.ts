// AI-native prototype, AI side: the model turns a request (or a reply's completion claim) into structured operations.
// Run: NODE_USE_ENV_PROXY=1 npx tsx eval/customer-request/prototype/extract.ts [model] [reasoning]
// Results are cached in eval/customer-request/results/extract-<model>-<reasoning>.json so comparisons are reproducible.
// Isolated research script: never imported by production code; sends only the synthetic eval texts.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalCase, Operation } from "../types";
import { catalogOf } from "./catalog";
import { doneClaimsParameter, requestOperationsParameter, requestTotalParameter } from "../../../src/server/services/store-customer-request-operations";

const model = process.argv[2] ?? "gpt-6-luna";
const reasoning = process.argv[3] ?? "none";
/** v2 adds itemText: a named item that is not (clearly) in the catalog stays unverifiable instead of unrestricted. */
const v2 = process.env.SCHEMA === "v2";
/** prod: the production schema itself (relay tool `operations`, reply `doneClaims`); items are free text checked by the system. */
const prod = process.env.SCHEMA === "prod";
const root = join(__dirname, "..");
const out = join(root, "results", `extract-${model}-${reasoning}${v2 ? "-v2" : prod ? `-prod${process.env.RUN ?? ""}` : ""}.json`);
const cases: EvalCase[] = readdirSync(join(root, "cases")).filter((f) => f.endsWith(".json"))
  .flatMap((f) => JSON.parse(readFileSync(join(root, "cases", f), "utf8")) as EvalCase[])
  .filter((c) => c.kind !== "adapter");

// The schema the relay tool would carry (one extra field on the existing tool call).
export function operationsSchema(catalog: string[], kind: "request" | "claim" = "request") {
  // The relay tool's own parameters: operations and the stated totals they must add up to.
  if (prod) return kind === "request"
    ? { type: "object", additionalProperties: false, required: ["operations", "totalCount"],
      properties: { operations: requestOperationsParameter(), ...requestTotalParameter() } }
    : { type: "object", additionalProperties: false, required: ["operations"], properties: { operations: doneClaimsParameter() } };
  const nullable = (type: string, description: string) => ({ type: [type, "null"], description });
  return {
    type: "object", additionalProperties: false, required: ["operations"],
    properties: {
      operations: {
        type: "array",
        description: "顧客要門市做的每一項操作，一項一筆（兩種服務、兩筆退款、兩個日期各一筆）。沒有可核對的操作時給空陣列。",
        items: {
          type: "object", additionalProperties: false,
          required: ["intent", "date", "time", "fromDate", "fromTime", "people", "item", ...(v2 ? ["itemText"] : []), "quantity", "amount"],
          properties: {
            intent: { type: "string", enum: ["BOOK", "CANCEL", "RESCHEDULE", "PURCHASE", "REFUND", "OTHER"],
              description: "預約／取消／改期／購買或付款確認／退款／其他（活動報名、優惠詢問、客訴等）" },
            date: nullable("string", "目標日期 YYYY-MM-DD（改期填新日期）；沒說或不確定給 null"),
            time: nullable("string", "目標時間 HH:mm（24 小時制；改期填新時間）；沒說或不確定給 null"),
            fromDate: nullable("string", "只用於改期：原本的日期 YYYY-MM-DD"),
            fromTime: nullable("string", "只用於改期：原本的時間 HH:mm"),
            people: nullable("integer", "這一項的人數；沒說給 null"),
            item: { anyOf: [{ type: "string", enum: catalog.length ? catalog : ["__none__"] }, { type: "null" }],
              description: "門市項目清單中的完整名稱（服務、課程、方案）；沒指名或不在清單給 null" },
            ...(v2 ? { itemText: nullable("string", "顧客提到品項時的原文（服務、課程、方案名稱）；沒提到給 null") } : {}),
            quantity: nullable("integer", "件數或筆數（例如兩筆退款、兩張卡）；沒說給 null"),
            amount: nullable("integer", "每件金額（新台幣）；沒說給 null"),
          },
        },
      },
    },
  };
}

const WEEK = "日一二三四五六";
function instructions(kind: "request" | "claim") {
  return kind === "request"
    ? "你把門市收到的顧客需求轉成結構化操作，給系統核對後台紀錄。只填顧客明確表達的內容；模糊、互相矛盾或需要猜的欄位給 null，不要補。只是提到過去的事、別人的預約或已取消的想法，不算要做的操作。"
    : "你檢查一段 AI 回覆：列出這段回覆宣稱「已經完成」的每一項操作（已預約、已取消、已改期、已購買或已確認付款、已退款）。只是提議、說明規則、尚未完成或請門市確認的不算。只填回覆中明確寫出的內容，其餘給 null。";
}

async function extract(c: EvalCase, kind: "request" | "claim") {
  const r = c.request!;
  const day = new Date(Date.parse(r.createdAt) + 8 * 3_600_000);
  const today = `${day.toISOString().slice(0, 10)}（週${WEEK[day.getUTCDay()]}）`;
  const catalog = catalogOf(c);
  const text = kind === "request"
    ? `今天：${today}\n門市項目：${catalog.join("、") || "（無）"}\n需求類別：${r.category ?? "（無）"}\n需求摘要：${r.summary}\n` +
      `既有欄位 preferredDate：${r.preferredDate ?? "null"}；people：${r.people ?? "null"}`
    : `今天：${today}\n門市項目：${catalog.join("、") || "（無）"}\nAI 回覆：${c.reply!.text}`;
  const started = Date.now();
  const res = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY ?? "sk-proxy-injected"}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model, store: false, max_output_tokens: 2000, reasoning: { effort: reasoning },
      instructions: instructions(kind),
      input: [{ role: "user", content: text }],
      text: { format: { type: "json_schema", name: "operations", strict: true, schema: operationsSchema(catalog, kind) } },
    }),
  });
  const ms = Date.now() - started;
  if (!res.ok) return { ops: null, error: `HTTP_${res.status} ${(await res.text()).slice(0, 200)}`, ms, input: 0, output: 0 };
  const body = await res.json() as { output?: { type: string; content?: { type: string; text?: string }[] }[];
    usage?: { input_tokens?: number; output_tokens?: number } };
  const raw = body.output?.flatMap((o) => o.content ?? []).find((x) => x.type === "output_text")?.text ?? "";
  let ops: Operation[] | null = null, totals: { totalCount?: number | null; totalAmount?: number | null } | undefined;
  try {
    const parsed = JSON.parse(raw) as { operations: Operation[]; totalCount?: number | null; totalAmount?: number | null };
    ops = parsed.operations;
    if ("totalCount" in parsed) totals = { totalCount: parsed.totalCount, totalAmount: parsed.totalAmount };
  } catch { /* invalid output stays null */ }
  return { ops, ...(totals ? { totals } : {}), error: ops ? null : "INVALID_OUTPUT", ms, input: body.usage?.input_tokens ?? 0, output: body.usage?.output_tokens ?? 0 };
}

async function main() {
  mkdirSync(join(root, "results"), { recursive: true });
  const cache: Record<string, unknown> = existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : {};
  const todo = cases.flatMap((c) => [
    ...(cache[`${c.id}:request`] ? [] : [{ c, kind: "request" as const }]),
    ...(c.kind === "reply" && !cache[`${c.id}:claim`] ? [{ c, kind: "claim" as const }] : []),
  ]);
  console.log(`${model}/${reasoning}: ${todo.length} calls (${cases.length} cases)`);
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(async ({ c, kind }) => {
      const result = await extract(c, kind).catch((e) => ({ ops: null, error: String(e), ms: 0, input: 0, output: 0 }));
      if (!result.error) cache[`${c.id}:${kind}`] = result;
      else console.log(c.id, kind, result.error);
    }));
    writeFileSync(out, JSON.stringify(cache, null, 1));
  }
  console.log(`saved ${Object.keys(cache).length} → ${out}`);
}
main();

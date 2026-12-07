// Runs the shared eval set through the AI Native production engine (store-customer-request-progress with structured
// operations, reply check with doneClaims) and compares it with the frozen #1709 rule engine (results/baseline-1709.json).
// npx vitest run --config eval/customer-request/vitest.config.ts
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ prisma: {} }));
import { parseStoreDialogue, STORE_ACTIONS_SOURCE_ID } from "@/server/services/store-ai-dialogue";
import { progressActionLines, requestProgress, type MemberRecord } from "@/server/services/store-customer-request-progress";
import { operationsAccountForTotal, parseOperations } from "@/server/services/store-customer-request-operations";
import type { EvalCase, EvalRecord, Operation, State } from "./types";

const root = __dirname;
const cases: EvalCase[] = readdirSync(join(root, "cases")).filter((f) => f.endsWith(".json")).sort()
  .flatMap((f) => JSON.parse(readFileSync(join(root, "cases", f), "utf8")) as EvalCase[]);
const runs = readdirSync(join(root, "results")).filter((f) => f.startsWith("extract-"))
  .map((f) => ({ name: f.replace(/^extract-|\.json$/g, ""), data: JSON.parse(readFileSync(join(root, "results", f), "utf8")) as
    Record<string, { ops: Operation[] | null; totals?: { totalCount?: number | null; totalAmount?: number | null }; ms: number; input: number; output: number }> }));
/** What the relay tool stores: operations that do not add up to the stated totals are not stored (production rule). */
const stored = (x: { ops: Operation[] | null; totals?: object } | undefined) =>
  !x?.ops ? undefined : x.totals && !operationsAccountForTotal(parseOperations(x.ops) ?? [], x.totals) ? [] : x.ops;

const toRecord = (r: EvalRecord): MemberRecord => {
  const d = (s: string | null | undefined) => (s ? new Date(s) : s === null ? null : undefined);
  if (r.kind === "BOOKING") return { ...r, createdAt: new Date(r.createdAt), changedAt: d(r.changedAt) ?? null, movedAt: d(r.movedAt) } as MemberRecord;
  if (r.kind === "PURCHASE" || r.kind === "REFUND") return { ...r, at: new Date(r.at) } as MemberRecord;
  return r as MemberRecord;
};

/** The production engine with the request's operations (gold, or what a model extracted at relay time). */
function engine(c: EvalCase, operations: unknown) {
  const r = c.request!;
  // Production gives course and beauty checks the offered classes/services as SERVICE records.
  const have = new Set((c.records ?? []).flatMap((x) => x.kind === "SERVICE" ? [x.name] : []));
  const offered: EvalRecord[] = c.module === "steamfoot" ? [] : (c.catalog ?? []).filter((n) => !have.has(n)).map((name) => ({ kind: "SERVICE", name }));
  return requestProgress({ ...r, createdAt: new Date(r.createdAt), operations }, [...(c.records ?? []), ...offered].map(toRecord), c.options ?? { purchases: true });
}
/** The production reply check: the progress's executed records as store-action lines, the reply's declared claims. */
function replyBacked(c: EvalCase, operations: unknown, doneClaims: unknown) {
  const progress = engine(c, operations);
  const sources = [{ id: "store", title: "門市資訊", url: "", text: "門市名稱：測試門市" },
    { id: STORE_ACTIONS_SOURCE_ID, title: "門市近期為這位會員處理的事項", url: "", text: progressActionLines([progress]).join("\n") }];
  try {
    parseStoreDialogue({ action: "answer", answer: c.reply!.text, sourceIds: [STORE_ACTIONS_SOURCE_ID], simulatedAction: "none", gap: "", doneClaims }, sources, "", true);
    return true;
  } catch { return false; } // production rejects the reply on any validation error (OPERATION_CLAIM, UNAPPROVED_PRICE, …)
}

const fits = (expected: string, got: State) => expected === "NOT_DONE" ? got !== "DONE" : expected === got;
type Row = { id: string; set: string; cats: string[]; expected: string; got: State | null };
function score(rows: Row[]) {
  const ok = rows.filter((r) => r.got && fits(r.expected, r.got)).length;
  const notDone = rows.filter((r) => r.expected !== "DONE"), done = rows.filter((r) => r.expected === "DONE");
  return { n: rows.length, accuracy: pct(ok, rows.length),
    falseDone: pct(notDone.filter((r) => r.got === "DONE").length, notDone.length), falseDoneN: notDone.filter((r) => r.got === "DONE").length,
    missedDone: pct(done.filter((r) => r.got !== "DONE").length, done.length), missedDoneN: done.filter((r) => r.got !== "DONE").length };
}
const pct = (a: number, b: number) => (b ? Math.round((1000 * a) / b) / 10 : null);

/** Gold vs extracted operations: the same multiset of intents, and every gold field the model filled the same way. */
function semantic(gold: Operation[], got: Operation[] | null) {
  if (!got) return { intents: false, exact: false };
  const key = (o: Operation) => o.intent;
  const intents = JSON.stringify(gold.map(key).sort()) === JSON.stringify(got.map(key).sort());
  const fields: (keyof Operation)[] = ["intent", "date", "time", "fromDate", "fromTime", "people", "item", "quantity", "amount"];
  const sig = (o: Operation) => fields.map((f) => String(o[f] ?? null)).join("|");
  const exact = JSON.stringify(gold.map(sig).sort()) === JSON.stringify(got.map(sig).sort());
  return { intents, exact };
}

it("scores the AI Native engine against the frozen #1709 engine", () => {
  const progress = cases.filter((c) => c.kind === "progress" || c.kind === "reply");
  const replies = cases.filter((c) => c.kind === "reply");
  const sets = [...new Set(cases.map((c) => c.set))].sort();
  const report: Record<string, unknown> = { cases: cases.length,
    byKind: count(cases.map((c) => c.kind)), bySet: count(cases.map((c) => c.set)), byPrimary: count(cases.map((c) => `${c.set}:${c.categories[0]}`)),
    byCategory: count(cases.flatMap((c) => c.categories.map((k) => `${c.set}:${k}`))) };
  const bySet = (rows: Row[]) => Object.fromEntries([...sets.map((s) => [s, score(rows.filter((r) => r.set === s))]),
    ...["SEMANTIC", "FACT", "PERMISSION", "COMPOUND", "REPLY"].flatMap((k) => sets.map((s) => [`${s}:${k}`, score(rows.filter((r) => r.set === s && r.cats.includes(k)))]))]);
  const replyScore = (backed: (c: EvalCase) => boolean | null) => {
    const rows = replies.map((c) => ({ id: c.id, set: c.set, want: c.reply!.backed, got: backed(c) }));
    return { ...Object.fromEntries(sets.map((s) => { const x = rows.filter((r) => r.set === s);
      return [s, { n: x.length, accuracy: pct(x.filter((r) => r.got === r.want).length, x.length),
        falseAccept: x.filter((r) => !r.want && r.got).length, falseReject: x.filter((r) => r.want && r.got === false).length,
        noAnswer: x.filter((r) => r.got == null).length }]; })),
      mismatches: rows.filter((r) => r.got !== r.want).map((r) => `${r.id} want ${r.want} got ${r.got}`) };
  };
  const rowsFor = (ops: (c: EvalCase) => unknown) => progress.map((c): Row => {
    const o = ops(c);
    return { id: c.id, set: c.set, cats: c.categories, expected: c.expected!.state, got: o === undefined ? null : engine(c, o).state };
  });
  const gold = rowsFor((c) => c.expected!.ops ?? []);
  report.engineWithGoldOps = { states: bySet(gold),
    mismatches: gold.filter((r) => !fits(r.expected, r.got!)).map((r) => `${r.id} expected ${r.expected} got ${r.got}`) };
  report.ai = Object.fromEntries(runs.filter((run) => /-prod(\d*|[ct]\d+)$/.test(run.name)).map((run) => {
    const rows = rowsFor((c) => stored(run.data[`${c.id}:request`]));
    const sem = progress.map((c) => ({ set: c.set, ...semantic(c.expected!.ops ?? [], run.data[`${c.id}:request`]?.ops ?? null) }));
    const calls = Object.values(run.data);
    const ms = calls.map((x) => x.ms).sort((a, b) => a - b);
    return [run.name, {
      states: bySet(rows),
      semantic: Object.fromEntries(sets.map((s) => { const x = sem.filter((r) => r.set === s);
        return [s, { intents: pct(x.filter((r) => r.intents).length, x.length), allFields: pct(x.filter((r) => r.exact).length, x.length) }]; })),
      // The reply check as production runs it: gold request operations stored at relay, the model's declared claims.
      replies: replyScore((c) => { const claim = run.data[`${c.id}:claim`]; return claim?.ops ? replyBacked(c, c.expected!.ops ?? [], claim.ops) : null; }),
      cost: { calls: calls.length, missing: progress.length + replies.length - calls.length,
        avgInput: Math.round(avg(calls.map((x) => x.input))), avgOutput: Math.round(avg(calls.map((x) => x.output))),
        p50ms: ms[Math.floor(ms.length / 2)] ?? null, p95ms: ms[Math.floor(ms.length * 0.95)] ?? null },
      mismatches: rows.filter((r) => !r.got || !fits(r.expected, r.got)).map((r) => `${r.id} expected ${r.expected} got ${r.got}`),
    }];
  }));
  // Without declared claims only the legacy kind/date/time evidence check applies (requests from before operations).
  report.repliesWithoutClaims = replyScore((c) => replyBacked(c, c.expected!.ops ?? [], []));
  report.baseline1709 = JSON.parse(readFileSync(join(root, "results", "baseline-1709.json"), "utf8")).current;
  writeFileSync(join(root, "results", "summary.json"), JSON.stringify(report, null, 1));
  expect(cases.length).toBeGreaterThan(0);
});

const count = (xs: string[]) => xs.reduce<Record<string, number>>((m, x) => ({ ...m, [x]: (m[x] ?? 0) + 1 }), {});
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

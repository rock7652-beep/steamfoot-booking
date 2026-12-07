// Structural check of case files: npx tsx eval/customer-request/validate.ts [files...] (default: every cases/*.json)
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { EvalCase } from "./types";

const dir = join(__dirname, "cases");
const files = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => join(dir, f));
const CATS = ["SEMANTIC", "FACT", "PERMISSION", "COMPOUND", "REPLY"];
const STATES = ["DONE", "PARTIAL", "NONE", "UNKNOWN", "NOT_DONE"];
const INTENTS = ["BOOK", "CANCEL", "RESCHEDULE", "PURCHASE", "REFUND", "EXTEND", "OTHER"];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^\d{2}:\d{2}$/;
const errors: string[] = [];
const ids = new Set<string>();
let total = 0;
for (const file of files) {
  const cases = JSON.parse(readFileSync(file, "utf8")) as EvalCase[];
  for (const c of cases) {
    total++;
    const bad = (m: string) => errors.push(`${file}: ${c.id}: ${m}`);
    if (!c.id || ids.has(c.id)) bad("missing or duplicate id");
    ids.add(c.id);
    if (!["codex", "holdout", "totals"].includes(c.set)) bad("set");
    if (!["steamfoot", "beauty", "music", "fitness"].includes(c.module)) bad("module");
    if (!c.categories?.length || c.categories.some((k) => !CATS.includes(k))) bad("categories");
    if (!c.note) bad("note");
    if (c.kind === "adapter") { if (!c.refTest) bad("adapter needs refTest"); continue; }
    if (!["progress", "reply"].includes(c.kind)) { bad("kind"); continue; }
    const r = c.request;
    if (!r?.summary || !ISO.test(r.createdAt ?? "")) bad("request.summary/createdAt");
    if (r?.preferredDate != null && !DAY.test(r.preferredDate)) bad("preferredDate");
    if (!Array.isArray(c.records)) bad("records");
    for (const rec of c.records ?? []) {
      if (rec.kind === "BOOKING") {
        if (!DAY.test(rec.date) || !HM.test(rec.time) || !ISO.test(rec.createdAt) || (rec.changedAt != null && !ISO.test(rec.changedAt))
          || (rec.movedAt != null && !ISO.test(rec.movedAt)) || typeof rec.people !== "number") bad(`booking record ${JSON.stringify(rec)}`);
      } else if (rec.kind === "PURCHASE") { if (!rec.name || typeof rec.amount !== "number" || !ISO.test(rec.at)) bad("purchase record"); }
      else if (rec.kind === "REFUND") { if (typeof rec.amount !== "number" || !ISO.test(rec.at)) bad("refund record"); }
      else if (rec.kind === "SERVICE") { if (!rec.name) bad("service record"); }
      else bad("record kind");
    }
    if (!c.options || typeof c.options.purchases !== "boolean") bad("options.purchases");
    if (!c.expected || !STATES.includes(c.expected.state)) bad("expected.state");
    for (const op of c.expected?.ops ?? []) {
      if (!INTENTS.includes(op.intent)) bad("op.intent");
      for (const k of ["date", "time", "fromDate", "fromTime", "people", "item", "quantity", "amount"] as const)
        if (!(k in op)) bad(`op missing ${k} (use null)`);
      if (op.date != null && !DAY.test(op.date)) bad("op.date");
      if (op.fromDate != null && !DAY.test(op.fromDate)) bad("op.fromDate");
      if (op.time != null && !HM.test(op.time)) bad("op.time");
      if (op.fromTime != null && !HM.test(op.fromTime)) bad("op.fromTime");
    }
    if (c.kind === "progress" && !c.expected?.ops) bad("progress case needs expected.ops (gold operations)");
    if (c.kind === "reply" && (typeof c.reply?.text !== "string" || typeof c.reply?.backed !== "boolean")) bad("reply");
  }
}
console.log(`${total} cases, ${errors.length} errors`);
for (const e of errors) console.log(e);
process.exit(errors.length ? 1 : 0);

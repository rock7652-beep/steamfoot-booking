// Prepare the fixed, detached baseline with only the same review fixtures.
// No secrets, model calls, production services, deployment, or remote writes.
// Both checkouts import their own runtime sources. Never overlay src/server or src/lib.
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = process.cwd();
const target = process.env.CORE_COMPARISON_BASELINE_DIR;
if (!target || !process.env.RUNNER_TEMP || !resolve(target).startsWith(resolve(process.env.RUNNER_TEMP)+"/") || existsSync(target))
  throw Error("COMPARISON_BASELINE_PATH_INVALID");
const git = (args, cwd=root) => execFileSync("git",args,{cwd,encoding:"utf8",stdio:["ignore","pipe","pipe"]}).trim();
const manifestPath="scripts/qa/brand-ai-quality/core-comparison-cases.json";
const { baseline } = JSON.parse(readFileSync(manifestPath,"utf8"));
if (baseline!=="ab55c9db3de42b66e4693794f9ee4a39a81dabd7") throw Error("COMPARISON_BASELINE_UNREVIEWED");
const candidate=git(["rev-parse","HEAD"]);
if(process.env.AI_QUALITY_CANDIDATE_SHA && process.env.AI_QUALITY_CANDIDATE_SHA!==candidate) throw Error("COMPARISON_HEAD_MISMATCH");
// The isolated schema and dependency versions must be identical before reusing the installed clients.
if(git(["diff","--name-only",baseline,candidate,"--","package.json","package-lock.json","prisma","course-prisma","beauty-prisma","scripts/qa/brand-ai-quality/cases.json","src/__tests__/fixtures/store-service-cases.json"]))
  throw Error("COMPARISON_SCHEMA_DEPENDENCIES_OR_CORPUS_CHANGED");
git(["worktree","add","--detach",target,baseline]);
if(git(["rev-parse","HEAD"],target)!==baseline) throw Error("COMPARISON_BASELINE_MISMATCH");
for(const p of [manifestPath,"scripts/qa/brand-ai-quality/release-run.ts","scripts/qa/brand-ai-quality/core-comparison-brand.ts",
  "scripts/qa/brand-ai-quality/core-comparison-store.ts","src/__tests__/helpers/core-comparison-store-fixture.ts",
  "src/__tests__/helpers/core-comparison-manager-fixture.ts"]){
  const path=resolve(target,p);mkdirSync(dirname(path),{recursive:true});copyFileSync(resolve(root,p),path);
}
// Each module's original test file keeps its original seeds, mocks, imports and actual production adapter.
// Append just the reviewed comparison registration; never import candidate implementation into the old checkout.
const tails=["src/__tests__/store-ai-line.pg.test.ts","src/__tests__/store-ai-course.pg.test.ts","src/__tests__/store-ai-beauty.pg.test.ts"];
for(const p of tails) {
  const s=readFileSync(p,"utf8"), start=s.indexOf("// BEGIN CORE COMPARISON FIXTURES");
  const tail=s.slice(start);
  if(start<0 || (tail.match(/\/\/ BEGIN CORE COMPARISON FIXTURES/g)??[]).length!==1 ||
    !tail.includes("// END CORE COMPARISON FIXTURES") || readFileSync(resolve(target,p),"utf8").includes("// BEGIN CORE COMPARISON FIXTURES"))
    throw Error("COMPARISON_FIXTURE_MARKERS_INVALID");
  appendFileSync(resolve(target,p),"\n"+tail);
}
// Only the baseline's own metering implementation is used; the dialogue tariff is unchanged and native search
// did not exist there. The candidate meter adds explicit native-search reservation and settlement.
symlinkSync(resolve(root,"node_modules"),resolve(target,"node_modules"),"dir");
symlinkSync(resolve(root,"generated"),resolve(target,"generated"),"dir");
console.log(JSON.stringify({mode:"core-comparison-prepared",baseline,candidate,qaOnly:true}));

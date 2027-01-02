// Explicit, protected paired campaign. Reuses the existing metered release and store PG runners.
// The input is TOTAL USD for both arms and both jobs. Divide it into four non-transferable reservations.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
const mode=process.argv[2];
if(!["brand","store"].includes(mode)) throw Error("COMPARISON_MODE_INVALID");
const env=process.env;
if(env.GITHUB_REPOSITORY!=="rock7652-beep/steamfoot-booking" ||
  env.GITHUB_REF!=="refs/heads/fix/ai-core-subtraction-20261230" ||
  !env.OPENAI_API_KEY?.trim() || !env.AI_QUALITY_REVIEW_PUBLIC_KEY) throw Error("COMPARISON_ADMISSION_INVALID");
const total=Number(env.AI_QUALITY_CORE_PAIR_TOTAL_USD), totalMicros=Math.floor(total*1e6);
if(!Number.isFinite(total)||totalMicros<4||totalMicros>3_000_000) throw Error("COMPARISON_TOTAL_BUDGET_INVALID");
const armUsd=(Math.floor(totalMicros/4)/1e6).toFixed(6);
const root=process.cwd(), baselineDir=env.CORE_COMPARISON_BASELINE_DIR, output=env.CORE_COMPARISON_OUTPUT_DIR;
if(!baselineDir||!output||!env.RUNNER_TEMP||![baselineDir,output].every(p=>resolve(p).startsWith(resolve(env.RUNNER_TEMP)+"/")))
  throw Error("COMPARISON_PATH_INVALID");
const git=(cwd)=>execFileSync("git",["rev-parse","HEAD"],{cwd,encoding:"utf8"}).trim();
const sha=git(root), baseline=git(baselineDir);
if(sha!==env.AI_QUALITY_CANDIDATE_SHA||baseline!=="ab55c9db3de42b66e4693794f9ee4a39a81dabd7")
  throw Error("COMPARISON_VERSION_MISMATCH");
const originalDay=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const day=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const arms=[{name:"baseline",cwd:baselineDir,sha:baseline},{name:"candidate",cwd:root,sha}];
mkdirSync(output,{recursive:true,mode:0o700});
const common={...env,AI_QUALITY_BRAND_COMPARISON:"1",STORE_AI_CORE_COMPARISON:"1",BRAND_AI_ENABLED:"0"};
const noKey={...common};delete noKey.OPENAI_API_KEY;delete noKey.AI_QUALITY_OPENAI_API_KEY;
const localDB=(url,name)=>{
  const u=new URL(url);
  if(u.hostname!=="127.0.0.1"||u.protocol!=="postgresql:"||u.pathname!=="/"+name) throw Error("COMPARISON_DB_NOT_DISPOSABLE");
  return url;
};
for(const arm of arms){
  if(day()!==originalDay) throw Error("COMPARISON_DAY_CHANGED");
  const dest=resolve(output,arm.name+".enc");
  const version={AI_QUALITY_CANDIDATE_SHA:arm.sha,CORE_COMPARISON_ARM:arm.name};
  if(mode==="brand"){
    const r=spawnSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/qa/brand-ai-quality/release-run.ts"],{
      cwd:arm.cwd,env:{...common,...version,AI_QUALITY_RELEASE_OUTPUT:dest,AI_QUALITY_RELEASE_MAX_USD:armUsd},stdio:"inherit",
    });
    if(r.status!==0) throw Error("COMPARISON_BRAND_ARM_INCOMPLETE");
  }else{
    const db=arm.name==="baseline"?localDB(env.CORE_COMPARISON_BASELINE_DATABASE_URL,"store_ai_real_model_baseline"):
      localDB(env.DATABASE_URL,"store_ai_real_model");
    const report=resolve(output,arm.name+".jsonl"), manager=resolve(output,arm.name+"-manager.jsonl");
    const r=spawnSync(resolve(arm.cwd,"node_modules/.bin/vitest"),["run","--no-file-parallelism",
      "src/__tests__/store-ai-line.pg.test.ts","src/__tests__/store-ai-course.pg.test.ts","src/__tests__/store-ai-beauty.pg.test.ts",
      "-t","real model: core comparison|core comparison manager"],{cwd:arm.cwd,
      env:{...common,...version,DATABASE_URL:db,DIRECT_URL:db,STORE_AI_WORK_PG_TESTS:"1",STORE_AI_REALMODEL_TESTS:"1",
        STORE_AI_REALMODEL_MAX_USD:armUsd,STORE_AI_REALMODEL_REPORT:report,CORE_COMPARISON_MANAGER_REPORT:manager,
        STORE_AI_CORE_EVAL:"1"},stdio:"inherit"});
    // Seal even incomplete answers, then fail closed. Do not spend on the second arm after a failed first arm.
    const sealed=spawnSync(process.execPath,["--conditions=react-server","--import","tsx","scripts/qa/brand-ai-quality/store-ai-real-model-seal.ts"],{
      cwd:root,env:{...noKey,...version,STORE_AI_REALMODEL_REPORT:report,CORE_COMPARISON_MANAGER_REPORT:manager,
        STORE_AI_REALMODEL_OUTPUT:dest},stdio:"inherit"});
    if(r.status!==0||sealed.status!==0) throw Error("COMPARISON_STORE_ARM_INCOMPLETE");
  }
  if(day()!==originalDay) throw Error("COMPARISON_DAY_CHANGED");
}
console.log(JSON.stringify({mode:"core-comparison",domain:mode,baseline,sha,armUsd,totalCapUsd:total,complete:true}));

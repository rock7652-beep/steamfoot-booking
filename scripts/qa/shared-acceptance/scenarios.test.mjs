// End-to-end selection/gate regression. Local synthetic commits never move a branch.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createOwnedRun,assertIsolatedEnvironment} from './owned-run.mjs';
assertIsolatedEnvironment();
const root=resolve(new URL('../../../',import.meta.url).pathname);
test('actual CLI: five source-diff gates and retry after prerequisite failure',async t=>{
 const work=await createOwnedRun('/unused/pg'),env={...work.env,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_INDEX_FILE:join(work.path,'index'),GIT_AUTHOR_NAME:'QA gate contract',GIT_AUTHOR_EMAIL:'qa@example.invalid',GIT_COMMITTER_NAME:'QA gate contract',GIT_COMMITTER_EMAIL:'qa@example.invalid'};
 const git=(args,input)=>execFileSync('git',args,{cwd:root,env,input,encoding:'utf8',stdio:['pipe','pipe','ignore']}).trim();
 if(process.env.QA_POSTGRES_BIN)work.env.QA_POSTGRES_BIN=process.env.QA_POSTGRES_BIN;
 const base=git(['rev-parse','HEAD']),makeupPath=git(['ls-tree','-r','--name-only','HEAD']).split('\n').find(p=>/^src\/server\/services\/.*makeup.*\.ts$/.test(p)),out=process.env.QA_SCENARIO_OUTPUT||join(root,'artifacts/shared-acceptance/scenarios');mkdirSync(out,{recursive:true,mode:0o700});
 const record=(name,code,report)=>t.diagnostic(JSON.stringify({scenario:name,sourceSha:report.sourceSha,runnerSha:report.runnerSha,runnerCodeHash:report.runnerCodeHash,counts:report.summary.counts,automationComplete:report.summary.automationComplete,cleanup:report.cleanup,exitCode:code,nativeAssertions:report.results.filter(r=>r.level?.startsWith('native-')).length}));
 let financial;
 async function check(name,path,{missing=false,failed=false}={}){
  git(['read-tree',base]);const content=git(['show',base+':'+path])+'\n/* QA source-diff contract: no product behaviour change. */\n';const blob=git(['hash-object','-w','--stdin'],content);git(['update-index','--add','--cacheinfo','100644,'+blob+','+path]);
  if(missing)git(['update-index','--force-remove','src/__tests__/course-refund.pg.test.ts']);
  if(failed){const file='src/__tests__/qa-gate-negative.test.ts',hash=git(['hash-object','-w','--stdin'],"import {it,expect} from 'vitest';it('intentional gate counterexample',()=>expect(true).toBe(false));\n");git(['update-index','--add','--cacheinfo','100644,'+hash+','+file]);}
  const source=git(['commit-tree',git(['write-tree']),'-p',base,'-m','QA gate source: '+name]);
  const code=await work.command(process.execPath,[join(root,'scripts/qa/shared-acceptance/disposable.mjs'),'--source',source,'--base',base,'--out',join(out,name)]);
  const report=JSON.parse(readFileSync(join(out,name,'report.json'),'utf8'));
  record(name,code,report);
  assert.equal(report.sourceSha,source);assert.equal(report.cleanup,'DESTROYED');assert.equal(report.summary.complete,false);
  assert.ok(report.results.some(r=>r.gate==='release'&&r.status==='BLOCKED'));
  assert.equal(report.summary.automationComplete,!missing&&!failed);assert.equal(code,missing||failed?1:0);
  if(name==='ordinary-ui'){assert.deepEqual(report.scope.postgres,[]);assert.ok(!report.results.some(r=>r.id==='isolation.private-postgresql'));}
  if(name==='makeup'||name==='financial'){assert.equal(report.scope.modules.length,4);assert.ok(report.results.some(r=>r.group==='postgres'&&r.status==='PASS'));}
  if(missing)assert.ok(report.results.some(r=>r.reason==='REQUIRED_NATIVE_TEST_MISSING'&&r.gate==='ci'&&r.status==='BLOCKED'));
  if(failed)assert.ok(report.results.some(r=>r.status==='FAIL'&&r.gate==='ci'));
  return {source,report};
 }
 try{
  await t.test('ordinary UI does not start PG or require makeup fixtures',()=>check('ordinary-ui','src/app/globals.css'));
  await t.test('makeup selects cross-module native tests, not injected scenarios',()=>{assert.ok(makeupPath);return check('makeup',makeupPath);});
  await t.test('high-risk financial change executes actual PG regressions',async()=>{financial=await check('financial','src/server/services/financial-transaction.ts');});
  await t.test('missing required financial suite cannot yield a green CI',()=>check('missing-required-suite','src/server/services/financial-transaction.ts',{missing:true}));
  await t.test('a failed executable assertion cannot yield a green CI',()=>check('failed-assertion','src/app/globals.css',{failed:true}));
  await t.test('retry after prerequisite failure cannot pass with zero native tests',async()=>{
   assert.ok(financial);
   const pgBin=work.env.QA_POSTGRES_BIN;
   const run=async(name,retry)=>{
    const args=[join(root,'scripts/qa/shared-acceptance/disposable.mjs'),'--source',financial.source,'--base',base,'--out',join(out,name)];
    if(retry)args.push('--retry',join(out,'retry-prerequisite','report.json'));
    const code=await work.command(process.execPath,args),report=JSON.parse(readFileSync(join(out,name,'report.json'),'utf8'));record(name,code,report);
    assert.equal(report.cleanup,'DESTROYED');return {code,report};
   };
   try{
    work.env.QA_POSTGRES_BIN='/unavailable/pg';
    for(const [name,retry]of [['retry-prerequisite',false],['retry-still-blocked',true]]){
     const {code,report}=await run(name,retry);assert.equal(code,1);assert.equal(report.summary.automationComplete,false);
     assert.ok(report.results.some(r=>r.group==='preflight'&&r.status==='BLOCKED'));assert.ok(!report.results.some(r=>r.group==='unit'||r.group==='postgres'));
    }
    if(pgBin===undefined)delete work.env.QA_POSTGRES_BIN;else work.env.QA_POSTGRES_BIN=pgBin;
    const {code,report}=await run('retry-recovered',true);assert.equal(code,0);assert.equal(report.summary.automationComplete,true);
    for(const group of ['unit','postgres'])assert.ok(report.results.some(r=>r.group===group&&r.status==='PASS'&&r.level?.startsWith('native-')));
    assert.ok(!report.results.some(r=>r.reason==='UNCHANGED_PRIOR_PASS_RETAINED'));
   }finally{if(pgBin===undefined)delete work.env.QA_POSTGRES_BIN;else work.env.QA_POSTGRES_BIN=pgBin;}
  });
 }finally{await work.destroy();}
});

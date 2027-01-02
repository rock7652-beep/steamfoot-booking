import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {selectScope} from './scope.mjs';
import {summarize} from './core.mjs';
import {disposable,canRetainGroup,nativePostgresEnv,enablesOptInSuite} from './disposable.mjs';
import {cleanEnvironment} from './owned-run.mjs';
const available=['src/__tests__/banner.test.tsx','src/__tests__/course-student-makeup.test.ts','src/__tests__/course-student-makeup.pg.test.ts'];
function workflowStepScript(file, name) {
 const workflow=readFileSync(new URL('../../../.github/workflows/'+file,import.meta.url),'utf8');
 const step=workflow.split(/^      - /m).find(block=>block.startsWith('name: '+name+'\n'));
 assert.ok(step, 'Missing workflow step: '+name);
 const script=step.match(/^        run: \|\n((?:^          .*\n|^\n)*)/m)?.[1];
 assert.ok(script, 'Missing shell block: '+name);
 return script.replace(/^          /gm,'');
}
test('actual workflow shell propagates diff and regression failures',()=>{
 const script=workflowStepScript('qa-framework.yml','Source-diff gate regressions when the framework changes');
 const directory=mkdtempSync('/tmp/qa-workflow-'),bin=join(directory,'bin');mkdirSync(bin);
 const stub=(name,body)=>writeFileSync(join(bin,name),'#!/bin/sh\n'+body+'\n',{mode:0o700});
 const run=()=>spawnSync('/bin/bash',['-c',script],{cwd:directory,env:{PATH:bin+':/usr/bin:/bin',QA_BASE:'base',QA_SOURCE:'source'},stdio:'ignore'}).status;
 try{
  stub('node','touch invoked; exit 42');stub('git','exit 41');assert.equal(run(),41);assert.equal(existsSync(join(directory,'invoked')),false);
  stub('git',"printf '%s\\n' scripts/qa/shared-acceptance/core.mjs");assert.equal(run(),42);assert.equal(existsSync(join(directory,'invoked')),true);
  rmSync(join(directory,'invoked'));stub('git','exit 0');assert.equal(run(),0);assert.equal(existsSync(join(directory,'invoked')),false);
  stub('git',"printf '%s\\n' scripts/qa/shared-acceptance/core.mjs");stub('node','touch invoked; exit 0');assert.equal(run(),0);assert.equal(existsSync(join(directory,'invoked')),true);
 }finally{rmSync(directory,{recursive:true,force:true});}
});
for(const [name,path,pg]of [['ordinary UI','src/components/banner.tsx',false],['makeup','src/server/services/course-student-makeup.ts',true],['financial','src/server/services/financial-transaction.ts',true]])test(name+' selects existing tests without a feature fixture or version pin',()=>{
 const scope=selectScope([path],available);assert.equal(scope.needsDatabase,pg);
 if(pg)assert.equal(scope.modules.length,4);else{assert.deepEqual(scope.unit,[available[0]]);assert.deepEqual(scope.postgres,[]);}
 const results=[{id:'selected',status:'PASS',gate:'ci'},...scope.release.map(id=>({id,status:'BLOCKED',gate:'release',required:true}))];
 assert.equal(summarize(results).automationComplete,true);assert.equal(summarize(results).complete,false);
 results.push({id:'required-executable',status:'BLOCKED',gate:'ci',required:true});assert.equal(summarize(results).automationComplete,false);
});
test('documentation/framework changes do not select unrelated business tests',()=>{
 const scope=selectScope(['docs/qa/guide.md','scripts/qa/shared-acceptance/core.mjs'],available);assert.deepEqual(scope.unit,[]);assert.deepEqual(scope.postgres,[]);assert.deepEqual(scope.release,[]);
 assert.equal(selectScope(['src/server/services/unclassified.ts'],[]).uncoveredBusiness,false); // conservative cross-module catalog
 assert.equal(selectScope(['src/app/api/labels/route.ts'],[]).needsDatabase,true);assert.equal(selectScope(['src/app/api/labels/route.ts'],[]).ui,false);
 assert.equal(selectScope(['package-lock.json'],[]).needsDatabase,true);
 assert.throws(()=>selectScope(['../outside']));
});
test('production rejected before source or database resolution',async()=>{
 const old=process.env.NODE_ENV;process.env.NODE_ENV='production';try{await assert.rejects(disposable({source:'must-not-resolve'}),/Production/);}finally{if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;}
});
test('retry retains only complete, matching, successfully executed group evidence',()=>{
 const files=['src/__tests__/a.test.ts','src/__tests__/b.test.ts'],identity={sourceSha:'source',runnerCodeHash:'runner',baseSha:'base'};
 const previous={version:3,...identity,finishedAt:'finished',cleanup:'DESTROYED',scope:{unit:files},results:files.map(f=>({id:f+':1',group:'unit',required:true,gate:'ci',status:'PASS'}))};
 previous.results.push({id:'isolation.egress',group:'preflight',required:true,gate:'ci',status:'PASS'});previous.summary=summarize(previous.results);
 const retain=value=>canRetainGroup(value,'unit',files,identity);
 assert.equal(retain(previous),true);
 for(const value of [null,{}, {...previous,summary:null},{...previous,summary:undefined},{...previous,results:[]},{...previous,results:previous.results.slice(1)}, {...previous,finishedAt:null}, {...previous,cleanup:'BLOCKED'}, {...previous,scope:{unit:files.slice(1)}}])assert.equal(retain(value),false);
 for(const field of ['sourceSha','runnerCodeHash','baseSha','version'])assert.equal(retain({...previous,[field]:'changed'}),false);
 for(const status of ['BLOCKED','FAIL','SKIPPED'])assert.equal(retain({...previous,results:[...previous.results,{id:'preflight',group:'preflight',status}]}),false);
 for(const change of [{status:'BLOCKED'},{status:'FAIL'},{status:'SKIPPED',required:false},{required:false},{gate:'release'}])assert.equal(retain({...previous,results:[{...previous.results[0],...change},previous.results[1]]}),false);
});
test('Node below 24 is blocked explicitly before source or database resolution',async()=>{
 const descriptor=Object.getOwnPropertyDescriptor(process.versions,'node');
 Object.defineProperty(process.versions,'node',{value:'22.0.0'});
 try{await assert.rejects(disposable({source:'must-not-resolve'}),/NODE_24_OR_NEWER_REQUIRED/);}finally{Object.defineProperty(process.versions,'node',descriptor);}
});
test('subprocesses get an isolated HOME and no credentials or debug overrides',()=>{
 const env=cleanEnvironment('/tmp/private/home',{PATH:'/usr/bin',HOME:'/real/home',DATABASE_URL:'canary',AUTH_SECRET:'canary',GH_TOKEN:'canary',DEBUG:'*',NODE_OPTIONS:'--inspect'});
 assert.equal(env.HOME,'/tmp/private/home');assert.equal(env.XDG_CONFIG_HOME,'/tmp/private/home/.config');assert.equal(env.GH_TOKEN,undefined);assert.equal(env.DATABASE_URL,undefined);assert.equal(env.NODE_OPTIONS,undefined);
});

test('workflow validates merge parents and dispatch scope using the actual shell',()=>{
 const script=workflowStepScript('qa-framework.yml','Resolve and validate QA source');
 const directory=mkdtempSync('/tmp/qa-scope-');
 const git=(...args)=>{
  const result=spawnSync('git',args,{cwd:directory,encoding:'utf8'});
  assert.equal(result.status,0,result.stderr);
  return result.stdout.trim();
 };
 const head=()=>git('rev-parse','HEAD');
 const commit=(path,value)=>{
  writeFileSync(join(directory,path),value);
  git('add',path);
  git('commit','-qm',value);
  return head();
 };
 const env={...process.env,GITHUB_OUTPUT:join(directory,'output'),GITHUB_STEP_SUMMARY:join(directory,'summary')};
 const scope=overrides=>{
  writeFileSync(env.GITHUB_OUTPUT,'');
  const result=spawnSync('/bin/bash',['-c',script],{cwd:directory,env:{...env,...overrides},encoding:'utf8'});
  return {status:result.status,output:readFileSync(env.GITHUB_OUTPUT,'utf8')};
 };
 try{
  git('init','-q','-b','main');
  git('config','user.name','QA');
  git('config','user.email','qa@example.invalid');
  const staleBase=commit('README','base');
  git('switch','-qc','topic');
  const prHead=commit('notes.md','docs only');
  git('switch','-q','main');
  const base=commit('README','advanced main');
  git('update-ref','refs/remotes/origin/main',base);
  git('merge','--no-ff','-qm','synthetic PR merge','topic');
  const source=head();
  const pr={EVENT:'pull_request',EVENT_SOURCE:source,PR_HEAD:prHead,PR_BASE:staleBase};
  assert.deepEqual(scope(pr),{status:0,output:`source=${source}\nbase=${base}\nrequired=false\nnative=false\n`});
  assert.equal(scope({...pr,PR_HEAD:staleBase}).status,1);
  assert.equal(scope({...pr,EVENT_SOURCE:prHead}).status,1);
  const dispatch={EVENT:'workflow_dispatch',EVENT_SOURCE:source,SOURCE:base,BASE:staleBase};
  assert.deepEqual(scope(dispatch),{status:0,output:`source=${base}\nbase=${staleBase}\nrequired=true\nnative=true\n`});
  assert.equal(scope({...dispatch,BASE:base}).status,1);
  assert.equal(scope({...dispatch,SOURCE:prHead}).status,1);
 }finally{
  rmSync(directory,{recursive:true,force:true});
 }
});

test('empty source diff produces blocked evidence without starting the sandbox',async()=>{
 const out=mkdtempSync('/tmp/qa-empty-selection-');
 try{
  const report=await disposable({source:'HEAD',base:'HEAD',out});
  assert.equal(report.cleanup,'NOT_CREATED');
  assert.equal(report.summary.complete,false);
  assert.equal(report.summary.automationComplete,false);
  assert.equal(report.results[0].reason,'EMPTY_SOURCE_DIFF');
  assert.equal(JSON.parse(readFileSync(join(out,'report.json'),'utf8')).results[0].status,'BLOCKED');
 }finally{
  rmSync(out,{recursive:true,force:true});
 }
});

test('documentation-only diff and a non-ancestor base are blocked before the sandbox',async()=>{
 // A synthetic commit object in the repository's own object store; no branch, index or worktree moves.
 const root=new URL('../../../',import.meta.url).pathname,temp=mkdtempSync('/tmp/qa-docs-only-');
 const env={PATH:process.env.PATH,HOME:temp,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_INDEX_FILE:join(temp,'index'),
  GIT_AUTHOR_NAME:'QA',GIT_AUTHOR_EMAIL:'qa@example.invalid',GIT_COMMITTER_NAME:'QA',GIT_COMMITTER_EMAIL:'qa@example.invalid'};
 const git=(args,input)=>{const r=spawnSync('git',args,{cwd:root,env,input,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();};
 try{
  const base=git(['rev-parse','HEAD']);
  git(['read-tree',base]);
  const blob=git(['hash-object','-w','--stdin'],'QA documentation-only contract\n');
  git(['update-index','--add','--cacheinfo','100644,'+blob+',docs/qa-docs-only-contract.md']);
  const source=git(['commit-tree',git(['write-tree']),'-p',base,'-m','QA documentation-only source']);
  const docs=await disposable({source,base,out:join(temp,'docs')});
  assert.deepEqual(docs.scope.release,[]);
  assert.equal(docs.cleanup,'NOT_CREATED');
  assert.equal(docs.summary.complete,false);
  assert.equal(docs.summary.automationComplete,false);
  assert.deepEqual(docs.results.map(r=>[r.status,r.reason]),[['BLOCKED','NO_EXECUTABLE_TEST_IN_SCOPE']]);
  const reversed=await disposable({source:base,base:source,out:join(temp,'reversed')});
  assert.equal(reversed.cleanup,'NOT_CREATED');
  assert.equal(reversed.summary.automationComplete,false);
  assert.deepEqual(reversed.results.map(r=>[r.status,r.reason]),[['BLOCKED','BASE_NOT_ANCESTOR']]);
 }finally{
  rmSync(temp,{recursive:true,force:true});
 }
});

test('required check rejects missing, skipped, cancelled and failed jobs',()=>{
 const script=workflowStepScript('ci.yml','Check every required upstream result');
 const names=['changed-lint','targeted-tests','typecheck','full-vitest-baseline','store-ai-work-postgres','automated-qa'];
 const passed=Object.fromEntries(names.map(name=>[name,{result:'success'}]));
 const run=results=>spawnSync('/bin/bash',['-c',script],{
  env:{...process.env,RESULTS:JSON.stringify(results)},stdio:'ignore',
 }).status;
 assert.equal(run(passed),0);
 for(const result of ['skipped','cancelled','failure'])assert.equal(run({...passed,'automated-qa':{result}}),1);
 const {'automated-qa':removed,...missing}=passed;
 assert.equal(run(missing),1);
});
test('selected PG suites get only the opt-in switches and URLs they read themselves',()=>{
 const url='postgresql://postgres@localhost:5432/postgres?host=%2Ftmp%2Fs';
 assert.deepEqual(nativePostgresEnv('const enabled = process.env.STORE_AI_WORK_PG_TESTS === "1";',url),{STORE_AI_WORK_PG_TESTS:'1'});
 assert.deepEqual(nativePostgresEnv("const on=process.env.BRAND_AI_PG_TESTS==='1';const u=process.env.PLAN_GRID_MAKEUP_PG_URL;",url),{BRAND_AI_PG_TESTS:'1',PLAN_GRID_MAKEUP_PG_URL:url});
 // A suite that starts its own database cannot use the owned socket: its gate stays off (still BLOCKED).
 assert.deepEqual(nativePostgresEnv('import { brandLineLocalPostgres } from "../../scripts/qa/brand-line-local-postgres.mjs";\nconst enabled = process.env.BRAND_AI_PG_TESTS === "1";',url),{});
 for(const file of ['brand-ai-control','brand-ai-quota'])assert.deepEqual(nativePostgresEnv(readFileSync(new URL(`../../../src/__tests__/${file}.pg.test.ts`,import.meta.url),'utf8'),url),{},file);
 // The v2 suite supports the owned database. Never start its Docker fixture in this runner.
 assert.deepEqual(nativePostgresEnv(readFileSync(new URL('../../../src/__tests__/brand-ai-v2.pg.test.ts',import.meta.url),'utf8'),url),{BRAND_AI_NATIVE_PG_URL:url});
 assert.equal(nativePostgresEnv(readFileSync(new URL('../../../src/__tests__/store-ai-line.pg.test.ts',import.meta.url),'utf8'),url).STORE_AI_WORK_PG_TESTS,'1');
 assert.deepEqual(nativePostgresEnv(readFileSync(new URL('../../../src/__tests__/item-core-flows.pg.test.ts',import.meta.url),'utf8'),url),{ITEM_CORE_BROWSER_QA:'1'});
 // Production-like or non-opt-in switches are never turned on.
 assert.deepEqual(nativePostgresEnv('process.env.STORE_AI_WORK_PG_TESTS !== "0"; process.env.LIVE_LINE_SEND === "1"; process.env.DATABASE_URL;',url),{});
});
test('a group that enables an opt-in suite runs files one at a time; URL-only suites keep parallel workers',()=>{
 const url='postgresql://postgres@localhost:5432/postgres';
 assert.equal(enablesOptInSuite(nativePostgresEnv('process.env.STORE_AI_WORK_PG_TESTS === "1"',url)),true);
 assert.equal(enablesOptInSuite(nativePostgresEnv('process.env.ITEM_CORE_BROWSER_QA === "1"',url)),true);
 assert.equal(enablesOptInSuite(nativePostgresEnv('process.env.PLAN_GRID_MAKEUP_PG_URL',url)),false);
 const runner=readFileSync(new URL('./disposable.mjs',import.meta.url),'utf8');
 assert.match(runner,/serial\?\['--no-file-parallelism'\]:\['--maxWorkers=2'\]/);
});

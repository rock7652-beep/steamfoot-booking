import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {selectScope} from './scope.mjs';
import {summarize} from './core.mjs';
import {disposable,canRetainGroup} from './disposable.mjs';
import {cleanEnvironment} from './owned-run.mjs';
const available=['src/__tests__/banner.test.tsx','src/__tests__/course-student-makeup.test.ts','src/__tests__/course-student-makeup.pg.test.ts'];
test('actual workflow shell propagates diff and regression failures',()=>{
 const workflow=readFileSync(new URL('../../../.github/workflows/qa-framework.yml',import.meta.url),'utf8');
 const script=workflow.split('      - name: Source-diff gate regressions when the framework changes\n        run: |\n')[1].split('      - name:')[0].split('\n').map(s=>s.replace(/^          /,'')).join('\n');
 const directory=mkdtempSync('/tmp/qa-workflow-'),bin=join(directory,'bin');mkdirSync(bin);
 const stub=(name,body)=>writeFileSync(join(bin,name),'#!/bin/sh\n'+body+'\n',{mode:0o700});
 const run=()=>spawnSync('/bin/bash',['-c',script],{cwd:directory,env:{PATH:bin+':/usr/bin:/bin'},stdio:'ignore'}).status;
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

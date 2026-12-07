import test from 'node:test';
import assert from 'node:assert/strict';
import {selectScope} from './scope.mjs';
import {summarize} from './core.mjs';
import {disposable} from './disposable.mjs';
import {cleanEnvironment} from './owned-run.mjs';
const available=['src/__tests__/banner.test.tsx','src/__tests__/course-student-makeup.test.ts','src/__tests__/course-student-makeup.pg.test.ts'];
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
test('subprocesses get an isolated HOME and no credentials or debug overrides',()=>{
 const env=cleanEnvironment('/tmp/private/home',{PATH:'/usr/bin',HOME:'/real/home',DATABASE_URL:'canary',AUTH_SECRET:'canary',GH_TOKEN:'canary',DEBUG:'*',NODE_OPTIONS:'--inspect'});
 assert.equal(env.HOME,'/tmp/private/home');assert.equal(env.XDG_CONFIG_HOME,'/tmp/private/home/.config');assert.equal(env.GH_TOKEN,undefined);assert.equal(env.DATABASE_URL,undefined);assert.equal(env.NODE_OPTIONS,undefined);
});

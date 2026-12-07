import test from 'node:test';
import assert from 'node:assert/strict';
import {summarize,suiteResults,localPath,Blocked} from './core.mjs';
test('CI completion never promotes unresolved release evidence to acceptance',()=>{
 const results=[{status:'PASS',gate:'ci'},{status:'BLOCKED',gate:'release',required:true}];
 assert.equal(summarize([{status:'BLOCKED',gate:'release'}]).automationComplete,false);
 assert.equal(summarize(results).automationComplete,true);assert.equal(summarize(results).complete,false);
 for(const status of ['FAIL','BLOCKED','SKIPPED'])assert.equal(summarize([{status,gate:'ci',required:true}]).automationComplete,false);
 assert.equal(summarize([{status:'PASS',gate:'unknown'}]).automationComplete,false);
 assert.equal(summarize([{status:'SKIPPED',gate:'ci',required:false,reason:'OUT_OF_SCOPE'}]).automationComplete,true);
});
test('native suite requires requested files and every required assertion',()=>{
 const data={testResults:[{name:'/repo/src/a.test.ts',assertionResults:[{status:'passed'},{status:'pending'}]}]};
 assert.deepEqual(suiteResults(['src/a.test.ts'],data,0).map(r=>r.status),['PASS','BLOCKED']);
 assert.equal(suiteResults(['src/missing.test.ts'],data,0)[0].status,'BLOCKED');
 assert.equal(suiteResults(['src/a.test.ts'],data,130,true)[0].reason,'EXECUTION_INTERRUPTED');
 assert.equal(suiteResults(['src/a.test.ts'],{testResults:[{name:'/repo/src/a.test.ts',assertionResults:[{status:'failed'}]}]},1)[0].status,'FAIL');
 assert.equal(suiteResults(['src/a.test.ts'],{testResults:[{name:'/repo/src/a.test.ts',assertionResults:[{status:'passed'}]}]},1).at(-1).status,'FAIL');
});
test('browser paths reject external origins and token-bearing URLs',()=>{
 assert.equal(localPath('/plans','http://localhost:3107'),'http://localhost:3107/plans');
 for(const path of ['//external.invalid','/plans?token=canary','/../\\external.invalid'])assert.throws(()=>localPath(path,'http://localhost:3107'),Blocked);
});

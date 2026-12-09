import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {killedOwner} from './test-helpers.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,writeFileSync,chmodSync,statSync} from 'node:fs';
import {createOwnedRun,cleanupOwned,reapStaleRuns,processStart,cleanEnvironment} from './owned-run.mjs';
import {isOwnedTestSocket} from '../../../src/__tests__/helpers/owned-test-socket.mjs';
import {resolveBookingConcurrencyTestDatabaseUrl} from '../../../src/__tests__/helpers/booking-concurrency-test-db.ts';
test('private socket opt-in rejects public modes, foreign sockets and missing ownership marker',async()=>{
 const w=await createOwnedRun('/unused/pg');try{
  assert.equal(statSync(w.path).mode&0o777,0o700);assert.equal(w.env.HOME,w.path+'/home');
  const url='postgresql://postgres@localhost/acceptance_test?host='+encodeURIComponent(w.env.QA_OWNED_PG_SOCKET),env={BOOKING_CONCURRENCY_TEST_DATABASE_URL:url,QA_OWNED_PG_SOCKET:w.env.QA_OWNED_PG_SOCKET};
  assert.equal(resolveBookingConcurrencyTestDatabaseUrl(env),url);assert.throws(()=>resolveBookingConcurrencyTestDatabaseUrl({...env,QA_OWNED_PG_SOCKET:undefined}));
  assert.equal(isOwnedTestSocket('/tmp/foreign',w.env.QA_OWNED_PG_SOCKET),false);
  chmodSync(w.env.QA_OWNED_PG_SOCKET,0o755);assert.throws(()=>resolveBookingConcurrencyTestDatabaseUrl(env));chmodSync(w.env.QA_OWNED_PG_SOCKET,0o700);
 }finally{assert.equal(await w.destroy(),true);}
});
test('tampered owner records are never cleaned; next startup reaps only known dead owners',async()=>{
 const w=await createOwnedRun('/unused/pg'),file=w.path+'/owner.json',record=JSON.parse(readFileSync(file,'utf8'));
 writeFileSync(file,JSON.stringify({...record,path:'/tmp/unowned'}));assert.equal(await cleanupOwned(w.path),false);assert.ok(existsSync(w.path));
 writeFileSync(file,JSON.stringify({...record,pid:99999999,start:'0'}));await reapStaleRuns();assert.equal(existsSync(w.path),false);await w.destroy();
});
test('watchdog removes its own private run even after owner SIGKILL',async()=>{
 const url=new URL('./owned-run.mjs',import.meta.url).href;
 await killedOwner(`import {createOwnedRun} from ${JSON.stringify(url)};const w=await createOwnedRun('/unused/pg');console.log(JSON.stringify({path:w.path}));setInterval(()=>{},1000)`);
});

test('a PID with the correct UID/start time outside the private run is never signalled',async()=>{
 const w=await createOwnedRun('/unused/pg');const other=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{cwd:process.cwd(),env:cleanEnvironment(w.env.HOME),detached:true,stdio:'ignore'});await once(other,'spawn');
 try{const file=w.path+'/owner.json',r=JSON.parse(readFileSync(file,'utf8')),start=processStart(other.pid);r.children=[{pid:other.pid,start}];writeFileSync(file,JSON.stringify(r));assert.equal(await cleanupOwned(w.path),true);assert.equal(processStart(other.pid),start);}
 finally{const exited=once(other,'exit');other.kill('SIGTERM');await exited;await w.destroy();}
});
test('SIGTERM interrupts an active owned command and completes cleanup',async()=>{
 const url=new URL('./owned-run.mjs',import.meta.url).href;
 const r=await killedOwner(`import {createOwnedRun} from ${JSON.stringify(url)};const w=await createOwnedRun('/unused/pg');const running=w.command(process.execPath,['-e','setInterval(()=>{},1000)']);console.log(JSON.stringify({path:w.path}));await running;const cancelled=w.interrupted;await w.destroy();if(!cancelled)process.exitCode=2;`,'SIGTERM');assert.equal(r.exitCode,0);
});

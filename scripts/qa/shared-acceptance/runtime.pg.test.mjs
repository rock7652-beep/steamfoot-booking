import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {openSync,closeSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {PrismaClient} from '@prisma/client';
import {createOwnedRun,processStart} from './owned-run.mjs';
import {startPostgres} from './disposable.mjs';
import {initializeSchema,initializeNativeTables} from './schema.mjs';
import {killedOwner} from './test-helpers.mjs';
const root=resolve(new URL('../../../',import.meta.url).pathname),pgBin=process.env.QA_POSTGRES_BIN||execFileSync('pg_config',['--bindir'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
test('real private PostgreSQL supports Prisma, native migration-only tables and denied external sockets',async()=>{
 const w=await createOwnedRun(pgBin);let client,prisma;
 try{
  w.env.NODE_OPTIONS='--require='+join(root,'scripts/qa/shared-acceptance/loopback-only.cjs');client=await startPostgres(w,pgBin);
  const tables=await initializeSchema(client,root,join(w.path,'pg'),async schema=>{
   const file=join(w.path,'ddl.sql'),fd=openSync(file,'w');let code;
   try{code=await w.command(process.execPath,[join(root,'node_modules/prisma/build/index.js'),'migrate','diff','--from-empty','--to-schema-datamodel',join(root,schema),'--script'],{stdio:['ignore',fd,'ignore']});}finally{closeSync(fd);}
   assert.equal(code,0);const sql=readFileSync(file,'utf8');rmSync(file);return sql;
  });assert.equal(tables,6);
  await assert.rejects(initializeSchema(client,root,join(w.path,'wrong-owner'),()=>{throw Error('Must not generate DDL');}),/Unowned schema target/);
  assert.equal(await initializeNativeTables(client,root),6);
  prisma=new PrismaClient({datasourceUrl:w.env.DATABASE_URL});assert.deepEqual(await prisma.$queryRawUnsafe('SELECT 1 AS value'),[{value:1}]);
  const {rows}=await client.query("SELECT current_setting('listen_addresses') AS listeners,to_regclass('public.\"SportsStagingSessionRule\"') IS NOT NULL AS sports");assert.deepEqual(rows,[{listeners:'',sports:true}]);
  const code=`const net=require('node:net');try{net.connect('/tmp/unowned.sock');process.exit(1)}catch(e){if(e.code!=='QA_EGRESS_DENIED')process.exit(2)}const pg=require(${JSON.stringify(join(root,'node_modules/pg'))});const c=new pg.Client({connectionString:process.env.DATABASE_URL});c.connect().then(()=>c.end()).catch(()=>process.exit(3));`;
  assert.equal(await w.command(process.execPath,['-e',code]),0);
 }finally{await prisma?.$disconnect();await client?.end();assert.equal(await w.destroy(),true);}
});
test('SIGKILL of owner stops the real private PG daemon before deleting the data',async()=>{
 const owned=new URL('./owned-run.mjs',import.meta.url).href,driver=new URL('./disposable.mjs',import.meta.url).href;
 const r=await killedOwner(`import {createOwnedRun} from ${JSON.stringify(owned)};import {startPostgres} from ${JSON.stringify(driver)};const w=await createOwnedRun(${JSON.stringify(pgBin)});const c=await startPostgres(w,${JSON.stringify(pgBin)});const {rows}=await c.query('SELECT pg_backend_pid() AS pid');console.log(JSON.stringify({path:w.path,pid:rows[0].pid}));setInterval(()=>{},1000)`);
 assert.equal(processStart(r.pid),null);
});

import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,openSync,closeSync,existsSync,readdirSync,mkdirSync,renameSync,symlinkSync,rmSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import pg from 'pg';
import {selectScope} from './scope.mjs';
import {summarize,suiteResults,fingerprint} from './core.mjs';
import {createOwnedRun,assertIsolatedEnvironment} from './owned-run.mjs';
import {initializeSchema} from './schema.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../..'),directory=join(root,'scripts/qa/shared-acceptance');
const metadataEnv={PATH:process.env.PATH,HOME:'/nonexistent',XDG_CONFIG_HOME:'/nonexistent',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'};
const git=(...args)=>execFileSync('git',args,{cwd:root,env:metadataEnv,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
export function canRetainGroup(previous,group,files,{sourceSha,runnerCodeHash,baseSha}){
  if(!previous||previous.version!==3||previous.sourceSha!==sourceSha||previous.runnerCodeHash!==runnerCodeHash||previous.baseSha!==baseSha||!previous.finishedAt||previous.cleanup!=='DESTROYED')return false;
  if(!Array.isArray(previous.results)||previous.results.some(r=>!r||typeof r.id!=='string'||(r.group==='preflight'&&r.status!=='PASS')))return false;
  if(!previous.summary||fingerprint(summarize(previous.results))!==fingerprint(previous.summary))return false;
  const preflight=group==='postgres'?['isolation.egress','isolation.private-postgresql','schema.native-migration-tables']:['isolation.egress'];
  if(!preflight.every(id=>previous.results.some(r=>r.id===id&&r.group==='preflight'&&r.status==='PASS')))return false;
  const priorFiles=previous.scope?.[group],rows=previous.results.filter(r=>r.group===group);
  return files.length>0&&Array.isArray(priorFiles)&&priorFiles.length===files.length&&files.every(f=>priorFiles.includes(f))&&rows.length>0&&
    rows.every(r=>r.required===true&&r.gate==='ci'&&r.status==='PASS')&&files.every(f=>rows.some(r=>r.id.startsWith(f+':')));
}
// A selected PG suite gets only the switches it reads itself: its own *_PG_URL points at the owned
// admin DB, and an opt-in `*_PG_TESTS === "1"` gate runs against the owned DATABASE_URL instead of skipping.
// Opt-in suites reset shared tables (e.g. TRUNCATE "Store" CASCADE) with fixed IDs, so a group that enables
// any of them runs its files one at a time, as the dedicated store-AI CI job does.
const SELF_PROVISIONED_DB=/\bfrom\s+(['"])[^'"]*local-postgres[^'"]*\1/;
export function nativePostgresEnv(source,adminUrl){
  const env={};
  for(const [,key]of source.matchAll(/\bprocess\.env\.([A-Z][A-Z0-9_]*_PG_URL)\b/g))env[key]=adminUrl;
  // Suites that provision their own database (e.g. brand-line-local-postgres via Docker) cannot reach the
  // owned socket; their gate stays off and they remain BLOCKED rather than weakening the socket guard.
  if(!SELF_PROVISIONED_DB.test(source))for(const [,key]of source.matchAll(/\bprocess\.env\.([A-Z][A-Z0-9_]*_PG_TESTS)\s*===\s*(["'])1\2/g))env[key]='1';
  // The selected item core suite has two real Chromium+PostgreSQL cases.
  // Enable their exact isolated QA gate; no other browser or live switches.
  if(!SELF_PROVISIONED_DB.test(source)&&/\bprocess\.env\.ITEM_CORE_BROWSER_QA\s*===\s*(['"])1\1/.test(source))env.ITEM_CORE_BROWSER_QA='1';
  return env;
}
export const enablesOptInSuite=env=>Object.keys(env).some(key=>key.endsWith('_PG_TESTS')||key==='ITEM_CORE_BROWSER_QA');
export async function startPostgres(work,pgBin){
  const data=join(work.path,'pg'),socket=work.env.QA_OWNED_PG_SOCKET;
  if(await work.command(join(pgBin,'initdb'),['-D',data,'-U','postgres','--auth=trust','--no-locale','--encoding=UTF8']))throw Error('POSTGRES_INIT_UNAVAILABLE');
  if(await work.command(join(pgBin,'pg_ctl'),['-D',data,'-l',join(work.path,'postgres.log'),'-o',`-c listen_addresses='' -k ${socket} -p 5432 -c unix_socket_permissions=0700 -c timezone=UTC -c log_min_messages=panic -c log_min_error_statement=panic -c log_parameter_max_length_on_error=0`,'-w','-t','20','start']))throw Error('POSTGRES_START_UNAVAILABLE');
  const admin=new pg.Client({host:socket,port:5432,user:'postgres',database:'postgres'});
  await admin.connect();try{await admin.query('CREATE DATABASE acceptance_test');}finally{await admin.end();}
  const url='postgresql://postgres@localhost:5432/acceptance_test?host='+encodeURIComponent(socket);
  for(const key of ['DATABASE_URL','DIRECT_URL','BOOKING_CONCURRENCY_TEST_DATABASE_URL','BOOKING_INTEGRATION_TEST_DATABASE_URL','FINANCE_TEST_DATABASE_URL'])work.env[key]=url;
  const client=new pg.Client({host:socket,port:5432,user:'postgres',database:'acceptance_test'});await client.connect();
  const {rows}=await client.query("SELECT current_setting('data_directory') AS directory,current_setting('listen_addresses') AS listeners");
  if(rows[0]?.directory!==data||rows[0]?.listeners!==''){await client.end();throw Error('OWNED_SOCKET_VERIFICATION_FAILED');}
  return client;
}
export async function disposable({source='HEAD',base='origin/main',out=join(root,'artifacts/shared-acceptance/disposable'),retry}={}){
  assertIsolatedEnvironment();
  if(Number(process.versions.node.split('.')[0])<24)throw Error('NODE_24_OR_NEWER_REQUIRED');
  const sha=git('rev-parse','--verify','--end-of-options',source+'^{commit}');
  const baseSha=git('rev-parse','--verify','--end-of-options',base+'^{commit}');
  const paths=git('diff','--name-only',baseSha,sha).split('\n').filter(Boolean);
  const available=git('ls-tree','-r','--name-only',sha).split('\n').filter(f=>/^src\/.*\.test\.[cm]?[jt]sx?$/.test(f));
  const scope=selectScope(paths,available);
  const helpers=['booking-concurrency-test-db.ts','booking-integration-test-db.ts','owned-test-socket.mjs'];
  const hash=fingerprint([...readdirSync(directory).filter(f=>/\.(mjs|cjs)$/.test(f)).sort().map(f=>[f,readFileSync(join(directory,f),'utf8')]),...helpers.map(f=>[f,readFileSync(join(root,'src/__tests__/helpers',f),'utf8')])]);
  let previous;try{previous=retry?JSON.parse(readFileSync(retry,'utf8')):null;}catch{previous=null;}
  const wanted=group=>!canRetainGroup(previous,group,scope[group],{sourceSha:sha,runnerCodeHash:hash,baseSha});
  const report={version:3,sourceSha:sha,sourceTree:git('rev-parse',sha+'^{tree}'),runnerSha:git('rev-parse','HEAD'),runnerCodeHash:hash,baseSha,scope,startedAt:new Date().toISOString(),results:[],cleanup:'PENDING',credentialsPersisted:false,managerConfigurationRequired:false};
  if(previous&&['unit','postgres'].some(group=>!wanted(group)))report.retainedEvidence={reportHash:fingerprint(previous),passesCountedAgain:false};
  mkdirSync(out,{recursive:true,mode:0o700});
  const add=(id,group,status,extra={})=>report.results.push({id,group,status,required:true,gate:'ci',...extra});
  const save=()=>{
    report.summary=summarize(report.results);
    if(!report.finishedAt){report.summary.complete=false;report.summary.automationComplete=false;}
    writeFileSync(join(out,'report.json.tmp'),JSON.stringify(report,null,2)+'\n',{mode:0o600});renameSync(join(out,'report.json.tmp'),join(out,'report.json'));
    writeFileSync(join(out,'report.md'),`# 隔離驗收\n\n來源：${sha}\n\n${JSON.stringify(report.summary)}\n\nCI gate只涵蓋已選可執行檢查；必要release證據未通過仍不可發布。\n\n| 案例 | Gate | 狀態 | 原因 |\n|---|---|---|---|\n${report.results.map(r=>`| ${r.id} | ${r.gate} | ${r.status} | ${r.reason||''} |`).join('\n')}\n`,{mode:0o600});
  };
  let work,client;
  async function suite(group,files,postgres=false){
    if(!files.length){add(group,group,'SKIPPED',{required:false,reason:'NO_EXECUTABLE_TEST_IN_SCOPE'});return;}
    if(!wanted(group)){add(group,group,'SKIPPED',{required:false,reason:'UNCHANGED_PRIOR_PASS_RETAINED'});return;}
    const present=[];
    for(const file of files){if(existsSync(join(work.path,'app',file)))present.push(file);else add(file,group,'BLOCKED',{reason:'REQUIRED_NATIVE_TEST_MISSING'});}
    if(!present.length)return;
    let serial=false;
    if(postgres){
      const nativeUrl=new URL(work.env.DATABASE_URL);nativeUrl.pathname='/postgres';
      // Existing standalone PG suites own schemas in the disposable admin DB.
      for(const file of present){const env=nativePostgresEnv(readFileSync(join(work.path,'app',file),'utf8'),nativeUrl.toString());Object.assign(work.env,env);serial||=enablesOptInSuite(env);}
      if(work.env.ITEM_CORE_BROWSER_QA==='1'){
        // Resolve the CI-installed pinned Chromium before entering the clean HOME.
        // Only a local binary path is passed into the owned runtime.
        const {chromium}=await import('playwright');
        const executable=chromium.executablePath();
        if(!existsSync(executable))throw Error('ITEM_CORE_CHROMIUM_UNAVAILABLE');
        work.env.QA_CHROMIUM_PATH=executable;
      }
    }
    const raw=join(work.path,group+'.json');
    const code=await work.command(process.execPath,[join(root,'node_modules/vitest/vitest.mjs'),'run',...(postgres?['--config','vitest.pg.config.ts']:[]),...present,...(serial?['--no-file-parallelism']:['--maxWorkers=2']),'--testTimeout=15000','--reporter=json','--outputFile='+raw]);
    let data;try{data=JSON.parse(readFileSync(raw,'utf8'));}catch{}finally{rmSync(raw,{force:true});}
    report.results.push(...suiteResults(present,data,code,work.interrupted).map(r=>({...r,group,level:postgres?'native-postgresql':'native-unit'})));save();
  }
  try{
    const selectionBlock = git('merge-base',sha,baseSha)!==baseSha ? 'BASE_NOT_ANCESTOR'
      : !paths.length ? 'EMPTY_SOURCE_DIFF'
      : !scope.unit.length&&!scope.postgres.length&&!scope.release.length ? 'NO_EXECUTABLE_TEST_IN_SCOPE' : null;
    if(selectionBlock){
      add('selection.executable-tests','selection','BLOCKED',{reason:selectionBlock});
      return report;
    }
    const pgNeeded=scope.needsDatabase&&wanted('postgres');
    const pgBin=pgNeeded?(process.env.QA_POSTGRES_BIN||execFileSync('pg_config',['--bindir'],{env:metadataEnv,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()):'/unused/pg';
    work=await createOwnedRun(pgBin);
    work.env.NODE_OPTIONS='--require='+join(directory,'loopback-only.cjs');
    const app=join(work.path,'app'),archive=join(work.path,'source.tar');
    execFileSync('git',['archive','--format=tar','--output='+archive,sha],{cwd:root,env:work.env,stdio:'ignore'});execFileSync('tar',['-xf',archive,'-C',app],{env:work.env,stdio:'ignore'});rmSync(archive);
    const installed=JSON.parse(readFileSync(join(root,'package-lock.json'),'utf8')).packages,target=JSON.parse(readFileSync(join(app,'package-lock.json'),'utf8')).packages;
    if(!Object.entries(target).every(([k,v])=>!k||['version','integrity','resolved'].every(f=>v[f]===installed[k]?.[f])))throw Error('DEPENDENCY_MISMATCH');
    for(const name of ['.env','.env.local','.env.development','.env.development.local','.env.test','.env.test.local'])if(existsSync(join(app,name)))throw Error('AMBIENT_ENVIRONMENT_FORBIDDEN');
    for(const name of ['node_modules','generated'])symlinkSync(join(root,name),join(app,name),'dir');
    report.dependencyMode='verified-installation-symlinks-no-next-server';
    const probe="for(const f of [()=>require('node:net').connect(443,'1.1.1.1'),()=>fetch('https://example.invalid'),()=>require('node:net').connect('/tmp/unknown.sock')]){try{f();process.exit(1)}catch(e){if(e.code!=='QA_EGRESS_DENIED')process.exit(2)}}";
    if(await work.command(process.execPath,['-e',probe]))throw Error('EGRESS_GUARD_UNAVAILABLE');
    add('isolation.egress','preflight','PASS');
    if(scope.uncoveredBusiness)add('selection.required-business-coverage','selection','BLOCKED',{reason:'NO_MATCHING_NATIVE_BUSINESS_TEST'});
    if(pgNeeded){
      for(const schema of ['prisma','course-prisma','beauty-prisma'])if(!readFileSync(join(root,schema,'schema.prisma')).equals(readFileSync(join(app,schema,'schema.prisma'))))throw Error('GENERATED_CLIENT_SCHEMA_MISMATCH');
      client=await startPostgres(work,pgBin);add('isolation.private-postgresql','preflight','PASS');
      const count=await initializeSchema(client,app,join(work.path,'pg'),async schema=>{
        const file=join(work.path,'ddl.sql'),fd=openSync(file,'w',0o600);let code;
        try{code=await work.command(process.execPath,[join(root,'node_modules/prisma/build/index.js'),'migrate','diff','--from-empty','--to-schema-datamodel',schema,'--script'],{stdio:['ignore',fd,'ignore']});}finally{closeSync(fd);}
        if(code)throw Error('SCHEMA_DIFF_UNAVAILABLE');const sql=readFileSync(file,'utf8');rmSync(file);return sql;
      });add('schema.native-migration-tables','preflight','PASS',{tables:count});
    }
    await suite('unit',scope.unit);await suite('postgres',scope.postgres,true);
    for(const id of scope.release)add(id,'release-evidence','BLOCKED',{gate:'release',reason:'FEATURE_OWNED_OR_PLATFORM_EVIDENCE_REQUIRED'});
  }catch{
    add('execution.prerequisite','preflight','BLOCKED',{reason:work?.interrupted?'EXECUTION_INTERRUPTED':'ISOLATED_PREREQUISITE_UNAVAILABLE'});
    for(const id of scope.release)if(!report.results.some(r=>r.id===id))add(id,'release-evidence','BLOCKED',{gate:'release',reason:'FEATURE_OWNED_OR_PLATFORM_EVIDENCE_REQUIRED'});
  }finally{
    await client?.end().catch(()=>{});
    if(work?.interrupted)add('execution.interrupted','preflight','BLOCKED',{reason:'EXECUTION_INTERRUPTED'});
    report.cleanup=work?await work.destroy()?'DESTROYED':'BLOCKED':'NOT_CREATED';
    if(report.cleanup==='BLOCKED')add('cleanup','preflight','BLOCKED',{reason:'OWNED_RUNTIME_NOT_DESTROYED'});
    report.finishedAt=new Date().toISOString();save();
  }
  return report;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const args=process.argv.slice(2),value=f=>args.includes(f)?args[args.indexOf(f)+1]:undefined;
  try{
    if(args.length%2||args.some((a,i)=>i%2===0&&!['--source','--base','--out','--retry'].includes(a)))throw Error('Invalid arguments');
    const report=await disposable({source:value('--source'),base:value('--base'),out:value('--out'),retry:value('--retry')});
    process.stdout.write(JSON.stringify({...report.summary,cleanup:report.cleanup})+'\n');process.exitCode=report.summary.automationComplete?0:1;
  }catch(error){process.stderr.write(error.message==='NODE_24_OR_NEWER_REQUIRED'?'BLOCKED: NODE_24_OR_NEWER_REQUIRED\n':'BLOCKED: invalid source or isolated prerequisite; no sensitive output.\n');process.exitCode=2;}
}

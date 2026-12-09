// Linux-only owned-run cleanup. A private record is not a general process manager.
import {spawn,execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,lstatSync,readFileSync,writeFileSync,renameSync,rmSync,existsSync,readdirSync,realpathSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const uid=process.getuid?.(),registry=`/tmp/steamfoot-qa-${uid}`;
const ownDirectory=path=>{try{const s=lstatSync(path);return s.isDirectory()&&!s.isSymbolicLink()&&s.uid===uid&&(s.mode&0o777)===0o700&&realpathSync(path)===path;}catch{return false;}};
export function processStart(pid){try{return readFileSync(`/proc/${pid}/stat`,'utf8').split(') ')[1].split(' ')[19];}catch{return null;}}
function processOwned(pid,start){try{return Boolean(start)&&processStart(pid)===start&&lstatSync(`/proc/${pid}`).uid===uid;}catch{return false;}}
function childOwned(r,child){try{return processOwned(child.pid,child.start)&&realpathSync(`/proc/${child.pid}/cwd`).startsWith(r.path+'/');}catch{return false;}}
function readRecord(path){
  if(!new RegExp(`^${registry}/run-[A-Za-z0-9]+$`).test(path)||!ownDirectory(registry)||!ownDirectory(path))throw Error('Unowned runtime');
  const file=join(path,'owner.json'),stat=lstatSync(file);
  if(stat.isSymbolicLink()||stat.uid!==uid||(stat.mode&0o777)!==0o600)throw Error('Unowned record');
  const r=JSON.parse(readFileSync(file,'utf8'));
  if(r.uid!==uid||r.path!==path||!Array.isArray(r.children)||!r.pgBin?.startsWith('/'))throw Error('Invalid owner');
  return r;
}
function storeRecord(record){const file=join(record.path,'owner.json');writeFileSync(file+'.tmp',JSON.stringify(record),{mode:0o600});renameSync(file+'.tmp',file);}
export function cleanEnvironment(home, source=process.env){
  return {...Object.fromEntries(['PATH','LD_LIBRARY_PATH','SSL_CERT_FILE','NODE_EXTRA_CA_CERTS'].flatMap(k=>source[k]?[[k,source[k]]]:[])),HOME:home,TMPDIR:join(dirname(home),'tmp'),XDG_CONFIG_HOME:join(home,'.config'),XDG_CACHE_HOME:join(home,'.cache'),NODE_ENV:'test',TZ:'UTC',NEXT_TELEMETRY_DISABLED:'1'};
}
export async function cleanupOwned(path){
  if(!existsSync(path))return true;
  let r;try{r=readRecord(path);}catch{return false;}
  for(const child of r.children)if(childOwned(r,child))try{process.kill(-child.pid,'SIGTERM');}catch{}
  const deadline=Date.now()+1500;
  while(r.children.some(c=>childOwned(r,c))&&Date.now()<deadline)await new Promise(ok=>setTimeout(ok,50));
  for(const child of r.children)if(childOwned(r,child))try{process.kill(-child.pid,'SIGKILL');}catch{}
  const data=join(path,'pg'),ctl=join(r.pgBin,'pg_ctl'),env=cleanEnvironment(join(path,'home'));
  if(existsSync(join(data,'postmaster.pid'))){
    let pid;try{pid=Number(readFileSync(join(data,'postmaster.pid'),'utf8').split('\n')[0]);}catch{return false;}
    if(processStart(pid)){
      try{if(lstatSync(`/proc/${pid}`).uid!==uid||!realpathSync(`/proc/${pid}/exe`).endsWith('/postgres')||!readFileSync(`/proc/${pid}/cmdline`,'utf8').split('\0').includes(data))return false;
        execFileSync(ctl,['-D',data,'-m','immediate','-w','-t','5','stop'],{env,stdio:'ignore',timeout:10000});
      }catch{return false;}
    }
  }
  try{execFileSync(ctl,['-D',data,'status'],{env,stdio:'ignore',timeout:3000});return false;}catch{}
  try{rmSync(path,{recursive:true,force:true});return true;}catch{return false;}
}
export async function reapStaleRuns(){
  if(!existsSync(registry))return;
  if(!ownDirectory(registry))throw Error('Unowned registry');
  for(const name of readdirSync(registry).filter(n=>/^run-[A-Za-z0-9]+$/.test(n))){
    const path=join(registry,name);let r;try{r=readRecord(path);}catch{continue;}
    if(!processOwned(r.pid,r.start)&&!await cleanupOwned(path))throw Error('Stale owned runtime cleanup blocked');
  }
}
export function assertIsolatedEnvironment(){if(['NODE_ENV','VERCEL_ENV','ENVIRONMENT'].some(k=>process.env[k]==='production')||process.env.VERCEL)throw Error('Production execution forbidden');}
export async function createOwnedRun(pgBin){
  assertIsolatedEnvironment();
  if(process.platform!=='linux'||uid===undefined)throw Error('Linux runtime required');
  mkdirSync(registry,{recursive:true,mode:0o700});await reapStaleRuns();
  const path=mkdtempSync(join(registry,'run-'));
  for(const name of ['home','tmp','socket','app'])mkdirSync(join(path,name),{mode:0o700});
  const record={uid,path,pid:process.pid,start:processStart(process.pid),pgBin:resolve(pgBin),children:[]};storeRecord(record);
  const env=cleanEnvironment(join(path,'home'));env.QA_OWNED_PG_SOCKET=join(path,'socket');
  let watcher;
  try{
    watcher=spawn(process.execPath,[fileURLToPath(import.meta.url),'--watch',path],{env,stdio:['ignore','ignore','ignore','ipc']});
    await new Promise((ok,no)=>{
      const timer=setTimeout(()=>no(Error('Watchdog unavailable')),5000);
      watcher.once('error',()=>{clearTimeout(timer);no(Error('Watchdog unavailable'));});
      watcher.once('exit',()=>{clearTimeout(timer);no(Error('Watchdog exited'));});
      watcher.once('message',message=>{clearTimeout(timer);message==='ready'?ok():no(Error('Watchdog handshake failed'));});
    });
    watcher.unref();watcher.channel.unref();
  }catch{watcher?.kill();await cleanupOwned(path);throw Error('Owned watchdog unavailable');}
  let interrupted=false;
  const interrupt=()=>{interrupted=true;for(const c of record.children)if(childOwned(record,c))try{process.kill(-c.pid,'SIGTERM');}catch{}};
  process.once('SIGTERM',interrupt);process.once('SIGINT',interrupt);
  async function command(program,args,extra={}){
    if(interrupted)return 130;
    return new Promise(ok=>{
      const child=spawn(program,args,{cwd:join(path,'app'),env,stdio:extra.stdio||'ignore',detached:true});
      const item={pid:child.pid,start:processStart(child.pid)};if(item.pid&&item.start){record.children.push(item);storeRecord(record);}
      const timer=setTimeout(()=>{if(childOwned(record,item))try{process.kill(-item.pid,'SIGKILL');}catch{}},300000);
      const done=code=>{clearTimeout(timer);record.children=record.children.filter(c=>c!==item);if(existsSync(path))storeRecord(record);ok(code??1);};
      child.once('error',()=>done(1));child.once('exit',done);
    });
  }
  return {path,env,command,get interrupted(){return interrupted;},async destroy(){
    interrupt();const cleaned=await cleanupOwned(path);process.removeListener('SIGTERM',interrupt);process.removeListener('SIGINT',interrupt);
    if(watcher.connected)watcher.send('done',()=>{if(watcher.connected)watcher.disconnect();});return cleaned;
  }};
}
if(process.argv[2]==='--watch'&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  process.once('message',()=>process.exit(0));
  process.once('disconnect',async()=>{await cleanupOwned(process.argv[3]);process.exit(0);});
  if(process.connected)process.send('ready',()=>{});else{await cleanupOwned(process.argv[3]);process.exit(0);}
}

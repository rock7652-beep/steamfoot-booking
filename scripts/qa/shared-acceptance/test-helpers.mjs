import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {cleanEnvironment} from './owned-run.mjs';
export async function eventually(check){const end=Date.now()+10000;while(!check()&&Date.now()<end)await new Promise(ok=>setTimeout(ok,50));assert.ok(check());}
export async function killedOwner(code,signal='SIGKILL'){
 const child=spawn(process.execPath,['--input-type=module','-e',"process.once('disconnect',()=>process.exit(130));process.channel?.unref();"+code],{env:cleanEnvironment('/tmp'),stdio:['ignore','pipe','ignore','ipc']});
 let data='';const ready=new Promise((ok,no)=>{child.stdout.on('data',chunk=>{data+=chunk;if(data.includes('\n'))ok(JSON.parse(data.split('\n')[0]));});child.once('exit',()=>no(Error('Owner exited before readiness')));});
 const timer=setTimeout(()=>child.kill('SIGKILL'),45000);try{const r=await ready;const exited=once(child,'exit');child.kill(signal);const [exitCode]=await exited;r.exitCode=exitCode;await eventually(()=>!existsSync(r.path));return r;}finally{clearTimeout(timer);if(child.exitCode===null)child.kill('SIGKILL');}
}

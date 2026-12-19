// Isolated component preview only. Uses real React/CSS/components, synthetic
// HTTP responses, local Chromium, and no signed-in sessions or external egress.
import { build } from 'esbuild';
import { compile } from '@tailwindcss/node';
import { chromium, expect } from 'playwright/test';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const root = process.cwd(), output = resolve('docs/verification/messenger-onboarding-20261211');
const scratch = await mkdtemp(join(tmpdir(), 'messenger-ui-'));
const sources = ['src/app/(dashboard)/dashboard/settings/ai-butler/messenger-connection-row.tsx','src/components/admin/reminder-settings-list.tsx','src/components/admin/reminder-settings-list.module.css','src/app/globals.css'];
const sourceText = (await Promise.all(sources.map(p => readFile(resolve(p), 'utf8')))).join('\n');
const candidates = [...new Set(sourceText.match(/[a-zA-Z0-9_@!:[\]./%-]+/g))];
const tw = await compile(await readFile(resolve('src/app/globals.css'), 'utf8'), { base: resolve('src/app'), onDependency() {} });
await mkdir(output, { recursive: true });
const entry = `import React from 'react'; import {createRoot} from 'react-dom/client';
import {MessengerConnectionRow} from ${JSON.stringify(resolve(sources[0]))};
import {ReminderSettingsList} from ${JSON.stringify(resolve(sources[1]))};
const mode=new URLSearchParams(location.search).get('mode');
const initial=mode==='long'?{accountId:'synthetic-page',accountName:'測試門市與粉專名稱'.repeat(14),enabled:false,verified:false,revision:'r1'}:null;
createRoot(document.getElementById('root')).render(<main data-dashboard-content style={{width:'100%',maxWidth:900,margin:'auto',padding:16}}><ReminderSettingsList><MessengerConnectionRow key="synthetic-store" storeId="synthetic-store" initial={initial} ready={mode!=='locked'}/></ReminderSettingsList></main>);`;
await build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,format:'iife',jsx:'automatic',minify:true,define:{'process.env.NODE_ENV':'"production"'},outfile:join(scratch,'app.js'),plugins:[{name:'preview-navigation',setup(b){
 b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'stub'}));
 b.onResolve({filter:/^@\/components\/dashboard-link$/},()=>({path:'dashboard',namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:path==='navigation'?'export const useRouter=()=>({push(){}});':'export const resolveDashboardHref=(href)=>href;',loader:'js'}));
}}],tsconfig:resolve('tsconfig.json')});
const css=tw.build(candidates)+'\n'+await readFile(join(scratch,'app.css'),'utf8');
if(process.argv.includes('--export')) {
 const destination=join(output,'static-preview');await mkdir(destination,{recursive:true});
 const fixture=`(()=>{let connection=new URLSearchParams(location.search).get('mode')==='long'?{accountId:'synthetic-page',accountName:'測試門市與粉專名稱'.repeat(14),enabled:false,verified:false,revision:'r1'}:null;let fault=new URLSearchParams(location.search).has('fault');window.fetch=async(url,init)=>{if(url!=='/api/store-channels/messenger')throw Error('此隔離預覽不允許外部連線');const data=JSON.parse(init.body);if(fault){fault=false;return Response.json({error:'合成斷線情境：請重試。'.repeat(5)},{status:503});}if(data.action==='authorize'){const target=new URL(location.href);target.searchParams.set('mode','authorized');return Response.json({url:target.toString()});}if(data.action==='pages')return Response.json({pages:[{id:'synthetic-page',name:'合成測試粉專'}]});if(data.action==='connect')connection={accountId:'synthetic-page',accountName:'合成測試粉專',enabled:false,verified:false,revision:'r1'};if(data.action==='test')return Response.json({connection,code:'STEAMFOOT-'+'a'.repeat(24)});if(data.action==='status'&&connection)connection={...connection,verified:true};if(data.action==='enable')connection={...connection,enabled:true,revision:'r2'};if(data.action==='disable')connection={...connection,enabled:false,revision:'r3'};return Response.json({connection});};})();`;
 const html='<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Messenger 自助開通・隔離畫面驗收</title><link rel="stylesheet" href="/app.css"><body><aside style="padding:12px;background:#fff6df;color:#594918;font:16px/1.5 sans-serif">隔離畫面預覽：僅使用合成資料及模擬 API，未連線 Meta，不能代表正式授權或收發成功。</aside><div id="root"></div><script>'+fixture+'</script><script src="/app.js"></script></body></html>';
 await writeFile(join(destination,'index.html'),html);await writeFile(join(destination,'app.js'),await readFile(join(scratch,'app.js')));await writeFile(join(destination,'app.css'),css);
 await writeFile(join(destination,'vercel.json'),JSON.stringify({version:2,builds:[{src:'index.html',use:'@vercel/static'},{src:'app.js',use:'@vercel/static'},{src:'app.css',use:'@vercel/static'}],headers:[{source:'/(.*)',headers:[{key:'X-Robots-Tag',value:'noindex, nofollow'},{key:'Content-Security-Policy',value:"default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'"}]}]}));
 await rm(scratch,{recursive:true,force:true});console.log(JSON.stringify({destination,files:['index.html','app.js','app.css','vercel.json']}));process.exit(0);
}
let connection=null, nextError=false;
const server=createServer(async(req,res)=>{
 if(req.url==='/app.js'){res.setHeader('content-type','text/javascript');return res.end(await readFile(join(scratch,'app.js')));}
 if(req.url==='/app.css'){res.setHeader('content-type','text/css');return res.end(css);}
 if(req.url==='/api/store-channels/messenger'){
  const chunks=[];for await(const c of req)chunks.push(c);const data=JSON.parse(Buffer.concat(chunks));res.setHeader('content-type','application/json');
  if(nextError){nextError=false;res.statusCode=503;return res.end(JSON.stringify({error:'暫時無法連線，請重試。'.repeat(8)}));}
  if(data.action==='pages')return res.end(JSON.stringify({pages:[{id:'synthetic-page',name:'合成測試粉專'}]}));
  if(data.action==='connect')connection={accountId:'synthetic-page',accountName:'合成測試粉專',enabled:false,verified:false,revision:'r1'};
  if(data.action==='test')return res.end(JSON.stringify({connection,code:'STEAMFOOT-'+'a'.repeat(24)}));
  if(data.action==='status'&&connection)connection={...connection,verified:true};
  if(data.action==='enable')connection={...connection,enabled:true,revision:'r2'};
  if(data.action==='disable')connection={...connection,enabled:false,revision:'r3'};
  return res.end(JSON.stringify({connection}));
 }
 res.setHeader('content-type','text/html');res.end('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script src="/app.js"></script></body></html>');
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=`http://127.0.0.1:${server.address().port}`;
const report={level:'isolated-component-browser-preview',realMeta:false,realDevice:false,productionData:false,sourceHashes:Object.fromEntries(await Promise.all(sources.map(async p=>[p,createHash('sha256').update(await readFile(p)).digest('hex')]))),results:[]};
let browser;
try{
 if(process.argv.includes('--serve')) { console.log(JSON.stringify({origin,mode:'isolated-component-preview'})); await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);}); process.exitCode=0; } else {
 browser=await chromium.launch({executablePath:process.env.MESSENGER_QA_CHROMIUM||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 const page=await browser.newPage();
 await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 for(const [width,height]of[[1366,900],[1920,1080],[1024,768],[768,1024],[390,844],[360,800]]){
  await page.setViewportSize({width,height});await page.goto(origin+'/?mode=long');
  await page.locator('details[aria-label="Facebook Messenger"] > summary').click();
  await expect(page.getByRole('button',{name:'開始收發測試'})).toBeVisible();
  const layout=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,buttons:[...document.querySelectorAll('button')].map(b=>({height:b.getBoundingClientRect().height,width:b.getBoundingClientRect().width,right:b.getBoundingClientRect().right}))}));
  if(layout.scrollWidth>width||layout.buttons.some(b=>b.height<44||b.right>width))throw Error('RWD overflow or unreachable controls: '+JSON.stringify(layout));
  await page.screenshot({path:join(output,`component-${width}x${height}.png`),fullPage:true});
  report.results.push({id:`rwd-${width}x${height}`,status:'PASS',...layout});
 }
 await page.goto(origin+'/?mode=locked');await page.locator('details[aria-label="Facebook Messenger"] > summary').click();await expect(page.getByRole('button',{name:'授權 Facebook 粉專'})).toBeDisabled();
 report.results.push({id:'configuration-missing-disabled',status:'PASS'});
 connection=null;await page.goto(origin);await page.locator('details[aria-label="Facebook Messenger"] > summary').click();
 nextError=true;await page.getByRole('button',{name:'選擇已授權粉專'}).click();await expect(page.getByRole('alert')).toBeVisible();
 await page.getByRole('button',{name:'選擇已授權粉專'}).click();await page.getByRole('button',{name:'合成測試粉專',exact:true}).click();
 await expect(page.getByRole('button',{name:'開啟 Messenger',exact:true})).toBeDisabled();await page.getByRole('button',{name:'開始收發測試'}).click();
 await expect(page.getByText('STEAMFOOT-'+'a'.repeat(24),{exact:true})).toBeVisible();
 await page.setViewportSize({width:1024,height:768});await expect(page.getByText('STEAMFOOT-'+'a'.repeat(24),{exact:true})).toBeVisible();
 await page.locator('details[aria-label="Facebook Messenger"] > summary').click();await page.locator('details[aria-label="Facebook Messenger"] > summary').click();await expect(page.getByText('STEAMFOOT-'+'a'.repeat(24),{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'確認測試結果'}).click();await expect(page.getByRole('button',{name:'開啟 Messenger',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'開啟 Messenger',exact:true}).click();await expect(page.getByRole('button',{name:'停用 Messenger'})).toBeVisible();
 page.once('dialog',d=>d.dismiss());await page.getByRole('button',{name:'停用 Messenger'}).click();await expect(page.getByRole('button',{name:'停用 Messenger'})).toBeVisible();
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'停用 Messenger'}).click();await expect(page.getByRole('button',{name:'開啟 Messenger',exact:true})).toBeVisible();
 if(errors.length)throw Error('Browser errors: '+errors.join('; '));
 report.results.push({id:'error-retry-select-test-resize-collapse-verify-enable-cancel-disable',status:'PASS'});
 console.log(JSON.stringify({passed:report.results.length,level:report.level}));
 }
}catch(e){const missingBrowser=/executable.*doesn.t exist|chromium.*not found|exec:.*not found/i.test(e.message);report.results.push({id:'browser-preview',status:missingBrowser?'BLOCKED':'FAIL',reason:missingBrowser?'Chromium launcher exists but its executable is missing. Provide MESSENGER_QA_CHROMIUM pointing to an installed browser.':e.message});throw e;}
finally{await writeFile(join(output,'component-browser-report.json'),JSON.stringify(report,null,2)+'\n');if(browser)await browser.close();await new Promise(r=>server.close(r));await rm(scratch,{recursive:true,force:true});}

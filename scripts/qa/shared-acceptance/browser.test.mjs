// HTTP contracts for helper mechanics only, never product authentication evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,mkdirSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {cleanEnvironment} from './owned-run.mjs';
import {nativeLogin,failureScreenshot} from './browser.mjs';
test('real Chromium native login helpers enforce role and origin, without session artifacts',async t=>{
 let rejectProvider=false;
 const server=createServer((req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  if(path==='/api/auth/session'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({user:req.headers.cookie?.includes('contract=1')?{id:'member',role:'CUSTOMER',storeId:'store',customerId:'customer'}:null}));}
  if(path==='/api/auth/csrf'){res.setHeader('Set-Cookie','csrf=canary; HttpOnly; SameSite=Strict; Path=/');res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({csrfToken:'canary'}));}
  if(path==='/api/auth/callback/customer-phone'&&req.method==='POST'){let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{const form=new URLSearchParams(body);if(rejectProvider||form.get('csrfToken')!=='canary'||!req.headers.cookie?.includes('csrf=canary')||form.get('storeId')!=='store'){res.statusCode=403;return res.end('denied');}res.setHeader('Set-Cookie','contract=1; HttpOnly; SameSite=Strict; Path=/');res.end('ok');});return;}
  if(req.method==='POST'){res.setHeader('Set-Cookie','contract=1; HttpOnly; SameSite=Strict; Path=/');return res.end('ok');}
  res.setHeader('Content-Type','text/html; charset=utf-8');if(path==='/phone-login')return res.end(`<form method="post"><input type="tel"><button type="button" id="next">下一步</button><span id="step"></span></form><script>document.querySelector("#next").onclick=()=>{document.querySelector("#step").innerHTML='<input name="password" type="password"><button>登入</button>';document.querySelector("#next").remove();}</script>`);res.end('<form method="post"><input name="email"><input name="password" type="password"><button>登入</button></form><section id="evidence"><input value="canary"><p>fixture</p></section>');
 });
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const origin=`http://127.0.0.1:${server.address().port}`;
 const out=mkdtempSync(join(tmpdir(),'qa-browser-'));mkdirSync(join(out,'home'));mkdirSync(join(out,'tmp'));
 const browser=await chromium.launch({headless:true,env:cleanEnvironment(join(out,'home')),executablePath:process.env.QA_CHROMIUM_PATH||'/usr/bin/chromium',args:['--disable-dev-shm-usage']});
 const identity={userId:'member',role:'CUSTOMER',storeId:'store',customerId:'customer',login:{kind:'email',path:'/login',identifierEnv:'QA_ID',passwordEnv:'QA_PASSWORD'}},env={QA_ID:'canary',QA_PASSWORD:'canary'};
 let active;
 try{
  await t.test('nonlocal login origins are rejected before any authentication',async()=>{let opened=false;await assert.rejects(nativeLogin({newContext(){opened=true;throw Error('Unexpected browser creation');}},{target:{origin:'https://production.example.invalid'}},identity,env));assert.equal(opened,false);});
  await t.test('native form session stays in its own context',async()=>{active=await nativeLogin(browser,{target:{origin}},identity,env);assert.ok(active.page);});
  await t.test('native phone form supports its two-step flow',async()=>{const phone=await nativeLogin(browser,{target:{origin}},{...identity,login:{...identity.login,kind:'phone',path:'/phone-login'}},env);await phone.context.close();});
  await t.test('role mismatch fails closed',async()=>{await assert.rejects(nativeLogin(browser,{target:{origin}},{...identity,role:'OWNER'},env));});
  await t.test('native phone provider uses CSRF without importing a cookie',async()=>{const phone=await nativeLogin(browser,{target:{origin}},{...identity,login:{...identity.login,kind:'phone-provider'}},env);await phone.context.close();rejectProvider=true;await assert.rejects(nativeLogin(browser,{target:{origin}},{...identity,login:{...identity.login,kind:'phone-provider'}},env));rejectProvider=false;});
  await t.test('only reviewed non-login components can be masked screenshots',async()=>{
   await active.page.goto(origin+'/login');assert.equal(await failureScreenshot(active.page,{path:'/login',evidenceSelector:'#evidence'},join(out,'login.png')),false);assert.equal(existsSync(join(out,'login.png')),false);
   await active.page.goto(origin+'/plans');assert.equal(await failureScreenshot(active.page,{path:'/plans',evidenceSelector:'#evidence'},join(out,'component.png')),true);
   assert.equal(await active.page.evaluate(()=>fetch('https://example.invalid').then(()=>false).catch(()=>true)),true);
  });
 }finally{await browser.close();await new Promise(ok=>server.close(ok));rmSync(out,{recursive:true,force:true});}
});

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
 const server=createServer((req,res)=>{
  const path=new URL(req.url,'http://localhost').pathname;
  if(path==='/api/auth/session'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({user:req.headers.cookie?.includes('contract=1')?{id:'member',role:'CUSTOMER',storeId:'store',customerId:'customer'}:null}));}
  if(path==='/api/auth/csrf'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({csrfToken:'canary'}));}
  if(req.method==='POST'){res.setHeader('Set-Cookie','contract=1; HttpOnly; SameSite=Strict; Path=/');return res.end('ok');}
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<form method="post"><input name="email"><input name="password" type="password"><button>登入</button></form><section id="evidence"><input value="canary"><p>fixture</p></section>');
 });
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));const origin=`http://127.0.0.1:${server.address().port}`;
 const out=mkdtempSync(join(tmpdir(),'qa-browser-'));mkdirSync(join(out,'home'));mkdirSync(join(out,'tmp'));
 const browser=await chromium.launch({headless:true,env:cleanEnvironment(join(out,'home')),executablePath:process.env.QA_CHROMIUM_PATH||'/usr/bin/chromium',args:['--disable-dev-shm-usage']});
 const identity={userId:'member',role:'CUSTOMER',storeId:'store',customerId:'customer',login:{kind:'email',path:'/login',identifierEnv:'QA_ID',passwordEnv:'QA_PASSWORD'}},env={QA_ID:'canary',QA_PASSWORD:'canary'};
 let active;
 try{
  await t.test('native form session stays in its own context',async()=>{active=await nativeLogin(browser,{target:{origin}},identity,env);assert.ok(active.page);});
  await t.test('role mismatch fails closed',async()=>{await assert.rejects(nativeLogin(browser,{target:{origin}},{...identity,role:'OWNER'},env));});
  await t.test('native phone provider uses CSRF without importing a cookie',async()=>{const phone=await nativeLogin(browser,{target:{origin}},{...identity,login:{...identity.login,kind:'phone-provider'}},env);await phone.context.close();});
  await t.test('only reviewed non-login components can be masked screenshots',async()=>{
   await active.page.goto(origin+'/login');assert.equal(await failureScreenshot(active.page,{path:'/login',evidenceSelector:'#evidence'},join(out,'login.png')),false);assert.equal(existsSync(join(out,'login.png')),false);
   await active.page.goto(origin+'/plans');assert.equal(await failureScreenshot(active.page,{path:'/plans',evidenceSelector:'#evidence'},join(out,'component.png')),true);
   assert.equal(await active.page.evaluate(()=>fetch('https://example.invalid').then(()=>false).catch(()=>true)),true);
  });
 }finally{await browser.close();await new Promise(ok=>server.close(ok));rmSync(out,{recursive:true,force:true});}
});

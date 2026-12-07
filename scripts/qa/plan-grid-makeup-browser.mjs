// Actual shared React components with synthetic read payloads. No login, DB,
// API interception of the real application, or transaction/notification calls.
import {build} from 'esbuild';
import {createRequire} from 'node:module';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const out=path.resolve(process.env.QA_OUTPUT??'/tmp/plan-grid-makeup-preview');mkdirSync(out,{recursive:true});
await build({entryPoints:['scripts/qa/plan-grid-makeup-fixture.tsx'],bundle:true,format:'iife',jsx:'automatic',outfile:path.join(out,'fixture.js'),define:{'process.env.NODE_ENV':'"development"'},alias:{'@':path.resolve('src')}});
const componentCss=readFileSync(path.join(out,'fixture.css'),'utf8');
const css=await postcss([tailwind()]).process(readFileSync('src/app/globals.css','utf8'),{from:path.resolve('src/app/globals.css')});
// Load the real portal rules last: its generic button styles previously hid
// the shared grid's yellow/green utility colors on member pages.
writeFileSync(path.join(out,'fixture.css'),css.css+'\n'+componentCss+'\n'+readFileSync('src/app/(customer)/book/course-portal.css','utf8'));
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const results=[];
try{for(const [width,height] of [[1920,1080],[1366,900],[1024,768],[768,1024],[390,844],[360,740]]){
 const page=await browser.newPage({viewport:{width,height}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-Hant"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>'}):r.abort());
 await page.goto('https://synthetic.invalid/');await page.addStyleTag({path:path.join(out,'fixture.css')});await page.addScriptTag({path:path.join(out,'fixture.js')});
 await page.locator('[data-module="steam"] [data-makeup-state="SCHEDULED"]').waitFor();
 for(const family of ['steam','sports','music','beauty']){
   const section=page.locator(`[data-module="${family}"]`),slot=section.locator('[data-usage-kind="NO_SHOW"]');
   assert.equal(await section.locator('[data-lesson-slot]').count(),10);
   assert.equal(await section.locator('[data-completed="true"]').count(),3);
   if(family==='beauty'){assert.equal(await slot.textContent(),'07/07未出席');continue;}
   assert.equal(await slot.textContent(),'07/07已排補');
   assert.equal(await slot.locator('button').evaluate(el=>{const reference=document.createElement('span');reference.style.backgroundColor='var(--color-amber-50)';document.body.append(reference);const expected=getComputedStyle(reference).backgroundColor;reference.remove();return getComputedStyle(el).backgroundColor===expected;}),true);
   await slot.locator('button').click();assert.match(await section.getByRole('status').innerText(),/原預約 2026-07-07[\s\S]*補課 2026-07-14[\s\S]*已排補/);
   assert.ok((await slot.locator('button').boundingBox()).height>=44);
 }
 await page.evaluate(()=>window.__qaSetMakeup('COMPLETED'));
 await page.locator('[data-module="steam"] [data-makeup-state="COMPLETED"]').waitFor();
 for(const family of ['steam','sports','music']){
   const section=page.locator(`[data-module="${family}"]`),slot=section.locator('[data-usage-kind="NO_SHOW"]');
   assert.equal(await slot.textContent(),'07/07已補課');
   assert.equal(await slot.locator('button').evaluate(el=>{const reference=document.createElement('span');reference.style.backgroundColor='var(--color-green-50)';document.body.append(reference);const expected=getComputedStyle(reference).backgroundColor;reference.remove();return getComputedStyle(el).backgroundColor===expected;}),true);
   assert.match(await section.getByRole('status').innerText(),/已補課/);
   assert.equal(await section.locator('[data-lesson-slot]').count(),10);
 }
 await page.screenshot({path:path.join(out,`completed-${width}.png`),fullPage:true});
 await page.evaluate(()=>window.__qaSetMakeup(undefined));
 await page.waitForFunction(()=>document.querySelector('[data-module="steam"] [data-usage-kind="NO_SHOW"]').textContent==='07/07未到');
 assert.match(await page.locator('[data-module="music"] [role="status"]').innerText(),/曠課[\s\S]*曠課/);
 assert.equal(await page.locator('[data-narrow]').evaluate(el=>el.scrollWidth>el.clientWidth+1),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 // Keyboard selection remains usable after the state changes.
 const button=page.locator('[data-narrow] button');await button.focus();await page.keyboard.press('Enter');
 assert.match(await page.locator('[data-narrow] [role="status"]').innerText(),/已補課/);
 assert.deepEqual(errors,[]);results.push({width,height,modules:4,slotsUnchanged:true,statesAndDetails:true,narrowContainer:280,errors});await page.close();
}writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(results));}finally{await browser.close();}

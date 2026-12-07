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
 const groupCases=[
   ['UNARRANGED'],['SCHEDULED'],['COMPLETED'],
   ['UNARRANGED','UNARRANGED'],['UNARRANGED','SCHEDULED'],['UNARRANGED','COMPLETED'],
   ['COMPLETED','SCHEDULED'],['SCHEDULED','SCHEDULED'],['COMPLETED','COMPLETED'],
   ['COMPLETED','SCHEDULED','UNARRANGED'],['COMPLETED','SCHEDULED','SCHEDULED','UNARRANGED'],
   ['COMPLETED','COMPLETED','COMPLETED'],['CANCELLED','UNARRANGED'],
   ['SCHEDULED','UNARRANGED'],['COMPLETED','UNARRANGED'],['NO_SHOW','UNARRANGED'],
   ['COMPLETED','SCHEDULED','NO_SHOW','UNARRANGED'],
 ];
 for(const outcomes of groupCases){
   await page.evaluate(value=>window.__qaSetGroup(value),outcomes);
   const completed=outcomes.filter(s=>s==='COMPLETED').length,scheduled=outcomes.filter(s=>s==='SCHEDULED').length;
   await page.waitForFunction(({total,completed,scheduled})=>{
     const section=document.querySelector('[data-group="steam"]');
     return section.querySelectorAll('[data-usage-kind]').length===total&&section.querySelectorAll('[data-makeup-state="COMPLETED"]').length===completed&&section.querySelectorAll('[data-makeup-state="SCHEDULED"]').length===scheduled;
   },{total:outcomes.length,completed,scheduled});
   for(const family of ['steam','portal']){
     const section=page.locator(`[data-group="${family}"]`),slots=section.locator('[data-usage-kind]');
     assert.equal(await section.locator('[data-lesson-slot]').count(),22);
     assert.equal(await section.locator('[data-completed="true"]').count(),outcomes.length);
     for(let i=0;i<outcomes.length;i++){
       const label=i<completed?'已補課':i<completed+scheduled?'已排補':'未到',button=slots.nth(i).locator('button');
       assert.equal(await slots.nth(i).textContent(),'07/07'+label);
       const color=i<completed?'green':'amber';
       assert.equal(await button.evaluate((el,color)=>{const ref=document.createElement('span');ref.style.backgroundColor=`var(--color-${color}-50)`;document.body.append(ref);const expected=getComputedStyle(ref).backgroundColor;ref.remove();return getComputedStyle(el).backgroundColor===expected;},color),true);
       assert.ok((await button.boundingBox()).height>=44);
       await button.click();
       if(outcomes.length>1){
         const detail=await section.getByRole('status').innerText();
         assert.ok(detail.includes(`同筆預約共 ${outcomes.length} 堂 · 已排補 ${scheduled} 堂 · 已補課 ${completed} 堂 · 補課未到 ${outcomes.filter(s=>s==='NO_SHOW').length} 堂 · 未安排 ${outcomes.filter(s=>s==='UNARRANGED'||s==='CANCELLED').length} 堂`));
         if(completed+scheduled>0)assert.match(detail,/同筆預約補課紀錄：[\s\S]*補課 2026-07-14/);
       }
     }
     assert.doesNotMatch(await section.innerText(),/部分排補|部分已補/);
   }
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
   if(outcomes.join(',')==='COMPLETED,SCHEDULED,NO_SHOW,UNARRANGED')await page.screenshot({path:path.join(out,`group-mixed-${width}.png`),fullPage:true});
 }
 assert.deepEqual(errors,[]);results.push({width,height,modules:4,groupCases:groupCases.length,groupSurfaces:2,slotsUnchanged:true,statesAndDetails:true,narrowContainer:280,errors});await page.close();
}writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));console.log(JSON.stringify(results));}finally{await browser.close();}

// Isolated check of the LIFF login-confirmation screen: real form, stubbed LIFF/session/action, no network.
// Run: node scripts/qa/liff-login-confirm-browser.mjs [outDir]
import {createRequire as cr0} from 'node:module';const {build}=cr0(process.cwd()+'/package.json')('esbuild');

import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import path from 'node:path';
const root=process.cwd(), out=process.argv[2]??'/tmp/steamfoot-liff-login-confirm'; mkdirSync(out,{recursive:true});
const require=cr0(path.join(root,'package.json'));
const postcss=require('postcss'), tailwind=require('@tailwindcss/postcss'), {chromium}=require('playwright');
const stubs={
 'liff-client':'export class LiffInitError extends Error{};export async function initLiff(){return {isLoggedIn:()=>true,login(){}}};export const isInLineClient=()=>true;export const getIDToken=()=>"tok";export async function getProfile(){return {displayName:"合成會員",pictureUrl:null}};',
 'session':'export async function refreshLiffSession(){return {status:"need_onboarding",displayName:"合成會員"}};',
 'action':`export async function submitOnboarding(){return {status:"login_review_pending",referenceId:"REF123",verificationCode:"A1B2C3",confirmUrl:globalThis.__confirm?"https://line.me/R/oaMessage/%40synthetic/?"+encodeURIComponent("確認登入 A1B2C3"):undefined}};`,
 'nav':'const r={replace(){},push(){},refresh(){}};export const useRouter=()=>r;export const usePathname=()=>"/";export const useSearchParams=()=>new URLSearchParams();',
};
await build({entryPoints:[path.join(root,'scripts/qa/liff-login-confirm-fixture.tsx')],bundle:true,format:'iife',jsx:'automatic',outfile:path.join(out,'fixture.js'),nodePaths:[path.join(root,'node_modules')],alias:{'@':path.join(root,'src')},define:{'process.env.NODE_ENV':'"development"','process.env':'{}'},plugins:[{name:'stubs',setup(b){
 b.onResolve({filter:/^@\/lib\/liff\/client$/},()=>({path:'liff-client',namespace:'stub'}));
 b.onResolve({filter:/^@\/lib\/liff\/session-refresh$/},()=>({path:'session',namespace:'stub'}));
 b.onResolve({filter:/^\.\/actions$/},()=>({path:'action',namespace:'stub'}));
 b.onResolve({filter:/^next\/navigation$/},()=>({path:'nav',namespace:'stub'}));
 b.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:stubs[a.path],loader:'js'}));
}}]});
const css=await postcss([tailwind({base:root})]).process(readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
writeFileSync(path.join(out,'fixture.css'),css.css);
const browser=await chromium.launch(); const results=[];
try{
 for(const [width,height] of [[360,800],[390,844],[430,932]]) for(const confirm of [true,false]){
  const page=await browser.newPage({viewport:{width,height}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().isNavigationRequest()?r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>'}):r.abort());
  await page.goto('https://synthetic.invalid/');
  await page.evaluate(c=>{globalThis.__confirm=c},confirm);
  await page.addStyleTag({path:path.join(out,'fixture.css')});await page.addScriptTag({path:path.join(out,'fixture.js')});
  const phone=page.getByPlaceholder('0912 345 678');
  await phone.waitFor({timeout:5000});  await phone.fill('0968000000',{timeout:5000});
  await page.locator('button[type="submit"]').first().click();
  await page.getByText('A1B2C3').first().waitFor({timeout:5000});
  const btn=page.getByRole('link',{name:'用 LINE 傳送確認碼'});
  if(confirm){
   const href=await btn.getAttribute('href'); if(!href?.includes(encodeURIComponent('確認登入 A1B2C3')))throw Error('confirm link wrong '+href);
   const box=await btn.boundingBox(); if(!box||box.height<44)throw Error('button too small '+box?.height);
  } else if(await btn.count())throw Error('button shown without OA');
  if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))throw Error('Horizontal overflow');
  if(errors.length)throw Error(errors.join('\n'));
  await page.screenshot({path:path.join(out,`pending-${confirm?'confirm':'staff'}-${width}.png`),fullPage:true});
  results.push({width,confirm,status:'passed'}); await page.close();
 }
 writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2)); console.log(JSON.stringify(results));
}finally{await browser.close()}

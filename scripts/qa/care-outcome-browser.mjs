import {build} from 'esbuild';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const out=process.env.QA_OUTPUT||'/tmp/care-outcome-preview',root=process.cwd();mkdirSync(out,{recursive:true});
await build({entryPoints:['scripts/qa/care-outcome-fixture.tsx'],bundle:true,format:'iife',jsx:'automatic',outfile:out+'/app.js',alias:{'@':root+'/src'},loader:{'.css':'css'}});
const css=await postcss([tailwind()]).process(readFileSync('src/app/globals.css','utf8'),{from:root+'/src/app/globals.css'});
writeFileSync(out+'/style.css',css.css);
const executablePath=['/usr/bin/chromium','/opt/pw-browsers/chromium'].find(existsSync);
const browser=await chromium.launch({...(executablePath?{executablePath}:{}),args:['--no-sandbox']});
const results=[];
const variants=['large','shown','small','observing','error','report'];
for(const [width,height] of [[1366,900],[1024,768],[768,1024],[390,844]]){
 const page=await browser.newPage({viewport:{width,height}});
 await page.route('**/*',r=>{const p=new URL(r.request().url()).pathname;return r.fulfill({contentType:p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'text/html',body:p==='/app.js'?readFileSync(out+'/app.js'):p==='/style.css'?readFileSync(out+'/style.css'):'<html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/app.js"></script></html>'});});
 for(const v of variants){
  if(v==='report'&&width!==390)continue;
  await page.goto('http://fixture.local/?'+v);
  await page.waitForSelector('main');
  const check=await page.evaluate(()=>{const t=document.querySelector('table');const s=t?.parentElement;return{overflow:document.documentElement.scrollWidth>innerWidth,tableScroll:s?getComputedStyle(s).overflowX:null,text:document.querySelector('main').innerText}});
  if(check.overflow)throw Error(`${width} ${v} page overflow`);
  if(check.tableScroll&&check.tableScroll!=='auto')throw Error(`${width} ${v} table not contained`);
  const expect={large:['已滿 30 天 26 位','（69%）','合計（每人一次）','AI 服務承接','暫不比較'],shown:['只供參考，不代表關懷造成'],small:['樣本不足 20 位'],observing:['觀察中 9 位'],error:['暫時無法取得'],report:['關懷成果｜上週滿 30 天 8 位','前往會員綁定狀態']}[v];
  for(const e of expect)if(!check.text.includes(e))throw Error(`${width} ${v} missing ${e}`);
  if(v==='small'&&check.text.includes('%'))throw Error('small sample shows percent');
  await page.screenshot({path:`${out}/${width}-${v}.png`,fullPage:true});
  results.push({width,v,tableScroll:check.tableScroll});
 }
 await page.close();
}
writeFileSync(out+'/results.json',JSON.stringify(results,null,2));console.log(JSON.stringify(results));await browser.close();

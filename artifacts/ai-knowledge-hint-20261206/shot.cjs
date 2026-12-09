const {chromium}=require('playwright');
(async()=>{const b=await chromium.launch();const out=[];
for(const [name,w,h] of [['desktop',1366,768],['ipad-landscape',1180,820],['ipad-portrait',820,1180],['narrow',390,844]]){
 const p=await b.newPage({viewport:{width:w,height:h},deviceScaleFactor:1});const errs=[];p.on('pageerror',e=>errs.push(String(e)));p.on('console',m=>{if(m.type()==='error')errs.push(m.text())});
 await p.goto('http://127.0.0.1:5199/');await p.waitForSelector('[role=status]');
 const r=await p.evaluate(()=>{const s=document.querySelector('[role=status]');const b=s.getBoundingClientRect();const fs=getComputedStyle(s).fontSize;return {hints:[...s.children].map(c=>c.textContent),statusRight:Math.round(b.right),docScroll:document.documentElement.scrollWidth>window.innerWidth,fontSize:fs}});
 await p.screenshot({path:`${name}.png`,fullPage:true});out.push({name,w,h,...r,errors:errs});await p.close();}
require('fs').writeFileSync('results.json',JSON.stringify(out,null,1));console.log(JSON.stringify(out.map(o=>[o.name,o.statusRight,o.docScroll,o.fontSize,o.errors.length,o.hints.length])));await b.close();})();

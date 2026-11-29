import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
const require=createRequire(import.meta.url);
const {chromium}=require('/opt/codex/cua_node/lib/node_modules/playwright-core');
const root=process.cwd(),out='/tmp/steam-store-cutoff-preview';mkdirSync(out,{recursive:true});
await build({entryPoints:['scripts/qa/steam-store-cutoff-fixture.tsx'],bundle:true,format:'iife',jsx:'automatic',outfile:path.join(out,'fixture.js'),define:{'process.env.NODE_ENV':'"development"','process.env':'{}'},alias:{'@':path.join(root,'src')},plugins:[{name:'synthetic-navigation',setup(b){
 b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'qa'}));
 b.onLoad({filter:/.*/,namespace:'qa'},()=>({contents:`export const unstable_rethrow=()=>{};export const useRouter=()=>({refresh(){}});export const usePathname=()=>'/dashboard/settings';export const useSearchParams=()=>new URLSearchParams();`,loader:'js'}));
}}]});
const css=await postcss([tailwind()]).process(readFileSync('src/app/globals.css','utf8'),{from:path.join(root,'src/app/globals.css')});writeFileSync(path.join(out,'fixture.css'),css.css);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH??"/usr/bin/chromium",headless:true,args:['--no-sandbox']});const results=[];
try {
 for(const [width,height] of [[1366,900],[1920,1080],[768,1024],[1024,768],[360,800],[390,844]]){
  const customer=width<600,page=await browser.newPage({viewport:{width,height}}),errors=[];
  page.setDefaultTimeout(5000);page.on('pageerror',e=>{errors.push(e.message);console.log('pageerror',e.message);});
  await page.route('**/*',route=>{const request=route.request();if(request.url().includes('/dashboard/settings-save/steam-cutoff')){const body=request.postDataJSON();return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({success:true,storeId:body.expectedStoreId,data:{values:body.values,revision:String(body.values.minutes)}})});}if(request.isNavigationRequest())return route.fulfill({status:200,contentType:'text/html',body:'<html><body><div id="root"></div></body></html>'});return route.abort();});
  await page.goto('http://localhost/'+(customer?'#customer':''));
  await page.addStyleTag({path:path.join(out,'fixture.css')});await page.addScriptTag({path:path.join(out,'fixture.js')});
  if(customer){
   await page.getByRole('button',{name:/10:00/}).click();
   await page.getByText('此時段已截止預約，請選擇其他時段。',{exact:true}).waitFor();
   if(!await page.getByRole('button',{name:'確認預約',exact:true}).isDisabled())throw Error('Expired selection retained');
   await page.getByRole('button',{name:/11:00/}).click();
   if(await page.getByRole('button',{name:'確認預約',exact:true}).isDisabled())throw Error('Cannot select next slot');
  }else{
   await page.getByRole('button',{name:'修改',exact:true}).click().catch(async error=>{console.log('BODY',await page.locator('body').innerText());throw error;});
   await page.getByLabel('顧客預約截止時間',{exact:true}).fill('60');
   await page.getByRole('button',{name:'儲存',exact:true}).click();
   await page.getByText('開始前 60 分鐘',{exact:true}).waitFor();
   await page.getByText('已儲存 ✓',{exact:true}).waitFor();
   await page.getByRole('button',{name:'修改',exact:true}).click();
   await page.getByLabel('顧客預約截止時間',{exact:true}).fill('90');
   if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Expanded form overflow '+width);
   await page.screenshot({path:path.join(out,`settings-edit-${width}.png`),fullPage:true});
   await page.getByRole('button',{name:'取消',exact:true}).click();
   await page.getByText('開始前 60 分鐘',{exact:true}).waitFor();
   await page.getByRole('button',{name:'驗收店 B',exact:true}).click();
   await page.getByText('開始前 30 分鐘',{exact:true}).waitFor();
  }
  if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth))throw Error('Page overflow '+width);
  await page.screenshot({path:path.join(out,`${customer?'customer':'settings'}-${width}.png`),fullPage:true});
  if(errors.length)throw Error(errors.join('\n'));
  results.push({width,height,kind:customer?'customer-slot-picker':'settings-row',passed:true});await page.close();
 }
 writeFileSync(path.join(out,'results.json'),JSON.stringify({scope:'Synthetic transport, actual UI components; browser viewport simulation, not physical devices or logged-in business acceptance',results},null,2));console.log(JSON.stringify({out,results}));
}finally{await browser.close();}

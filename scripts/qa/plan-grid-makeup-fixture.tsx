import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {PlanUsageGrid} from '@/components/admin/plan-usage-grid';
import type {PlanUsageDate} from '@/lib/plan-usage-progress';
import {walletPlanProgress} from '@/lib/wallet-plan-progress';
import {steamDisplayFixture, type DisplayOutcome} from '@/__tests__/fixtures/steam-makeup-display';
const date='2026-07-07T02:00:00Z';
function App(){
  const [outcomes,setOutcomes]=useState<DisplayOutcome[]>(['UNARRANGED','SCHEDULED']);
  Object.assign(window,{__qaSetGroup:setOutcomes});
  const groupProgress=walletPlanProgress(steamDisplayFixture(outcomes).wallet);
  const [state,setState]=useState<'SCHEDULED'|'COMPLETED'|undefined>('SCHEDULED');
  Object.assign(window,{__qaSetMakeup:setState});
  return <main className="mx-auto max-w-5xl p-4"><h1>合成資料・方案補課狀態元件驗收</h1>{['steam','sports','music','beauty'].map(family=>{
    const noShowLabel=family==='steam'?'未到':family==='music'?'曠課':'未出席';
    const rows:PlanUsageDate[]=[{id:'normal',date,customerName:'合成學員'},{id:'absent',date,usageKind:'NO_SHOW',customerName:'合成學員',...(family==='beauty'?{}:{makeup:{...(state?{state}:{}),records:[{id:'target',date:'2026-07-14T11:30:00Z',status:state??'NO_SHOW'}]}})},{id:'leave',date,usageKind:'LEAVE'}];
    return <section data-module={family} key={family} className={`${family==='sports'||family==='music'?'course-portal ':''}my-4 border p-3`}><h2>{family}</h2><PlanUsageGrid noShowLabel={noShowLabel} progress={{available:true,total:10,completed:rows,voided:[]}}/></section>;
  })}{['steam','portal'].map(family=><section data-group={family} key={family} className={`${family==='portal'?'course-portal ':''}my-4 border p-3`}><h2>合成多人補課 {family}</h2><PlanUsageGrid noShowLabel="未到" progress={groupProgress} unitLabel="堂"/></section>)}<div style={{width:280,maxWidth:'100%'}} data-narrow><PlanUsageGrid progress={{available:true,total:10,completed:[{id:'narrow',date,usageKind:'LEAVE',makeup:{state:'COMPLETED',records:[{id:'n',date:'2026-07-14T11:30:00Z',status:'COMPLETED'}]}}],voided:[]}}/></div></main>;
}
createRoot(document.getElementById('root')!).render(<App/>);

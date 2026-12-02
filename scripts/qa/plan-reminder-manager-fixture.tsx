// Synthetic Reminder Management fixture. No backend: saves run the shared computation in-browser.
import {createRoot} from 'react-dom/client';
import {useState} from 'react';
import {PlanReminderManager} from '../../src/components/admin/plan-reminder-manager';
import {ReminderSettingsList,ReminderSettingsScope} from '../../src/components/admin/reminder-settings-list';
import {syntheticPlanReminderStore} from './plan-reminder-synthetic';
import type {PlanReminderPlan} from '../../src/lib/plan-reminder-rules';
const params=new URLSearchParams(location.search);
const qaModule=(params.get('module')??'course') as 'course'|'music'|'beauty';
const size=Number(params.get('size')??77),mixed=params.get('mixed')==='1',readOnly=params.get('readOnly')==='1';
const kind=qaModule==='beauty'?'beauty' as const:'course' as const;
function plans():PlanReminderPlan[]{
  return Array.from({length:size},(_,i)=>({id:'plan'+i,name:(i%9===0?'超長名稱方案・平日早鳥個別課程搭配週末團體加強班 ':'方案 ')+String(i).padStart(4,'0'),
    unit:kind==='beauty'?'VISIT':mixed&&i%3===0?'POINT':'SESSION',isActive:i%11!==10,revision:i%5,
    rule:{balance:i%7===3?{enabled:true,threshold:mixed&&i%3===0?30:2}:{enabled:false,threshold:null},expiry:i%13===5?{enabled:true,days:[30,7]}:{enabled:kind==='course',days:[14,7]}}}));
}
function Page(){
  const [store]=useState(()=>syntheticPlanReminderStore(kind,plans()));
  return <main className="mx-auto max-w-5xl space-y-3 p-4">
    <h1 className="text-xl font-semibold">提醒管理（{qaModule}・{size} 項{mixed?'・混合單位':''}）</h1>
    <p className="text-sm text-earth-500">合成資料，不連線後端、不發送通知。</p>
    {Array.from({length:6},(_,i)=><p key={i} className="rounded-lg border border-earth-200 bg-white p-4 text-sm">其他提醒設定 {i+1}</p>)}
    <ReminderSettingsScope><ReminderSettingsList label="方案提醒">
      <PlanReminderManager module={kind} music={qaModule==='music'} readOnly={readOnly} workspace={store.initial} save={store.save} masterExpiryEnabled={kind==='course'?params.get('master')!=='off':undefined}/>
    </ReminderSettingsList></ReminderSettingsScope>
    {Array.from({length:8},(_,i)=><p key={i} className="rounded-lg border border-earth-200 bg-white p-4 text-sm">下方內容 {i+1}</p>)}
  </main>;
}
createRoot(document.getElementById('root')!).render(<Page/>);

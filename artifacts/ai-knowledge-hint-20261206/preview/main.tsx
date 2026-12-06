import React from 'react';
import {createRoot} from 'react-dom/client';
import '@/app/globals.css';
import {ReminderSettingRow,ReminderSettingsList,ReminderSettingsScope} from '@/components/admin/reminder-settings-list';
import {knowledgeConflicts,knowledgeConflictHint} from '@/lib/ai-butler-knowledge-conflicts';
// Isolated fixture: the real settings row and the real hint function; the 門市知識 row exactly as the workspace renders it.
const hints=knowledgeConflicts({policy:'10堂方案 NT$5,500，可分次使用。單次體驗 600 元。'} as never,[{name:'10堂方案',prices:[5990]},{name:'單次體驗',prices:[499]}]).map(knowledgeConflictHint);
function App(){return <div className="min-h-screen bg-earth-50 p-4"><div className="mx-auto max-w-3xl bg-white"><ReminderSettingsScope><ReminderSettingsList label="AI 數位管家設定">
 <ReminderSettingRow title="工作權限" description="查詢 5 項・店務操作 4 項" action="修改"><div/></ReminderSettingRow>
 <ReminderSettingRow title="門市知識" description={<>{'沿用門市營運資料・補充 1 項'}{hints.length?<span role="status" className="mt-1 block break-words text-amber-800">{hints.map((hint)=><span key={hint} className="block">{hint}</span>)}</span>:null}</>} action="修改"><div/></ReminderSettingRow>
 <ReminderSettingRow title="真人客服" description="開放" action="修改"><div/></ReminderSettingRow>
</ReminderSettingsList></ReminderSettingsScope></div><p className="mt-3 text-sm text-earth-500">隔離示意資料：真實設定列元件與提示函式</p></div>}
createRoot(document.getElementById('root')!).render(<App/>);

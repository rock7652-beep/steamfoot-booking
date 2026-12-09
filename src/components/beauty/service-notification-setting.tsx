'use client';
import {ReminderSettingRow} from '@/components/admin/reminder-settings-list';
import {useState} from 'react';
import {NotificationSwitch} from '@/components/admin/notification-switch';
import {saveBeautyOperationSwitch} from '@/server/actions/beauty-settings-patch';
import {useSettingsPanelGuard} from '@/components/admin/settings-panel-context';

export function BeautyServiceNotificationSetting({storeId,initialEnabled,readOnly}:{storeId:string;initialEnabled:boolean;readOnly:boolean}){
 const [enabled,setEnabled]=useState(initialEnabled),[pending,setPending]=useState(false),[error,setError]=useState('');
 useSettingsPanelGuard(false,pending);
 async function save(next:boolean){
  if(pending)return;
  setPending(true);setError('');
  try{const result=await saveBeautyOperationSwitch({storeId,key:'notifications',enabled:next,previous:enabled});if(!result.success){setError(result.error);return;}setEnabled(result.data.enabled);}catch{setError('儲存結果尚未確認，請重新整理後核對。');}finally{setPending(false);}
 }
 return <ReminderSettingRow title="本店 LINE 通知" description="顧客、店長與技師通知的共用開關，各項仍依自己的設定發送；明日預約提醒前一天 18:00。關閉不影響小鈴噹。" pending={pending} error={error} control={<><span className="text-sm text-earth-500">{pending?'儲存中…':enabled?'開啟':'關閉'}</span><NotificationSwitch aria-label="本店 LINE 通知開關" checked={enabled} disabled={readOnly||pending} onChange={e=>void save(e.target.checked)}/></>}/>;
}

// Synthetic reminder-center fixture for the 2026-12 UI reduction (before/after). No backend, no sends.
import {createRoot} from 'react-dom/client';
import {ReminderSettingsList,ReminderSettingsScope} from '../../src/components/admin/reminder-settings-list';
import {LineMessagePolicy,lineMessageListClass} from '../../src/components/admin/line-message-policy';
import {PlanActivationNotificationSetting} from '../../src/components/admin/plan-activation-notification-setting';
import {WorkOrderNotificationSetting} from '../../src/components/admin/work-order-notification-setting';
import {PlanReminderManager} from '../../src/components/admin/plan-reminder-manager';
import {BeautyServiceNotificationSetting} from '../../src/components/beauty/service-notification-setting';
import {TechnicianNotificationSettings} from '../../src/components/beauty/technician-notification-settings';
import {PlanExpiryReminderSettingCard} from '../../src/app/(dashboard)/dashboard/reminders/plan-expiry-reminder-setting-card';
import {SimpleSessionBalanceReminders} from '../../src/app/(dashboard)/dashboard/reminders/simple-session-balance-reminders';
import {LineNotificationRecipientsCard} from '../../src/app/(dashboard)/dashboard/reminders/line-notification-recipients-card';
import {CoachNotificationSettings} from '../../src/app/(dashboard)/dashboard/courses/reminders/coach-notification-settings';
import {DEFAULT_SESSION_BALANCE_NOTIFICATION_SETTING} from '../../src/lib/session-balance-notification-settings';
import {emptyConfig} from '../../src/lib/plan-reminder-rules';
const view=new URLSearchParams(location.search).get('view')??'steam';
const plans=(unit:'SESSION'|'VISIT')=>Array.from({length:12},(_,i)=>({id:'p'+i,name:'方案 '+i,unit,isActive:true,revision:1,rule:{balance:{enabled:false,threshold:null},expiry:{enabled:unit==='SESSION',days:[14,7]}}}));
const ws=(module:'course'|'beauty')=>({storeId:'s',configRevision:null,config:emptyConfig(module),plans:plans(module==='beauty'?'VISIT':'SESSION')});
const save=async()=>({success:false as const,error:'synthetic'});
const recipients=[{id:'r1',displayName:'王店長',roleLabel:'店長',isActive:true,linkedAt:new Date('2026-11-01'),sameDayBookingEnabled:true,preferences:{},staffName:'王店長'}];
function Content(){
 if(view==='steam')return <><LineMessagePolicy preview={false} paused={false} resumeAt={null}/><ReminderSettingsList label="方案提醒"><PlanActivationNotificationSetting storeId="s" initialEnabled/><div className={lineMessageListClass}><SimpleSessionBalanceReminders initialSetting={DEFAULT_SESSION_BALANCE_NOTIFICATION_SETTING as never}/><PlanExpiryReminderSettingCard initialEnabled/></div></ReminderSettingsList><ReminderSettingsList label="工單"><WorkOrderNotificationSetting initialEnabled={false}/></ReminderSettingsList></>;
 if(view==='course'||view==='music')return <><LineMessagePolicy preview={false} paused={false} resumeAt={null}/><ReminderSettingsList label="方案提醒"><div className={lineMessageListClass}><PlanActivationNotificationSetting storeId="s" initialEnabled/><PlanExpiryReminderSettingCard initialEnabled course music={view==='music'}/><PlanReminderManager module="course" music={view==='music'} workspace={ws('course')} save={save} masterExpiryEnabled/></div></ReminderSettingsList></>;
 if(view==='beauty')return <><LineMessagePolicy preview={false} paused={false} resumeAt={null}/><ReminderSettingsList label="顧客通知"><PlanActivationNotificationSetting storeId="s" initialEnabled/><BeautyServiceNotificationSetting storeId="s" initialEnabled readOnly={false}/><PlanReminderManager module="beauty" workspace={ws('beauty')} save={save}/></ReminderSettingsList></>;
 if(view==='manager')return <LineNotificationRecipientsCard storeId="s" recipients={recipients} showHeading={false}/>;
 // AI 數位店長日報 is automatic where the store AI is live: a status per recipient (linked account / not linked), no switch.
 if(view==='manager-report')return <LineNotificationRecipientsCard storeId="s" managerReport showHeading={false} recipients={[{...recipients[0],reportGrantedBy:'王店長',reportIncludesRevenue:true},{id:'r2',displayName:'林櫃台',roleLabel:'值班主管',isActive:true,linkedAt:new Date('2026-11-02'),sameDayBookingEnabled:false,preferences:{},reportGrantedBy:null}]}/>;
 if(view==='coach')return <CoachNotificationSettings initial={{DIGEST:true,CHANGE:true,TRIAL:false}} teachers={[{id:'t',name:'林教練',bound:true}]} logs={[]}/>;
 return <TechnicianNotificationSettings readOnly={false} technicians={[{id:'t',name:'陳技師',linked:true}]} initial={{TECH_DIGEST:true,TECH_CHANGE:false}}/>;
}
createRoot(document.getElementById('root')!).render(<main className="mx-auto max-w-5xl space-y-3 p-4"><h1 className="text-xl font-semibold">提醒管理（{view}）合成資料</h1><ReminderSettingsScope><Content/></ReminderSettingsScope></main>);

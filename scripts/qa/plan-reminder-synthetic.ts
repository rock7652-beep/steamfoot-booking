// QA-only in-browser stand-in for the batch save actions. Uses the same shared computation as the server.
import {computePlanReminderSave,emptyConfig,type PlanReminderModule,type PlanReminderPlan} from '../../src/lib/plan-reminder-rules';
import type {PlanReminderWorkspace} from '../../src/components/admin/plan-reminder-manager';
declare global {interface Window {reminderSaves?:unknown[];reminderSaveFail?:boolean;reminderSaveDelay?:number}}
export function syntheticPlanReminderStore(module:PlanReminderModule,plans:PlanReminderPlan[]){
  let workspace:PlanReminderWorkspace={storeId:'synthetic',configRevision:null,config:emptyConfig(module),plans};
  let tick=0;
  async function save(input:unknown){
    (window.reminderSaves??=[]).push(input);
    await new Promise(r=>setTimeout(r,window.reminderSaveDelay??150));
    if(window.reminderSaveFail)return {success:false as const,error:'模擬儲存失敗'};
    const d=input as {expectedConfigRevision:string|null;defaults?:PlanReminderWorkspace['config']['defaults'];plans:Record<string,never>;revisions?:Record<string,number>};
    if(d.expectedConfigRevision!==workspace.configRevision)return {success:false as const,error:'全店預設已被其他人更新'};
    for(const [id,rev] of Object.entries(d.revisions??{}))if(workspace.plans.find(p=>p.id===id)?.revision!==rev)return {success:false as const,error:'方案已更新'};
    const c=computePlanReminderSave({module,plans:workspace.plans,config:workspace.config,changes:{defaults:d.defaults,plans:d.plans}});
    if(c.errors.length)return {success:false as const,error:c.errors[0].message};
    workspace={storeId:'synthetic',configRevision:new Date(Date.UTC(2026,11,2,0,0,0,++tick)).toISOString(),config:c.config,plans:c.states.map(s=>({...s.plan,rule:s.rule,revision:s.valueChanged?(s.plan.revision??0)+1:s.plan.revision}))};
    return {success:true as const,summary:c.summary,workspace};
  }
  return {initial:workspace,save};
}

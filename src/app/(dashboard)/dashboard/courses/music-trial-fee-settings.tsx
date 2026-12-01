'use client';
import {useState} from 'react';
import {type SettingsSaveTransport,useSettingsSave} from '@/components/admin/use-settings-save';
import {saveMusicTrialFeeBasis} from '@/server/actions/course-settings';
import {musicTrialFeeSetting,musicTrialFeeBasisLabels} from '@/lib/music-trial-fee-basis';
import {trialFeeSettingResult} from '@/lib/trial-fee-basis';
import type {z} from 'zod';
type Basis=z.infer<typeof musicTrialFeeSetting>['basis'];
export function MusicTrialFeeSettings({storeId,initial,onStatus,onSaved,save=saveMusicTrialFeeBasis,beauty=false}:{save?:SettingsSaveTransport;beauty?:boolean;storeId:string;initial:Basis;onStatus:(dirty:boolean,pending:boolean)=>void;onSaved:(basis:Basis)=>void}) {
  const [saved,setSaved]=useState(initial);
  const [basis,setBasis]=useState(initial);
  const [message,setMessage]=useState('');
  const mutation=useSettingsSave('',storeId,trialFeeSettingResult,save);
  return <form className="space-y-3 py-3" onSubmit={async event=>{
    event.preventDefault();
    onStatus(true,true);
    const result=await mutation.save({basis,expectedBasis:saved});
    if(result.success){
      const recalculation=result.data.recalculation;
      setSaved(result.data.basis);
      setBasis(result.data.basis);
      setMessage(recalculation
        ? `已儲存，已重算 ${recalculation.updated} 堂。${recalculation.needsReview ? `另有 ${recalculation.needsReview} 堂缺少可用的單次收費紀錄，請核對。` : ''}`
        : '已儲存');
      onStatus(false,false);
      onSaved(result.data.basis);
    }
    else {setMessage(result.error);onStatus(true,false);}
  }}>
    <fieldset className="flex flex-wrap gap-x-6" disabled={mutation.pending||mutation.uncertain}>
      <legend className="sr-only">體驗課拆帳基準</legend>
      {(['TRIAL_PRICE','REGULAR_PRICE'] as const).map(value=><label key={value} className="flex min-h-11 items-center gap-2"><input type="radio" name="trialFeeBasis" value={value} checked={basis===value} onChange={()=>{setBasis(value);setMessage('');onStatus(value!==saved,false);}}/>{beauty&&value==='REGULAR_PRICE'?'依單次服務原價':musicTrialFeeBasisLabels[value]}</label>)}
    </fieldset>
    <p className="text-sm text-earth-600">{beauty?'套用新增體驗預約；人員比例依原計酬設定。':'儲存時重算尚未確認月結的體驗課。個別收費設定優先。'}</p>
    {message&&<p role="status" className="text-sm">{message}</p>}
    <div className="flex flex-wrap items-center justify-end gap-2">
      <span className="mr-auto text-sm">{mutation.pending?'儲存中…':basis!==saved?'未儲存':''}</span>
      <button type="button" className="min-h-11 rounded-lg border px-4" disabled={mutation.pending||mutation.uncertain} onClick={()=>{mutation.reset();setBasis(saved);setMessage('');onStatus(false,false);}}>取消</button>
      <button className="min-h-11 rounded-lg bg-primary-700 px-4 text-white" disabled={mutation.pending||beauty&&basis===saved&&!mutation.uncertain}>儲存</button>
    </div>
  </form>;
}

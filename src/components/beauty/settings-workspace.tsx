"use client";
import type {ReactNode} from 'react';
import {CourseSettingsWorkspace} from '@/app/(dashboard)/dashboard/courses/settings-workspace';
import {courseSettingsPanelHref} from '@/lib/course-settings-panels';
import {saveBeautyTrialFeeBasis} from '@/server/actions/beauty-trial-fee-basis';
import {saveBeautyOperationSwitch} from '@/server/actions/beauty-settings-patch';
import {toLocalDateStr} from '@/lib/date-utils';
import type {BeautyDashboardData} from '@/server/beauty/queries';
import type {CourseSettingsSectionInput} from '@/lib/course-settings-sections';

function beautySettingsHref(original:string){
 if(original.startsWith('/dashboard/courses/agreements'))return original.replace('/dashboard/courses/agreements','/dashboard/beauty/agreements');
 if(original==='/dashboard/growth')return '/dashboard/beauty?tab=顧客經營';
 const mapped=courseSettingsPanelHref(original);
 if(!mapped.startsWith('/dashboard/courses?'))return mapped;
 const params=new URLSearchParams(mapped.split('?')[1]);params.delete('view');params.set('tab','設定');return `/dashboard/beauty?${params}`;
}
export function BeautySettingsWorkspace({data,publicTrialHref,initial,bank={bankName:'',bankCode:'',bankAccountNumber:''},canEdit,canPayment,canTrialFee=false,readOnly=false,labels,subscription,canAgreements=false,canAgreementRecords=false,canAiButler=false}:{canAiButler?:boolean;canAgreements?:boolean;canAgreementRecords?:boolean;data:BeautyDashboardData;publicTrialHref:string|null;initial:Extract<CourseSettingsSectionInput,{section:'store'}>;bank?:{bankName:string;bankCode:string;bankAccountNumber:string};canEdit:boolean;canPayment:boolean;canTrialFee?:boolean;readOnly?:boolean;labels:ReactNode;subscription:ReactNode}){
 return <CourseSettingsWorkspace canTrialFee={canTrialFee&&!readOnly} trialFeeBasis={data.policy.trialFeeBasis==="REGULAR_PRICE"?"REGULAR_PRICE":"TRIAL_PRICE"} trialFeeSave={saveBeautyTrialFeeBasis} canAgreements={canAgreements} canAgreementRecords={canAgreementRecords} storeId={data.storeId} {...initial} {...bank} planLabel="" today={toLocalDateStr()} canEdit={canEdit&&!readOnly} canPayment={canPayment&&!readOnly} canStaff={false} canPlans={false} canHours={data.access.settingsAccess} canCare={data.access.customerAccess} canReminders={data.access.settingsAccess} canReferralShare={canPayment} canDigitalButler={canPayment} canAiButler={canAiButler&&!readOnly} bookingLeadMinutes={data.policy.leadMinutes} cancellationLeadMinutes={data.policy.cancelLeadMinutes} selfBookingEnabled={data.policy.selfBooking} selfBookingRevision={data.policy.revision} selfLeaveEnabled={data.policy.selfCancel} selfRescheduleEnabled={data.policy.selfReschedule} backendNoticesEnabled={data.policy.backendNoticesEnabled} bookableUntilDate={data.policy.bookableUntilDate} bookingWindowDays={data.policy.bookableDays} source={{personnelKind:"beauty",confirmDiscard:false,showLineAccount:false,label:'美業模組',storeSavePath:'/api/beauty/settings/store',selfBookingSavePath:'/api/beauty/settings/self-booking',bookingWindowSavePath:'/api/beauty/settings/booking-window',href:beautySettingsHref,operationSave:async input=>{const {key,...value}=input as {key:string;storeId:string;enabled:boolean;previous:boolean};return saveBeautyOperationSwitch({...value,key:key==='selfLeaveEnabled'?'selfCancel':key==='selfRescheduleEnabled'?'selfReschedule':key});},operationEvent:'beauty-notices-setting',selfBookingTitle:'允許顧客自行預約',selfCancelTitle:'允許顧客自行取消',selfRescheduleTitle:'允許顧客自行改期',rules:'預約先保留次數，服務完成才扣次；取消與未到不扣次。',bookingSwitches:[],notificationSwitches:[],notificationLabels:labels,careSummary:'生日・未回店・方案關懷',subscription,publicTrialHref}}/>;
}

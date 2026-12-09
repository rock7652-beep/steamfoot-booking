import 'server-only';
import {captureTrialFeeBase} from '@/lib/trial-fee-basis';
import {musicTeachingSubjectId} from '@/lib/music-teaching-item';
import type {Prisma} from '../../../generated/course-client';
import {courseChargeSettings,courseChargeAllowsProvider,quoteCourseCharge,type CourseChargeSettings} from '@/lib/course-charge-settings';
import {AppError} from '@/lib/errors';
/** Validate existing qualifications without mutating another fee's teachers. */
export async function assertChargeProviders(tx:Prisma.TransactionClient,storeId:string,templateIds:string[],settings:CourseChargeSettings){
 if(settings.providerScope==='QUALIFIED')return;
 const templates=await tx.courseTemplate.findMany({where:{storeId,id:{in:templateIds}},select:{id:true,musicSubjectId:true}});
 const subjects=templates.flatMap(t=>t.musicSubjectId?[t.musicSubjectId]:[]);
 const related=subjects.length?await tx.courseTemplate.findMany({where:{storeId,musicSubjectId:{in:subjects},isActive:true},select:{id:true}}):templates;
 const ids=related.map(t=>t.id);
 const providers=await tx.$queryRaw<{id:string;qualificationIds:string[]}[]>`SELECT id,"courseQualifiedTemplateIds" AS "qualificationIds" FROM "Staff" WHERE "storeId"=${storeId} AND status::text='ACTIVE' AND "courseCoachEnabled"=true AND "courseQualificationsConfirmed"=true AND id=ANY(${settings.providerIds}::text[])`;
 if(providers.length!==settings.providerIds.length||ids.length&&providers.some(p=>!p.qualificationIds.some(id=>ids.includes(id))))throw new AppError('VALIDATION','請勾選本店啟用且具教學項目資格的授課人員');
}
export async function resolveScheduleCharge(tx:Prisma.TransactionClient,storeId:string,input:{chargePlanId?:string;templateId:string;coachId:string;isTrial:boolean;open:boolean;defaultTrialPrice:number;durationMinutes:number;sports?:boolean;requireSelection?:boolean}){
 if(!input.chargePlanId){
  if(input.requireSelection){
   const subjectId=musicTeachingSubjectId(input.templateId)??(await tx.courseTemplate.findFirst({where:{storeId,id:input.templateId},select:{musicSubjectId:true}}))?.musicSubjectId;
   const related=subjectId?await tx.courseTemplate.findMany({where:{storeId,musicSubjectId:subjectId},select:{id:true}}):[{id:input.templateId}];
   const plans=await tx.coursePointPlan.findMany({where:{storeId,isActive:true,...(input.sports?{sportsMode:{not:'OPEN'}}:{}),OR:[{templateIds:{hasSome:related.map(t=>t.id)}},...(subjectId?[{sportsMode:'ASSIGNED' as const,sportsSubjectId:subjectId},{sportsMode:'SUBJECTS' as const,sportsSubjectIds:{has:subjectId}}]:[])]},select:{chargeSettings:true}});
   if(plans.some(p=>courseChargeSettings.safeParse(p.chargeSettings).success))throw new AppError('VALIDATION','請選擇本次收費方式');
  }
  if(input.isTrial){
   const rule=await tx.courseBookingRule.findUnique({where:{storeId}});
   if(rule?.musicTrialFeeBasis==='REGULAR_PRICE')throw new AppError('VALIDATION','依單次課原價拆帳時，請先選擇單次收費方式');
  }
  return null;
 }
 const plan=await tx.coursePointPlan.findFirst({where:{storeId,id:input.chargePlanId,isActive:true}});
 if(!plan)throw new AppError('VALIDATION','收費方式已停用或不屬於本店');
 if(input.sports&&plan.sportsMode==='OPEN')throw new AppError('VALIDATION','請先核對收費方式適用科目');
 const settings=courseChargeSettings.parse(plan.chargeSettings);
 const virtualSubject=musicTeachingSubjectId(input.templateId);
 const template=virtualSubject?{id:input.templateId,musicSubjectId:virtualSubject}:await tx.courseTemplate.findFirst({where:{storeId,id:input.templateId},select:{id:true,musicSubjectId:true}});
 const allowed=await tx.courseTemplate.findMany({where:{storeId,id:{in:plan.templateIds}},select:{id:true,musicSubjectId:true}});
 if(!template||!(plan.sportsMode==='SUBJECTS'?!!template.musicSubjectId&&plan.sportsSubjectIds.includes(template.musicSubjectId):plan.sportsMode==='ASSIGNED'&&plan.sportsSubjectId?plan.sportsSubjectId===template.musicSubjectId:allowed.some(t=>t.id===template.id||t.musicSubjectId&&t.musicSubjectId===template.musicSubjectId)))throw new AppError('VALIDATION','此收費方式不適用所選教學項目');
 if(!courseChargeAllowsProvider(settings,input.coachId))throw new AppError('VALIDATION','此收費方式未開放所選授課人員');
 await assertChargeProviders(tx,storeId,virtualSubject?allowed.map(t=>t.id):[input.templateId],{...settings,providerScope:'SELECTED',providerIds:[input.coachId]});
 const music = input.isTrial && await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM "StoreFeatureEntitlement" WHERE "storeId"=${storeId} AND "featureKey" IN ('business.music','business.fitness') AND status::text='ENABLED' LIMIT 1`;
 const storeRule = music && music.length ? await tx.courseBookingRule.findUnique({where:{storeId}}) : null;
 const quote=quoteCourseCharge(settings,input.isTrial,input.open,input.defaultTrialPrice);
 const captured=music&&music.length?captureTrialFeeBase(storeRule?.musicTrialFeeBasis,settings.trialFeeBasis,quote.trialPrice??input.defaultTrialPrice,plan.price):null;
 if(captured?.basis==='REGULAR_PRICE'&&settings.kind!=='single')throw new AppError('VALIDATION','依單次課原價拆帳時，請選擇單次收費方式');
 const trialFeeBasis=captured?.basis;
 const trialFeeBase=captured?.basis==='REGULAR_PRICE'?captured.base:undefined;
 return {snapshot:{planId:plan.id,name:plan.name,price:plan.price,...(trialFeeBasis?{trialFeeBasis}:{}),...(trialFeeBase!==undefined?{trialFeeBase}:{}),storeCost:plan.storeCost,settings,trialPrice:input.open?input.defaultTrialPrice:input.isTrial?quote.trialPrice:settings.kind==='single'?settings.trialPrice:null,isTrial:input.isTrial},...quote,duration:input.open||settings.kind==='plan'?input.durationMinutes:quote.duration};
}

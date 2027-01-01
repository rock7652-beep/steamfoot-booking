import {expect,it} from 'vitest';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {assertTeachingPreviewPackaging,teachingReviewImagePaths,TEACHING_PREVIEW_BRANCH} from '../../scripts/teaching-preview-packaging.mjs';
import {SHARED_SHEET_PREVIEW_BRANCH,COURSE_SERIES_PERFORMANCE_PREVIEW_BRANCH,CALENDAR_COACH_QUALIFICATION_PREVIEW_BRANCH,calendarCoachQualificationSportsPreview,CUSTOMER_PRIMARY_PREVIEW_BRANCH,STEAM_CUSTOMER_BOOKING_CUTOFF_PREVIEW_BRANCH} from '../../scripts/sports-shared-card-preview-scope.mjs';
const direct='postgresql://postgres@db.ttworfzgwejdeolegkxl.supabase.co/postgres';
const valid={VERCEL:'1',VERCEL_ENV:'preview',VERCEL_PROJECT_ID:'prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR',VERCEL_GIT_COMMIT_REF:TEACHING_PREVIEW_BRANCH,VERCEL_GIT_REPO_OWNER:'rock7652-beep',VERCEL_GIT_REPO_SLUG:'steamfoot-booking',DATABASE_URL:direct,DIRECT_URL:direct};
it.each(['fix/financial-history-recalculation-20261203',STEAM_CUSTOMER_BOOKING_CUTOFF_PREVIEW_BRANCH,'fix/shared-single-service-void-restore-20261118','fix/shared-trial-void-restore-20261118','fix/course-date-picker-sync-20261117','feat/customer-messages-20261117','feat/customer-message-entry-20261117'])('allows %s packaging only inside its isolated build sandbox',branch=>{
 const env={...valid,VERCEL_GIT_COMMIT_REF:branch};
 expect(()=>assertTeachingPreviewPackaging(env,'/vercel/path0')).not.toThrow();
 for(const overrides of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:env.VERCEL_GIT_COMMIT_REF+'-copy'},{DATABASE_URL:direct.replace('ttworfzgwejdeolegkxl','qijlnhtpbintanzpxkvf')},{VERCEL_PROJECT_ID:'other'},{WORKERS_CI_BRANCH:env.VERCEL_GIT_COMMIT_REF}])expect(()=>assertTeachingPreviewPackaging({...env,...overrides},'/vercel/path0')).toThrow();
 expect(()=>assertTeachingPreviewPackaging(env,'/workspace/steamfoot-booking')).toThrow();
});
it('limits packaging to the exact isolated Preview build without changing production gates',()=>{
 expect(()=>assertTeachingPreviewPackaging(valid,'/vercel/path0')).not.toThrow();
 expect(()=>assertTeachingPreviewPackaging({...valid,VERCEL_GIT_COMMIT_REF:CUSTOMER_PRIMARY_PREVIEW_BRANCH},'/vercel/path0')).not.toThrow();
 expect(()=>assertTeachingPreviewPackaging({...valid,VERCEL_GIT_COMMIT_REF:CUSTOMER_PRIMARY_PREVIEW_BRANCH+'-copy'},'/vercel/path0')).toThrow();
 expect(()=>assertTeachingPreviewPackaging({...valid,VERCEL_GIT_COMMIT_REF:'fix/course-plan-classification-sync-20261112'},'/vercel/path0')).not.toThrow();
 expect(()=>assertTeachingPreviewPackaging({...valid,VERCEL_GIT_COMMIT_REF:'fix/course-retained-store-route-20261112'},'/vercel/path0')).not.toThrow();
 expect(()=>assertTeachingPreviewPackaging({...valid,VERCEL_GIT_COMMIT_REF:'fix/plan-name-conflict-20261112'},'/vercel/path0')).not.toThrow();
 for(const overrides of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{VERCEL_PROJECT_ID:'other'},{VERCEL_GIT_REPO_SLUG:'other'},{WORKERS_CI_BRANCH:TEACHING_PREVIEW_BRANCH},{DATABASE_URL:direct.replace('ttworfzgwejdeolegkxl','qijlnhtpbintanzpxkvf')},{DIRECT_URL:direct+'?host=production.invalid'},{SUBSCRIPTION_REFERRAL_QA:'1'}])expect(()=>assertTeachingPreviewPackaging({...valid,...overrides},'/vercel/path0')).toThrow();
 expect(()=>assertTeachingPreviewPackaging(valid,'/workspace/steamfoot-booking')).toThrow();
});
it('selects only review images, retaining runtime images, JSON evidence and scripts',()=>{
 const root=mkdtempSync(join(tmpdir(),'teaching-preview-package-'));try{
  for(const dir of ['artifacts/review','public','scripts'])mkdirSync(join(root,dir),{recursive:true});
  for(const file of ['artifacts/review/screen.png','artifacts/review/layout.json','public/logo.png','scripts/check.mjs'])writeFileSync(join(root,file),'fixture');
  expect(teachingReviewImagePaths(root)).toEqual(['artifacts/review/screen.png']);
 }finally{rmSync(root,{recursive:true,force:true});}
});

it.each([SHARED_SHEET_PREVIEW_BRANCH,COURSE_SERIES_PERFORMANCE_PREVIEW_BRANCH,CALENDAR_COACH_QUALIFICATION_PREVIEW_BRANCH])("admits only %s isolated no-delivery Preview without widening the production gate",branch=>{
 const env={...valid,VERCEL_GIT_COMMIT_REF:branch,BRAND_AI_ENABLED:"0",BEAUTY_NOTIFICATIONS_ENABLED:"0",BEAUTY_DATABASE_MODE:"legacy"};
 expect(()=>assertTeachingPreviewPackaging(env,"/vercel/build")).not.toThrow();
 for(const overrides of [{VERCEL_ENV:"production"},{VERCEL:"0"},{VERCEL_GIT_COMMIT_REF:branch+"-copy"},{VERCEL_PROJECT_ID:"other"},{VERCEL_GIT_REPO_SLUG:"other"},{WORKERS_CI_BRANCH:branch},{CF_PAGES_BRANCH:branch},{DATABASE_URL:direct.replace("ttworfzgwejdeolegkxl","invalid-production")},{DIRECT_URL:direct.replace("ttworfzgwejdeolegkxl","invalid-production")},{DIRECT_URL:direct+"?host=production.invalid"},{DATABASE_URL:undefined},{DIRECT_URL:undefined},{PRODUCTION_MIGRATION_TARGET:"main"},{OPENAI_API_KEY:"must-not-exist"},{BRAND_AI_ENABLED:"1"},{BRAND_AI_ENABLED:undefined},{BEAUTY_NOTIFICATIONS_ENABLED:"1"},{BEAUTY_NOTIFICATIONS_ENABLED:undefined},{LINE_DELIVERY_RESUME_AT:"now"},{BEAUTY_DATABASE_URL:direct},{BEAUTY_DATABASE_MODE:"separate"}]){
  expect(()=>assertTeachingPreviewPackaging({...env,...overrides},"/vercel/build")).toThrow();
 }
 expect(()=>assertTeachingPreviewPackaging(env,"/workspace/steamfoot-booking")).toThrow();
});

it("admits native calendar qualification only for the two synthetic stores in the exact no-delivery Preview",()=>{
 const env={...valid,VERCEL_GIT_COMMIT_REF:CALENDAR_COACH_QUALIFICATION_PREVIEW_BRANCH,BRAND_AI_ENABLED:"0",BEAUTY_NOTIFICATIONS_ENABLED:"0",BEAUTY_DATABASE_MODE:"legacy"};
 for(const store of ["calendar-coach-qa-1811-parent","calendar-coach-qa-1811-child"]){
  expect(calendarCoachQualificationSportsPreview(store,env)).toBe(true);
  for(const overrides of [
   {VERCEL_ENV:"production"},{VERCEL_ENV:"development"},{VERCEL:"0"},{VERCEL_PROJECT_ID:"other"},{VERCEL_GIT_COMMIT_REF:"main"},{VERCEL_GIT_COMMIT_REF:COURSE_SERIES_PERFORMANCE_PREVIEW_BRANCH},{VERCEL_GIT_COMMIT_REF:env.VERCEL_GIT_COMMIT_REF+"-copy"},{VERCEL_GIT_REPO_OWNER:"other"},{VERCEL_GIT_REPO_SLUG:"other"},
   {CF_PAGES_BRANCH:env.VERCEL_GIT_COMMIT_REF},{WORKERS_CI_BRANCH:env.VERCEL_GIT_COMMIT_REF},{PRODUCTION_MIGRATION_TARGET:"1"},{LINE_DELIVERY_RESUME_AT:"1"},{OPENAI_API_KEY:"synthetic"},{BRAND_AI_ENABLED:"1"},{BEAUTY_NOTIFICATIONS_ENABLED:"1"},{BEAUTY_DATABASE_MODE:"native"},{BEAUTY_DATABASE_URL:direct},{DATABASE_URL:direct.replace("ttworfzgwejdeolegkxl","qijlnhtpbintanzpxkvf")},{DIRECT_URL:direct+"?host=production.invalid"},{SPORTS_LIVE_FLOW_QA:"1"},{SPORTS_REDESIGN_STAGING:"1"},{SPORTS_REDESIGN_PREVIEW:"1"},{SPORTS_REDESIGN_PRODUCTION:"1"}
  ])expect(calendarCoachQualificationSportsPreview(store,{...env,...overrides})).toBe(false);
 }
 for(const store of ["sports-live-flow-store","silverlily","calendar-coach-qa-1811-other",undefined])expect(calendarCoachQualificationSportsPreview(store,env)).toBe(false);
});

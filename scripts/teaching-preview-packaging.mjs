// Scoped ephemeral Preview build artifacts only; preserve all runtime assets and DB gates.
import {existsSync,readdirSync} from 'node:fs';
import {join,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertSportsSharedCardPreviewEnvironment,TRIAL_TEACHER_PREVIEW_BRANCH,SHARED_TRIAL_FEE_PREVIEW_BRANCH,MUSIC_TRIAL_FEE_PREVIEW_BRANCH,RECALCULATE_TRIAL_FEE_PREVIEW_BRANCH,STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,CUSTOMER_PROFILE_PREVIEW_BRANCH,ANALYSIS_CUSTOMER_PREVIEW_BRANCH,PLAN_GRID_MAKEUP_PREVIEW_BRANCH,CUSTOMER_PRIMARY_PREVIEW_BRANCH,CUSTOMER_PARALLEL_PREVIEW_BRANCH} from './sports-shared-card-preview-scope.mjs';
import {archiveProductionReviewImages,pruneProductionTraces} from './production-postgres-packaging.mjs';
import {STEAM_CUSTOMER_BOOKING_CUTOFF_PREVIEW_BRANCH,TRIAL_VOID_PREVIEW_BRANCH,SINGLE_SERVICE_VOID_PREVIEW_BRANCH,COURSE_DATE_PICKER_PREVIEW_BRANCH,CUSTOMER_MESSAGES_PREVIEW_BRANCH,CUSTOMER_MESSAGE_ENTRY_PREVIEW_BRANCH} from './sports-shared-card-preview-scope.mjs';
import { assertReviewedReleaseEnvironment, MEMBER_BOOKING_USAGE_PREVIEW_BRANCH, LINE_REPLY_CONTENT_PREVIEW_BRANCH, MESSENGER_ONBOARDING_PREVIEW_BRANCH, MESSENGER_AI_PREVIEW_BRANCH } from './consultation-preview-scope.mjs';
export const TEACHING_PREVIEW_BRANCH='fix/teaching-item-qualifications-20261112';
export const TEACHING_PREVIEW_BRANCHES=[MESSENGER_AI_PREVIEW_BRANCH,MESSENGER_ONBOARDING_PREVIEW_BRANCH,LINE_REPLY_CONTENT_PREVIEW_BRANCH,MEMBER_BOOKING_USAGE_PREVIEW_BRANCH,"claude/steamfoot-line-binding-ai-fix-7npsxm","claude/steamfoot-duplicate-reply-audit-xodz03","claude/ai-rescheduling-optimization-ysf4tx",TRIAL_TEACHER_PREVIEW_BRANCH,"fix/financial-history-recalculation-20261203",SHARED_TRIAL_FEE_PREVIEW_BRANCH,MUSIC_TRIAL_FEE_PREVIEW_BRANCH,RECALCULATE_TRIAL_FEE_PREVIEW_BRANCH,"fix/steam-refresh-store-cutoff",STEAM_CUSTOMER_BOOKING_CUTOFF_PREVIEW_BRANCH,TRIAL_VOID_PREVIEW_BRANCH,SINGLE_SERVICE_VOID_PREVIEW_BRANCH,CUSTOMER_MESSAGE_ENTRY_PREVIEW_BRANCH,COURSE_DATE_PICKER_PREVIEW_BRANCH,CUSTOMER_MESSAGES_PREVIEW_BRANCH,STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,CUSTOMER_PROFILE_PREVIEW_BRANCH,ANALYSIS_CUSTOMER_PREVIEW_BRANCH,PLAN_GRID_MAKEUP_PREVIEW_BRANCH,"fix/steam-group-partial-makeup",CUSTOMER_PRIMARY_PREVIEW_BRANCH,CUSTOMER_PARALLEL_PREVIEW_BRANCH,TEACHING_PREVIEW_BRANCH,'fix/course-plan-classification-sync-20261112','fix/course-retained-store-route-20261112','fix/plan-name-conflict-20261112'];
export function assertTeachingPreviewPackaging(env,root){
 if(env.VERCEL!=='1'||env.VERCEL_ENV!=='preview'||env.VERCEL_PROJECT_ID!=='prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR'||!TEACHING_PREVIEW_BRANCHES.includes(env.VERCEL_GIT_COMMIT_REF)||!/^\/vercel\/path[0-9]+$/.test(root)||env.SUBSCRIPTION_REFERRAL_QA||env.MARKETING_PUBLICATION_LOCAL_QA)throw Error('Teaching packaging requires exact isolated Preview build');
 if (env.VERCEL_GIT_COMMIT_REF === MESSENGER_AI_PREVIEW_BRANCH || env.VERCEL_GIT_COMMIT_REF === MEMBER_BOOKING_USAGE_PREVIEW_BRANCH || env.VERCEL_GIT_COMMIT_REF === LINE_REPLY_CONTENT_PREVIEW_BRANCH || env.VERCEL_GIT_COMMIT_REF === MESSENGER_ONBOARDING_PREVIEW_BRANCH) {
  assertReviewedReleaseEnvironment(env);
  return;
 }
 assertSportsSharedCardPreviewEnvironment(env);
}
export function teachingReviewImagePaths(root){
 const paths=[],directory=join(root,'artifacts');
 function visit(dir){for(const entry of readdirSync(dir,{withFileTypes:true})){
  const full=join(dir,entry.name),path=relative(root,full).split(sep).join('/');
  if(entry.isDirectory())visit(full);
  else if(/^artifacts\/.*\.(?:png|jpe?g|webp)$/i.test(path))paths.push(path);
 }}
 if(existsSync(directory))visit(directory);return paths;
}
export function archiveTeachingPreviewInputs(env,root){
 assertTeachingPreviewPackaging(env,root);
 return archiveProductionReviewImages(root,teachingReviewImagePaths(root));
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 if(process.argv.slice(2).join(' ')!=='--if-preview')throw Error('Use --if-preview');
 if(process.env.VERCEL_ENV==='preview'&&TEACHING_PREVIEW_BRANCHES.includes(process.env.VERCEL_GIT_COMMIT_REF)){
  const root=resolve(import.meta.dirname,'..');assertTeachingPreviewPackaging(process.env,root);
  console.info('[teaching-preview-packaging]',JSON.stringify(pruneProductionTraces(root)));
 }else console.info('[teaching-preview-packaging] skipped=true');
}

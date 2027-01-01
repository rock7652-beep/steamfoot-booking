// Review-only: connected build providers must stop before accessing any database.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("fix/dashboard-module-read-20261231")) {
  throw Error("Dashboard module read review cannot deploy or access hosted databases");
}
import {assertCourseFinancialPreview} from './course-preview-scope.mjs';
assertCourseFinancialPreview(process.env);
import {isIsolatedCourseConnection} from './course-preview-scope.mjs';
import {assertSportsSharedCardPreviewEnvironment,TRIAL_TEACHER_PREVIEW_BRANCH} from './sports-shared-card-preview-scope.mjs';
if ([process.env.VERCEL_GIT_COMMIT_REF,process.env.WORKERS_CI_BRANCH,process.env.CF_PAGES_BRANCH].includes(TRIAL_TEACHER_PREVIEW_BRANCH)) {
  assertSportsSharedCardPreviewEnvironment(process.env);
  console.info('[trial-teacher-preview] isolated_database=true');
}

// Bound this review branch to the existing isolated Vercel database.
import {SHARED_TRIAL_FEE_PREVIEW_BRANCH,MUSIC_TRIAL_FEE_PREVIEW_BRANCH,RECALCULATE_TRIAL_FEE_PREVIEW_BRANCH} from './sports-shared-card-preview-scope.mjs';
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].some(branch=>[MUSIC_TRIAL_FEE_PREVIEW_BRANCH,SHARED_TRIAL_FEE_PREVIEW_BRANCH,RECALCULATE_TRIAL_FEE_PREVIEW_BRANCH].includes(branch))) {
  if (process.env.VERCEL !== '1' || process.env.VERCEL_ENV !== 'preview' ||
      ![process.env.DATABASE_URL, process.env.DIRECT_URL].every(isIsolatedCourseConnection)) {
    throw Error('Trial fee basis Preview requires both database connections to target steamfoot-preview');
  }
  console.info('[music-trial-fee-preview] isolated_database=true');
}
// P0 review remains local/CI until its exact migration and release are approved.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("fix/brand-ai-p0-quality")) {
  throw Error("Brand AI P0 review cannot deploy or access databases");
}
// Communication-framework review is local/CI only until a release is approved.
if ([process.env.VERCEL_GIT_COMMIT_REF, process.env.WORKERS_CI_BRANCH, process.env.CF_PAGES_BRANCH].includes("feat/ai-customer-service-framework")) {
  throw Error("AI customer service review branch cannot deploy or access databases");
}
// V2 is local/CI review only; no hosted writes or deployments authorized.
if ([process.env.VERCEL_GIT_COMMIT_REF,process.env.WORKERS_CI_BRANCH,process.env.CF_PAGES_BRANCH].includes("feat/brand-line-ai-v2")) throw Error("Brand AI V2 review branch cannot deploy or access databases");
// Read-only release gate. Never applies DDL, imports rows or sends notifications.
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {TEACHING_PREVIEW_BRANCHES,messengerPreviewFailureDiagnostic} from './teaching-preview-packaging.mjs';
import {MUSIC_OPENING_BRANCH} from './music-opening-preview-scope.mjs';
import {assertMusicNativeReleaseEnvironment,MUSIC_RELEASE_BRANCH} from './music-native-workflow-scope.mjs';
import {purchaseIntentAccessPreflight} from './purchase-intent-release-preflight.mjs';
const tables=['CourseScheduleSeries','CourseMusicTuition','CourseMusicReceipt','CourseMusicLessonAssignment','CourseMusicOpeningState','CourseMusicOpeningMakeupEntitlement'];
const columns={CourseBookingRule:['assignedSchedulingEnabled'],CourseSession:['scheduleType','scheduleFrequency','enrollmentMode','enrollmentFingerprint','rescheduleShadowHidden','bookingAudience'],CoursePointPlan:['sportsSubjectIds'],CoursePurchase:['sportsSubjectIds'],CoursePointCard:['musicOpeningStateRequired','sportsSubjectIds','chargeSettingsSnapshot'],CourseBooking:['musicOpeningMakeupEntitlementId','musicOpeningTermKey','musicOpeningLessonOrdinal','musicOpeningSourceLessonKey']};
export async function runMusicNativeSchemaPreflight(env=process.env){
 const target=assertMusicNativeReleaseEnvironment(env);
 if(target==='production'&&env.COURSE_PURCHASE_QA_STORE_SCOPE==='1')throw Error('Production purchase intent scope invalid');
 const {Client}=await import('pg');
 const client=new Client({connectionString:env.DIRECT_URL,connectionTimeoutMillis:5000,statement_timeout:10000,query_timeout:12000});
 try{
  await client.connect();await client.query('BEGIN READ ONLY');
  const objects=await client.query('SELECT relname,relrowsecurity FROM pg_class WHERE relnamespace=\'public\'::regnamespace AND relkind=\'r\' AND relname=ANY($1::text[])',[tables]);
  if(objects.rows.length!==tables.length||objects.rows.some(row=>!row.relrowsecurity))throw Error('Music release tables/RLS not ready');
  const found=await client.query('SELECT table_name,column_name FROM information_schema.columns WHERE table_schema=\'public\' AND table_name=ANY($1::text[])',[Object.keys(columns)]);
  for(const [table,names] of Object.entries(columns))for(const name of names)if(!found.rows.some(r=>r.table_name===table&&r.column_name===name))throw Error('Music release columns not ready');
  const scopes=await client.query(`SELECT conname FROM pg_constraint WHERE connamespace='public'::regnamespace AND convalidated AND conname=ANY($1::text[]) AND pg_get_constraintdef(oid) LIKE '%SUBJECTS%' AND pg_get_constraintdef(oid) LIKE '%sportsSubjectIds%'`,[['CoursePointPlan_sports_entitlement_check','CoursePurchase_sports_entitlement_check','CoursePointCard_sports_entitlement_check']]);
  if(scopes.rows.length!==3)throw Error('Course multi-subject constraints not ready');
  const privileges=await client.query('SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE table_schema=\'public\' AND table_name=ANY($1::text[]) AND grantee=ANY($2::text[])',[tables,['PUBLIC','anon','authenticated']]);
  if(privileges.rows[0].n!==0)throw Error('Music release private grants not ready');
  const functions=await client.query(`SELECT proname,prosecdef FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=ANY($1::text[])`,[['music_lesson_assignment_guard','music_lesson_assignment_release']]);
  if(functions.rows.length!==2||functions.rows.some(r=>r.prosecdef))throw Error('Music release trigger functions not ready');
  const trigger=await client.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgenabled='O' AND tgname=ANY($1::text[])`,[['music_lesson_assignment_guard','music_lesson_assignment_release']]);
  if(trigger.rows.length!==2)throw Error('Music release triggers not ready');
  const disabled=await client.query(`SELECT conname FROM pg_constraint WHERE connamespace='public'::regnamespace AND convalidated AND conname=ANY($1::text[])`,[['MusicProductionOpeningDisabled','MusicProductionOpeningMakeupDisabled']]);
  // The isolated rehearsal database retains its sealed opening state; only production uses empty compatibility tables.
  if(target==='production'&&disabled.rows.length!==2)throw Error('Production historical imports are not disabled');
  const stores=(env.MUSIC_NATIVE_WORKFLOW_STORE_IDS??'').split(',').map(s=>s.trim()).filter(Boolean);
  if(!stores.length)throw Error('Music native store rollout scope missing');
  const enabled=await client.query(`SELECT DISTINCT "storeId" FROM "StoreFeatureEntitlement" WHERE "storeId"=ANY($1::text[]) AND "featureKey"='business.music' AND status::text='ENABLED'`,[stores]);
  if(enabled.rows.length!==new Set(stores).size)throw Error('Music native store entitlement mismatch');
  if(env.COURSE_PURCHASE_INTENTS_ENABLED==='1')await purchaseIntentAccessPreflight(client,'course');
  await client.query('ROLLBACK');
  return {target,tablesChecked:tables.length};
 }finally{await client.end();}
}
export async function musicBuildPreflight(env=process.env){
 // Remove review-only image inputs before Next/Vercel captures immutable paths.
 // Scope checks prevent any mutation of a developer checkout or Preview build.
 if(env.VERCEL==='1'&&env.VERCEL_ENV==='production'&&env.VERCEL_PROJECT_ID==='prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR'){
  const {archiveProductionReviewInputs}=await import('./production-postgres-packaging.mjs');
  const archive=archiveProductionReviewInputs(env,resolve(import.meta.dirname,'..'));
  console.info('[production-review-inputs]',JSON.stringify({archived:archive.count,backupOutsideBuildRoot:true,archive:archive.archive}));
 }

 if(env.VERCEL_ENV==='preview'&&TEACHING_PREVIEW_BRANCHES.includes(env.VERCEL_GIT_COMMIT_REF)){
  const {archiveTeachingPreviewInputs}=await import('./teaching-preview-packaging.mjs');
  const archive=archiveTeachingPreviewInputs(env,resolve(import.meta.dirname,'..'));
  console.info('[teaching-preview-review-inputs]',JSON.stringify({archived:archive.count,backupOutsideBuildRoot:true}));
 }

 if(env.VERCEL_ENV==='production'&&env.ADDONS_DATABASE_URL){
  const {execFileSync}=await import('node:child_process');
  execFileSync(process.execPath,['--conditions=react-server','--import','tsx',fileURLToPath(new URL('./addons-production-readiness.ts',import.meta.url))],{env,stdio:'inherit'});
 }
 // Vercel can skip npm lifecycle scripts. Run the LINE gate explicitly from
 // the existing first build command, before any DB preflight or migration.
 if(env.STORE_LINE_ADDITIONAL_CONFIG_JSON){
  const {execFileSync}=await import('node:child_process');
  execFileSync(process.execPath,['--import','tsx',fileURLToPath(new URL('./store-line-additions-preflight.ts',import.meta.url))],{env,stdio:'inherit'});
 }
 if(env.VERCEL_ENV==='production'&&env.BEAUTY_MODULE_ENABLED==='1'){
  const {beautyProductionReleasePreflight,beautyPrismaProductionPreflight,beautySharedTodosProductionPreflight,beautyNotificationWorkerPreflight}=await import('./beauty-production-release-preflight.mjs');
  const beauty=await beautyProductionReleasePreflight(env);
  await beautyPrismaProductionPreflight(env);
  await beautySharedTodosProductionPreflight(env);
  const notifications=await beautyNotificationWorkerPreflight(env);
  console.info(`[beauty-notification-preflight] enabled=${notifications.notifications} worker=${notifications.worker??'off'} readonly=true`);
  console.info(`[beauty-production-preflight] runtime_login=true tls=true prisma=true shared_todos=true schema_tables=${beauty.schemaTables} readonly=true migration_target_absent=true charge_scope=${env.BEAUTY_CHARGE_RULES_SCOPE==='module'?'module':'stores'} editing_enabled=${env.BEAUTY_CHARGE_EDITING_ENABLED==='1'}`);
 }

 const refs=[env.VERCEL_GIT_COMMIT_REF,env.WORKERS_CI_BRANCH,env.CF_PAGES_BRANCH];
 if(refs.includes(MUSIC_OPENING_BRANCH)){
  const {runMusicOpeningSchemaPreflight}=await import('./music-opening-schema-check.mjs');await runMusicOpeningSchemaPreflight();return;
 }
 if(env.VERCEL_ENV==='production'||refs.includes(MUSIC_RELEASE_BRANCH))await runMusicNativeSchemaPreflight(env);
}
if(process.argv[1]===fileURLToPath(import.meta.url))musicBuildPreflight().catch(async error=>{
 const previewDiagnostic=messengerPreviewFailureDiagnostic(error,process.env,resolve(import.meta.dirname,'..'));
 if(previewDiagnostic)console.error('[messenger-preview-preflight]',JSON.stringify(previewDiagnostic));
 if(error?.beautyPreflightDiagnostic){const {beautyProductionFailureDiagnostic}=await import('./beauty-production-release-preflight.mjs');console.error(beautyProductionFailureDiagnostic(error));}console.error('[music-release-preflight] blocked: verify release scope and schema readiness; no migrations applied');process.exitCode=1;});

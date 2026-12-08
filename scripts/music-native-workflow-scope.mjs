import {customerOverviewPreviewStore} from "./compact-operations-preview-scope.mjs";
import {assertMusicOpeningPreviewEnvironment,isMusicOpeningDatabase} from './music-opening-preview-scope.mjs';
import {STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,CUSTOMER_PROFILE_PREVIEW_BRANCH,PLAN_GRID_MAKEUP_PREVIEW_BRANCH,CUSTOMER_PRIMARY_PREVIEW_BRANCH,SCHEDULE_CONFLICT_PREVIEW_BRANCH} from './sports-shared-card-preview-scope.mjs';
import {MIXED_ENROLLMENT_PREVIEW_BRANCHES,assertSportsRedesignPreviewEnvironment} from './sports-redesign-preview-scope.mjs';
import {assertSportsLiveFlowQaEnvironment} from './sports-live-flow-qa-scope.mjs';
export const MUSIC_RELEASE_BRANCH='release/music-production-20261023';
const PRODUCTION_REF='qijlnhtpbintanzpxkvf';
function isProductionConnection(value){
 try{
  const u=new URL(value??'');
  const allowed=new Set(['schema','pgbouncer','sslmode','connection_limit','pool_timeout','connect_timeout','socket_timeout','statement_cache_size']);
  if(!['postgres:','postgresql:'].includes(u.protocol)||u.pathname!=='/postgres'||u.hash||!['','5432','6543'].includes(u.port))return false;
  for(const key of u.searchParams.keys())if(!allowed.has(key)||u.searchParams.getAll(key).length!==1)return false;
  if(u.searchParams.has('schema')&&u.searchParams.get('schema')!=='public')return false;
  return u.hostname===`db.${PRODUCTION_REF}.supabase.co`&&u.username==='postgres'||/^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname)&&u.username===`postgres.${PRODUCTION_REF}`;
 }catch{return false;}
}
export function assertMusicNativeReleaseEnvironment(env){
 if(env.VERCEL!=='1'||env.VERCEL_GIT_REPO_OWNER!=='rock7652-beep'||env.VERCEL_GIT_REPO_SLUG!=='steamfoot-booking'||env.WORKERS_CI_BRANCH||env.CF_PAGES_BRANCH)throw Error('Music native release scope invalid');
 if(env.VERCEL_ENV==='production'&&env.VERCEL_GIT_COMMIT_REF==='main'){
  if(![env.DATABASE_URL,env.DIRECT_URL].every(isProductionConnection))throw Error('Production music connections must match the reviewed database');
  return 'production';
 }
 if(env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF===MUSIC_RELEASE_BRANCH){
  if(![env.DATABASE_URL,env.DIRECT_URL].every(isMusicOpeningDatabase))throw Error('Music release preview requires both isolated connections');
  return 'preview';
 }
 throw Error('Music native release environment not authorized');
}
/** Capability only. Every caller must retain store/feature/permission authorization. */
export function musicNativeWorkflowEnabled(storeId,env=process.env){
 if(!storeId)return false;
 if(customerOverviewPreviewStore("music",storeId,env))return true;
 if(storeId==='store-lubymusic'&&[PLAN_GRID_MAKEUP_PREVIEW_BRANCH,"fix/steam-group-partial-makeup",CUSTOMER_PRIMARY_PREVIEW_BRANCH,STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,CUSTOMER_PROFILE_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF)){
  try{assertSportsRedesignPreviewEnvironment(env);return true;}catch{return false;}
 }
 if(storeId==='store-lubymusic'&&env.SPORTS_LIVE_FLOW_QA==='1'){
  try{assertSportsLiveFlowQaEnvironment(env);return true;}catch{return false;}
 }
 if(storeId==='store-lubymusic'&&MIXED_ENROLLMENT_PREVIEW_BRANCHES.includes(env.VERCEL_GIT_COMMIT_REF)){
  try{assertSportsRedesignPreviewEnvironment(env);return true;}catch{return false;}
 }
 // Exact integration Preview capability; this never authorizes a production release or importer.
 if(storeId==='store-lubymusic'&&env.VERCEL==='1'&&env.VERCEL_ENV==='preview'&&[SCHEDULE_CONFLICT_PREVIEW_BRANCH,'review/plan-management-sports-performance','fix/silverlily-calendar-loading-20261031'].includes(env.VERCEL_GIT_COMMIT_REF)&&env.VERCEL_GIT_REPO_OWNER==='rock7652-beep'&&env.VERCEL_GIT_REPO_SLUG==='steamfoot-booking'&&!env.WORKERS_CI_BRANCH&&!env.CF_PAGES_BRANCH&&[env.DATABASE_URL,env.DIRECT_URL].every(isMusicOpeningDatabase))return true;
 if(storeId==='store-lubymusic'&&env.VERCEL==='1'){
  try{assertMusicOpeningPreviewEnvironment(env);return true;}catch{}
 }
 const configured=(env.MUSIC_NATIVE_WORKFLOW_STORE_IDS??'').split(',').map(s=>s.trim()).filter(Boolean);
 if(!configured.includes(storeId))return false;
 try{return !!assertMusicNativeReleaseEnvironment(env);}catch{return false;}
}
/** Read/filter sealed preview data on either reviewed branch; never authorizes an importer. */
export function assertMusicPreviewDataReviewEnvironment(env){
 if([PLAN_GRID_MAKEUP_PREVIEW_BRANCH,"fix/steam-group-partial-makeup",CUSTOMER_PRIMARY_PREVIEW_BRANCH,STEAM_TRANSACTION_REPLACEMENT_PREVIEW_BRANCH,CUSTOMER_PROFILE_MOBILE_PREVIEW_BRANCH,CUSTOMER_PROFILE_DENSITY_PREVIEW_BRANCH,CUSTOMER_PROFILE_PREVIEW_BRANCH].includes(env.VERCEL_GIT_COMMIT_REF)){
  assertSportsRedesignPreviewEnvironment(env);
  return;
 }
 if(MIXED_ENROLLMENT_PREVIEW_BRANCHES.includes(env.VERCEL_GIT_COMMIT_REF)){
  assertSportsRedesignPreviewEnvironment(env);
  return;
 }
 if(env.VERCEL_GIT_COMMIT_REF===MUSIC_RELEASE_BRANCH){
  if(assertMusicNativeReleaseEnvironment(env)!=='preview')throw Error('Music data review requires isolated preview');
  return;
 }
 assertMusicOpeningPreviewEnvironment(env);
}

import {expect,it} from "vitest";
import {assertReviewedReleaseEnvironment} from "../../scripts/consultation-preview-scope.mjs";
import {OPS_CENTER_PREVIEW_BRANCH} from "../../scripts/sports-shared-card-preview-scope.mjs";
import {assertTeachingPreviewPackaging} from "../../scripts/teaching-preview-packaging.mjs";
const db="postgresql://postgres:synthetic@db.ttworfzgwejdeolegkxl.supabase.co:5432/postgres";
const env={VERCEL:"1",VERCEL_ENV:"preview",VERCEL_PROJECT_ID:"prj_EAXZKpdoYgLciwH9FTvLJZxuR8iR",VERCEL_GIT_COMMIT_REF:OPS_CENTER_PREVIEW_BRANCH,
 VERCEL_GIT_REPO_OWNER:"rock7652-beep",VERCEL_GIT_REPO_SLUG:"steamfoot-booking",DATABASE_URL:db,DIRECT_URL:db,BRAND_AI_ENABLED:"0",BEAUTY_NOTIFICATIONS_ENABLED:"0"};
it("builds this branch only as an isolated Preview",()=>{
 expect(()=>assertReviewedReleaseEnvironment(env)).not.toThrow();
 expect(()=>assertTeachingPreviewPackaging(env,"/vercel/path0")).not.toThrow();
});
it.each([
 {DATABASE_URL:db.replace("ttworfzgwejdeolegkxl","qijlnhtpbintanzpxkvf")},{DIRECT_URL:""},{VERCEL_ENV:"production"},
 {BRAND_AI_ENABLED:"1"},{BEAUTY_NOTIFICATIONS_ENABLED:"1"},{OPENAI_API_KEY:"x"},{LINE_DELIVERY_RESUME_AT:"x"},{PRODUCTION_MIGRATION_TARGET:"x"},{VERCEL_GIT_REPO_OWNER:"other"},
])("refuses %o",change=>expect(()=>assertReviewedReleaseEnvironment({...env,...change})).toThrow());

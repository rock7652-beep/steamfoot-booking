import "server-only";
import {NextResponse} from "next/server";
import {prisma} from "@/lib/db";
import {failedCount,parseFailures,quotaOnly,type RunOutcome} from "@/lib/ops-run";
import {runReason} from "./ops-diagnosis";

// Independent of successful runs. The backup reminder route records the same job as the main route.
export const monitoredMinutes:Record<string,number>={
  "customer-messages":1,"brand-ai-memory-cleanup":10,"incomplete-service-reminders":15,
  "beauty-notifications":5,"human-support-reminders":5,"operation-audit-retry":5,
  "plan-activation-notifications":5,"session-balance-retry":5,"trial-care":5,
  "audit-retention":1440,"marketing-usage":1440,"daily-action-digest":1440,"store-manager-report":1440,
  reminders:1440,"course-coach-notifications":5,
};
const deadline=(minutes:number)=>minutes+Math.min(minutes*2,60)+15;
export const expectedJobs=JSON.stringify(Object.entries(monitoredMinutes).map(([job,n])=>({job,minutes:deadline(n)})));

const beatId=(job:string)=>`beat:${job}`;
export const OPS_BEAT=beatId("operation-audit-retry");

/**
 * Scheduled jobs in the existing CronRunLog: one row per job for its last good run, carrying when silence becomes an
 * incident, and one row per hour that had failures, whose finishedAt is the latest one: failing is not silence. That row
 * keeps the counts, stages and reasons of the hour's latest failing run. A run stopped only by a store's LINE quota has its
 * own row, so it never hides a failure of the job itself. PARTIAL: some work was done, or LINE quota was the only obstacle.
 * Best effort: a heartbeat never changes the job's result.
 */
async function beat(job:string,everyMinutes:number,ok:boolean,run:RunOutcome|null){
  if(!ok){
    const onlyQuota=!!run&&quotaOnly(run.failures);
    const status=run&&(run.sent>0||onlyQuota)?"PARTIAL":"FAILED";
    const summary=JSON.stringify({failures:run?.failures??[]});
    await prisma.$executeRaw`INSERT INTO "CronRunLog"(id,"jobName","startedAt","finishedAt",status,sent,skipped,failed,summary)
      VALUES (${`beat-fail:${job}:${onlyQuota?"quota:":""}`}||to_char(timezone('UTC',now()),'YYYYMMDDHH24'),${job},timezone('UTC',now()),timezone('UTC',now()),
        ${status}::text::"CronRunStatus",${run?.sent??null}::int,${run?.skipped??null}::int,${run?failedCount(run.failures):null}::int,${summary}::jsonb)
      ON CONFLICT (id) DO UPDATE SET "finishedAt"=EXCLUDED."finishedAt",status=EXCLUDED.status,sent=EXCLUDED.sent,
        skipped=EXCLUDED.skipped,failed=EXCLUDED.failed,summary=EXCLUDED.summary`;
    return;
  }
  const summary=JSON.stringify({lateAfterMinutes:deadline(everyMinutes)});
  await prisma.$executeRaw`INSERT INTO "CronRunLog"(id,"jobName","startedAt","finishedAt",status,summary)
    VALUES (${beatId(job)},${job},timezone('UTC',now()),timezone('UTC',now()),'OK',${summary}::jsonb)
    ON CONFLICT (id) DO UPDATE SET "startedAt"=EXCLUDED."startedAt","finishedAt"=EXCLUDED."finishedAt",summary=EXCLUDED.summary
    WHERE "CronRunLog"."startedAt"<EXCLUDED."startedAt"-interval '4 minutes'`;
}
/**
 * A cron route's answer: its own result plus what the heartbeat may keep. A run stopped only by a store's LINE quota
 * answers 200, because the job works; ok stays false.
 */
export function runResponse(body:object,run:RunOutcome){
  const ok=!run.failures.length;
  return NextResponse.json({ok,...body,run},{status:ok||quotaOnly(run.failures)?200:500});
}
export const thrownRun=(error:unknown):RunOutcome=>({sent:0,skipped:0,failures:[{stage:"TASK",code:runReason(error),count:1}]});

/** What the route reported, reduced to numbers and listed codes. Null when it reported nothing. */
async function reported(response:Response|undefined):Promise<RunOutcome|null>{
  const body=await response?.clone().json().catch(()=>null) as {run?:{sent?:unknown;skipped?:unknown;failures?:unknown}}|null|undefined;
  if(!body?.run)return null;
  const n=(v:unknown)=>Number.isInteger(v)?v as number:0;
  return {sent:n(body.run.sent),skipped:n(body.run.skipped),failures:parseFailures(body.run.failures)};
}

/** Wraps a cron route. Jobs that already write their own CronRunLog run do not need it. */
export function withOpsHeartbeat<R extends Request>(job:string,everyMinutes:number,handler:(request:R)=>Promise<Response>){
  return async(request:R):Promise<Response>=>{
    let response:Response|undefined,thrown:RunOutcome|null=null;
    try{return response=await handler(request);}
    catch(error){thrown=thrownRun(error);throw error;}
    finally{
      const status=response?.status??500;
      if(process.env.VERCEL_ENV==="production"&&status!==401&&status!==403){
        try{
          const run=thrown??await reported(response);
          await beat(job,everyMinutes,status<500&&!run?.failures.length,run);
        }
        catch{console.error("[OpsHeartbeat] write failed",{job});}
      }
    }
  };
}

import "server-only";
import {prisma} from "@/lib/db";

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
 * incident, and one FAILED row per hour of failure, whose finishedAt is the latest one: failing is not silence.
 * Best effort: a heartbeat never changes the job's result.
 */
async function beat(job:string,everyMinutes:number,ok:boolean){
  if(!ok){
    await prisma.$executeRaw`INSERT INTO "CronRunLog"(id,"jobName","startedAt","finishedAt",status)
      VALUES (${`beat-fail:${job}:`}||to_char(timezone('UTC',now()),'YYYYMMDDHH24'),${job},timezone('UTC',now()),timezone('UTC',now()),'FAILED')
      ON CONFLICT (id) DO UPDATE SET "finishedAt"=EXCLUDED."finishedAt"`;
    return;
  }
  const summary=JSON.stringify({lateAfterMinutes:deadline(everyMinutes)});
  await prisma.$executeRaw`INSERT INTO "CronRunLog"(id,"jobName","startedAt","finishedAt",status,summary)
    VALUES (${beatId(job)},${job},timezone('UTC',now()),timezone('UTC',now()),'OK',${summary}::jsonb)
    ON CONFLICT (id) DO UPDATE SET "startedAt"=EXCLUDED."startedAt","finishedAt"=EXCLUDED."finishedAt",summary=EXCLUDED.summary
    WHERE "CronRunLog"."startedAt"<EXCLUDED."startedAt"-interval '4 minutes'`;
}

/** Wraps a cron route. Jobs that already write their own CronRunLog run do not need it. */
export function withOpsHeartbeat<R extends Request>(job:string,everyMinutes:number,handler:(request:R)=>Promise<Response>){
  return async(request:R):Promise<Response>=>{
    let response:Response|undefined;
    try{return response=await handler(request);}
    finally{
      const status=response?.status??500;
      if(process.env.VERCEL_ENV==="production"&&status!==401&&status!==403){
        try{await beat(job,everyMinutes,status<500);}
        catch{console.error("[OpsHeartbeat] write failed",{job});}
      }
    }
  };
}

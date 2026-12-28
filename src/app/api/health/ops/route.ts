import {collectorState,groupOps,incidentStatus,playbookOf} from "@/lib/ops-incident";
import {readOpsHealth} from "@/server/services/ops-incident";

export const dynamic="force-dynamic";
/**
 * Independent check of the ops center itself, probed from outside Vercel like /api/health/reminders-cron and with the
 * same separate secret. 503 means nobody is watching: the collector stopped or the journal cannot be read.
 * Open incidents alone stay 200. No store, customer, message or actor leaves this route.
 */
export async function GET(request:Request){
 const secret=process.env.CRON_HEALTHCHECK_SECRET;
 if(!secret)return Response.json({error:"Healthcheck secret not configured"},{status:500});
 if(request.headers.get("authorization")!==`Bearer ${secret}`)return Response.json({error:"Unauthorized"},{status:401});
 try{
  const {heartbeat,rows}=await readOpsHealth();
  const running=collectorState(heartbeat)==="running";
  const incidents=rows.filter(r=>!r.closed).map(r=>{
   const {level,certainty}=playbookOf(r);
   return {cause:r.cause,level,certainty,state:groupOps(r),status:incidentStatus(r),count:r.count,cycle:r.cycle,last:r.last};
  });
  return Response.json({ok:running,healthy:running,reason:running?undefined:"COLLECTOR_STOPPED",heartbeat,incidents},{status:running?200:503});
 }catch{
  return Response.json({ok:false,healthy:false,reason:"JOURNAL_UNAVAILABLE"},{status:503});
 }
}

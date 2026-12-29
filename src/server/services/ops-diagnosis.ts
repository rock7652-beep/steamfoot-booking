import "server-only";
import {calendarIncident} from "@/lib/calendar-incident";
import {AppError} from "@/lib/errors";
import {isLineQuotaExceeded} from "@/lib/line-quota-policy";
import {LINE_TOKEN_NOT_CONFIGURED_ERROR} from "@/lib/line-config";
import {addFailure,failedCount,runReasons,type RunFailure,type RunReason} from "@/lib/ops-run";

// Local nearest-prototype classifier. No raw message is returned, transmitted,
// persisted in the journal or used to authorize a write.
const examples=[
 ["POOL_WAIT","timed out fetching a new connection from the connection pool"],
 ["TX_EXPIRED","transaction already closed expired transaction timeout"],
 ["TX_LOST","transaction api error transaction not found"],
 ["RATE","too many requests rate limit exceeded 429"],
 ["RATE","rate limit reached requests per minute"],
 ["NETWORK","connect etimedout network timeout"],
 ["NETWORK","connection reset by peer econnreset"],
 ["NETWORK","getaddrinfo enotfound dns lookup failed"],
 ["PERMISSION","permission denied for table insufficient privilege"],
 ["UNIQUE_VIOLATION","unique constraint failed on the fields"],
 ["FK_VIOLATION","foreign key constraint violated"],
 ["ENV_MISSING","environment variable not found"],
] as const;
const words=(s:string)=>new Set(s.toLowerCase().match(/[a-z0-9]+/g));
const index=examples.map(([code,s])=>({code,tokens:words(s)}));
export function inferCause(message:string){
 const exact=calendarIncident(message);
 if(exact)return exact;
 const input=words(message.slice(0,1200));
 const scores=new Map<string,number>();
 for(const {code,tokens} of index){
  const hits=[...tokens].filter(w=>input.has(w)).length;
  if(hits<3)continue;
  const score=hits/Math.sqrt(tokens.size*input.size);
  scores.set(code,Math.max(score,scores.get(code)??0));
 }
 const [best,next]=[...scores].sort((a,b)=>b[1]-a[1]);
 if(!best||best[1]<0.58||(next&&(next[1]>=0.58||best[1]-next[1]<0.12)))return null;
 return best[0];
}

/** The reason a scheduled run keeps for an exception. The message itself is never stored. */
export function runReason(error:unknown):RunReason{
 if(error instanceof AppError&&["FORBIDDEN","UNAUTHORIZED"].includes(error.code))return "PERMISSION";
 const code=inferCause(error instanceof Error?error.message:typeof error==="string"?error:"");
 return code&&Object.hasOwn(runReasons,code)?code as RunReason:"UNKNOWN";
}
/** The reason LINE did not take a message, from pushMessage's result or the error text a log keeps. */
export function lineReason(result:{error?:string|null;errorType?:string}):RunReason{
 const error=result.error??"";
 if(isLineQuotaExceeded(error))return "LINE_QUOTA";
 if(result.errorType==="delivery_paused"||result.errorType==="preview_blocked")return "LINE_PAUSED";
 if(error===LINE_TOKEN_NOT_CONFIGURED_ERROR)return "LINE_CONFIG";
 return /^LINE API \d/.test(error)?"LINE_REJECTED":"LINE_UNCONFIRMED";
}

type ReminderSide={error?:string;failed?:number;details?:Array<{status:string;error?:string}>;failures?:RunFailure[];stores?:Array<{status:string;reason?:string}>};
/** The daily reminder run's own results as stages and reasons; no recipient, booking or store is kept. */
export function reminderFailures(results:Record<string,unknown>):RunFailure[]{
 const list:RunFailure[]=[];
 for(const [task,value] of Object.entries(results)){
  if(!value||typeof value!=="object")continue;
  const side=value as ReminderSide;
  if(side.error)addFailure(list,task==="reminders"||task==="courseReminders"?"READ":"TASK",runReason(side.error));
  if(task!=="reminders"&&task!=="courseReminders")continue;
  const known=side.failures??side.details?.filter(d=>d.status==="FAILED").map(d=>({stage:"DELIVER" as const,code:lineReason(d),count:1}))??[];
  for(const f of known)addFailure(list,f.stage,f.code,f.count);
  const unknown=(side.failed??0)-failedCount(known);
  if(unknown>0)addFailure(list,"DELIVER","UNKNOWN",unknown);
  for(const s of side.stores??[])if(s.status==="FAILED")addFailure(list,"READ",runReason(s.reason));
 }
 return list;
}

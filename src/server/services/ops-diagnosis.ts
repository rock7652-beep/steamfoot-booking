import "server-only";
import {calendarIncident} from "@/lib/calendar-incident";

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

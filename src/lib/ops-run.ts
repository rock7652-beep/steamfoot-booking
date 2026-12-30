/**
 * What a scheduled run may keep about its failures: a stage, a reason from this list and a count. Never a message,
 * a name, a store or an id, so it is safe in CronRunLog and on the HQ page.
 */
export const runStages={READ:"讀取資料",DELIVER:"發送通知",RECEIVABLES:"核對應收",TASK:"其他工作"} as const;
export const runReasons={
  LINE_QUOTA:"LINE 每月額度已用完",LINE_REJECTED:"LINE 拒絕發送",LINE_UNCONFIRMED:"LINE 沒有回應，結果未確認",
  LINE_CONFIG:"LINE 尚未設定",LINE_PAUSED:"發送已暫停",IN_PROGRESS:"前一次發送結果未確認，不重送",
  POOL_WAIT:"等待資料庫連線逾時",TX_EXPIRED:"資料庫交易逾時",TX_LOST:"資料庫交易失效",READINESS_CHECK:"就緒檢查未通過",
  PERMISSION:"被權限或模組檢查擋下",NETWORK:"網路連線失敗",RATE:"呼叫太頻繁",ENV_MISSING:"缺少系統設定",
  UNIQUE_VIOLATION:"資料重複",FK_VIOLATION:"關聯資料不存在",UNKNOWN:"原因不明",
} as const;
export type RunStage=keyof typeof runStages;
export type RunReason=keyof typeof runReasons;
export type RunFailure={stage:RunStage;code:RunReason;count:number};
/** sent and failed count messages; a store that failed before anything could be sent counts once. */
export type RunOutcome={sent:number;skipped:number;failures:RunFailure[]};

/** A manager notice that did not reach everyone, as run failures. Without reasons the cause stays unknown. */
export function addDelivery(list:RunFailure[],d:{status:string;failedCount?:number;reasons?:RunReason[]}){
  const codes=d.reasons??Array<RunReason>(d.status==="failed"?1:d.status==="sent"?d.failedCount??0:0).fill("UNKNOWN");
  for(const code of codes)addFailure(list,"DELIVER",code);
}
export function addFailure(list:RunFailure[],stage:RunStage,code:RunReason,count=1){
  const same=list.find(f=>f.stage===stage&&f.code===code);
  if(same)same.count+=count;else list.push({stage,code,count});
}
export const failedCount=(list:RunFailure[])=>list.reduce((n,f)=>n+f.count,0);
/** The job itself worked; the store's LINE account has no messages left. That already has its own incident. */
export const quotaOnly=(list:RunFailure[])=>list.length>0&&list.every(f=>f.code==="LINE_QUOTA");

const outside:RunReason[]=["LINE_QUOTA","LINE_REJECTED","LINE_UNCONFIRMED","LINE_CONFIG","LINE_PAUSED","NETWORK","RATE"];
/** Our own code or data stopped the run, as opposed to LINE or another service refusing it. */
export const isDefect=(f:RunFailure)=>!outside.includes(f.code)&&(f.stage!=="DELIVER"||!["UNKNOWN","IN_PROGRESS"].includes(f.code));

/** Stored rows are read back through the same list; anything else is dropped. */
export function parseFailures(value:unknown):RunFailure[]{
  if(!Array.isArray(value))return [];
  return value.flatMap(f=>f&&typeof f==="object"&&Object.hasOwn(runStages,f.stage)&&Object.hasOwn(runReasons,f.code)&&Number.isInteger(f.count)&&f.count>0
    ?[{stage:f.stage as RunStage,code:f.code as RunReason,count:f.count as number}]:[]);
}
export const describeFailure=(f:RunFailure)=>`${runStages[f.stage]}：${runReasons[f.code]}（${f.count} 筆）`;

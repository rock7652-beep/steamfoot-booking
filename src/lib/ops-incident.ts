import {isDefect,type RunFailure} from "./ops-run";
import {FEATURE_EXPIRED,featureExpiryLabel,featureOfSource} from "./feature-expiry";
import {playbooks,type OpsCause,type Playbook} from "./ops-playbook";

export const firstCase = {
  id:"OPS-1800", title:"固定課同步與連線逾時",
  // Matched against the verified 31 original UTC events, never a broad date range.
  originalTimes:[1798122351261,1798122351277,1798122351285,1798122351302,1798122351324,1798122354086,1798122356336,1798122374882,1798122375004,1798122377301,1798122379455,1798180459381,1798180464045,1798180605611,1798180607276,1798180607545,1798180610120,1798210118635,1798210123704,1798210143554,1798210158545,1798210158571,1798210158599,1798210158627,1798210163639,1798210199143,1798210297296,1798304445197,1798304446708,1798304446839,1798304449801],
  signals:["POOL_WAIT","TX_EXPIRED","TX_LOST","READINESS_CHECK"],
} as const;

export type OpsHow="task"|"path"|"review";
export type OpsRow={
  source:string;code:string;scope:string;store:string|null;industry:string|null;
  cycle:number;count:number;first:Date;last:Date;recent?:Date[]|null;
  verified?:Date|null;closed?:Date|null;closures?:Date[]|null;how?:OpsHow|null;
  /** Failures of this incident that still have no proof of their own. */
  unsettled?:number;
  cause:OpsCause;
  /** Automatic retry gave up; a human has to look. */
  exhausted?:boolean;
  /** Retry state of the outstanding audit records in this incident cycle. */
  auditRetry?:"daily"|"stopped"|null;
  /** Later replies that tripped the same AI check and were corrected before sending. */
  repeats?:number;
  /** Prisma operation name only, never the message. */
  operation?:string|null;release?:string|null;
  /** The scheduled run behind this incident: its counts and listed reasons. */
  run?:{status:string;sent:number|null;skipped:number|null;failures:RunFailure[]}|null;
};
export type OpsGroup="待處理"|"修復中"|"觀察中"|"已結案";
export const labels:Record<string,string>={
  SLOW_OPERATION:"伺服器作業超過效能警戒線",
  AUDIT:"操作紀錄補寫",RUN:"排程執行失敗",LATE:"排程未按時執行",CALENDAR:firstCase.title,
  POOL_WAIT:"等待連線逾時",TX_EXPIRED:"交易過期",TX_LOST:"交易失效",READINESS_CHECK:"固定課就緒檢查",
  STORE_MISSING:"店舖資訊",ENV_MISSING:"系統設定",EXTERNAL_API:"外部服務",FK_VIOLATION:"資料關聯",MISSING_FIELD:"資料欄位",UNIQUE_VIOLATION:"重複資料",
  DB_CONNECTION:"資料庫連線",AUTH:"登入驗證",PERMISSION:"權限檢查",UNKNOWN:"待分類",
  LINE_QUOTA:"LINE 每月額度已用完",FAILED:"發送失敗",ERROR:"服務錯誤",
  OPERATION_CLAIM:"宣稱已操作但無紀錄",UNAPPROVED_PRICE:"報出未核准價格",AI_CHECK:"回覆未通過檢查",
  FEATURE_EXPIRED:"已到期",
};
const jobs:Record<string,string>={
  reminders:"每日提醒","course-coach-notifications":"教師通知","plan-activation-notifications":"方案開通通知","marketing-usage":"行銷用量",
  "session-balance-retry":"剩餘堂數通知","daily-action-digest":"每日待辦摘要","store-manager-report":"店長日報","human-support-reminders":"真人客服提醒",
  "incomplete-service-reminders":"未完成服務提醒","trial-care":"關懷訊息","operation-audit-retry":"維運檢查","audit-retention":"操作紀錄保存",
  "beauty-notifications":"美業通知","customer-messages":"顧客訊息","brand-ai-memory-cleanup":"AI 記憶清理",
  "feature-expiry":"功能到期檢查","feature-expiry-notice":"功能到期通知",
};
export function opsTitle(r:Pick<OpsRow,"source"|"code">){
  const label=labels[r.code]??"待核對";
  if(r.code==="LINE_QUOTA"||r.code==="CALENDAR"||r.code==="AUDIT")return label;
  if(r.code===FEATURE_EXPIRED)return `${featureExpiryLabel(featureOfSource(r.source))} · ${label}`;
  const source=r.source.startsWith("排程 · ")?jobs[r.source.slice(5)]??r.source.slice(5):r.source;
  return `${source} · ${label}`;
}
export function opsVisible(role:string,scope:string|null,storeView:boolean){
  return role==="ADMIN" && scope===null && !storeView;
}

const RETRIED=new Set(["剩餘堂數","方案啟用"]);
const DB_CODES=new Set(["POOL_WAIT","TX_EXPIRED","TX_LOST","DB_CONNECTION"]);
const CARD_NOTICES=new Set(["course-low-balance","course-used-up","course-expiry","course-trial-care"]);
export type OpsEvidence={hypothesis?:string|null;notice?:string|null;unconfirmed?:boolean;quotaOnly?:boolean;run?:RunFailure[]};
/** Deterministic rules only. No match means「證據不足」, never a guess. */
export function diagnose(r:{source:string;code:string},e:OpsEvidence={}):OpsCause{
  if(r.code==="LINE_QUOTA"||(r.code==="RUN"&&e.quotaOnly))return "LINE_QUOTA";
  if(r.code==="RUN"&&e.run?.some(isDefect))return "RUN_DEFECT";
  if(r.code==="CALENDAR"||r.code==="READINESS_CHECK")return "CALENDAR";
  if(r.code==="OPERATION_CLAIM")return "AI_CLAIM";
  if(r.code==="UNAPPROVED_PRICE")return "AI_PRICE";
  if(r.code==="ERROR")return /AI/.test(r.source)?"AI_SERVICE":"UNKNOWN";
  if(r.code==="FAILED"){
    if(e.unconfirmed&&e.notice&&CARD_NOTICES.has(e.notice))return "CARD_NOTICE_POOL";
    return RETRIED.has(r.source)?"NOTICE_RETRY":"MESSAGE";
  }
  const code=r.code==="UNKNOWN"?e.hypothesis??r.code:r.code;
  if(DB_CODES.has(code))return "DB_TRANSACTION";
  return Object.hasOwn(playbooks,code)?code as OpsCause:"UNKNOWN";
}
export function playbookOf(r:Pick<OpsRow,"cause">):Playbook{return playbooks[r.cause];}
export function ownerOf(r:Pick<OpsRow,"cause"|"scope">){return r.cause==="LINE_QUOTA"&&r.scope?"門市處理":"總部查核";}
/** The same open cause already has its own incident, e.g. reminders that failed only on an exhausted LINE quota. */
export function followsAnother(r:OpsRow,rows:OpsRow[]){
  return !r.closed&&r.cause==="LINE_QUOTA"&&r.code!=="LINE_QUOTA"&&rows.some(o=>o.code==="LINE_QUOTA"&&!o.closed);
}
export function groupOps(r:OpsRow,now=Date.now()):OpsGroup{
  if(r.closed)return "已結案";
  // The same operation has worked again once; the second check a day later decides.
  if(r.verified)return "觀察中";
  if(playbookOf(r).level!=="L1"||r.exhausted||r.auditRetry==="daily"||r.cycle>=3)return "待處理";
  // An L1 item without any proof a day after this cycle began is no longer repairing itself.
  return now-r.first.getTime()<86400000?"修復中":"待處理";
}
export function incidentStatus(r:OpsRow,now=Date.now()){
  const group=groupOps(r,now);
  if(group==="已結案")return r.how==="task"?"已自動修復":r.how==="review"?"人工確認結案":"已恢復";
  if(group!=="待處理")return group;
  if(ownerOf(r)==="門市處理")return "待店長處理";
  if(r.auditRetry==="stopped")return "重試已停止 · 待總部查核";
  if(r.auditRetry==="daily")return "每日重試中 · 待總部查核";
  if(r.cycle>=3)return "多次復發";
  return r.cycle>1?"復發重開":r.exhausted?"自動修復未成功":"待處理";
}
/** HQ closes only what waits for a person; repairing and observed incidents prove themselves. */
export function reviewable(r:OpsRow,now=Date.now()){return groupOps(r,now)==="待處理";}

export type OpsClosure={cause:OpsCause;how:OpsHow|null;first:Date;closed:Date|null;cycle:number;open:OpsGroup|null};
/** Real counts only. Natural recovery and human closures never count as automatic repair. */
export function opsStats(rows:OpsClosure[],days:number,now=Date.now()){
  const since=now-days*86400000;
  const closed=rows.filter(r=>r.closed&&r.closed.getTime()>=since);
  const auto=closed.filter(r=>r.how==="task");
  const gaveUp=rows.filter(r=>!r.closed&&r.open==="待處理"&&playbooks[r.cause].level==="L1").length;
  return {
    auto:auto.length,natural:closed.filter(r=>r.how==="path").length,review:closed.filter(r=>r.how==="review").length,
    recurred:rows.filter(r=>r.cycle>1&&r.first.getTime()>=since).length,
    /** null: nothing was attempted, so there is no rate to show. */
    rate:auto.length+gaveUp?Math.round(auto.length/(auto.length+gaveUp)*100):null,
    minutes:auto.length?Math.round(auto.reduce((n,r)=>n+(r.closed!.getTime()-r.first.getTime()),0)/auto.length/60000):null,
  };
}
/** The collector runs every five minutes; without a heartbeat an empty list would look healthy. */
export const OPS_STALE_MS=20*60000;
export function collectorState(heartbeat:Date|null,now=Date.now()){
  return heartbeat&&now-heartbeat.getTime()<=OPS_STALE_MS?"running" as const:"stopped" as const;
}

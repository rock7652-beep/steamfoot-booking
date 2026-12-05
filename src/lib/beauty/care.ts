type Card={closedAt:string|null;expiresAt:string;remaining:number;held:number};
type Plan={lowBalanceEnabled?:boolean;lowBalanceThreshold?:number|null};
/** 美業 顧客關懷「方案即將到期」: plans with sessions left that expire within this many days. */
export const BEAUTY_EXPIRING_PLAN_DAYS=14;
export function beautyCareCardMatches(card:Card,plan:Plan|undefined,now:number,kind:'low'|'expiring'){
 const expiry=Date.parse(card.expiresAt);
 if(card.closedAt||expiry<=now)return false;
 if(kind==='expiring')return card.remaining>0&&expiry<=now+BEAUTY_EXPIRING_PLAN_DAYS*86400000;
 return !!plan?.lowBalanceEnabled&&Math.max(0,card.remaining-card.held)<=(plan.lowBalanceThreshold??0);
}

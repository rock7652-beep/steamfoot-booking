import type {StoreNoticeItem} from "./store-notices";
/** Shared with the AI 數位店長日報: an open customer request older than this is 「超過 24 小時」. */
export const STALE_REQUEST_HOURS=24;
export function isStaleRequest(n:Pick<StoreNoticeItem,"requestCreatedAt"|"createdAt">,now=Date.now()){
 const at=Date.parse(n.requestCreatedAt??n.createdAt);
 return Number.isFinite(at)&&now-at>=STALE_REQUEST_HOURS*3_600_000;
}
/**
 * Order of the pinned 顧客需求 section (most urgent first): waiting over 24 hours, then 待處理 before 處理中, then the
 * longest waiting first. Same order on the server and after a status change or 復原 in the panel.
 */
export function sortOpenRequests<T extends Pick<StoreNoticeItem,"id"|"requestStatus"|"requestCreatedAt"|"createdAt">>(list:T[],now=Date.now()):T[]{
 const at=(n:T)=>{const t=Date.parse(n.requestCreatedAt??n.createdAt);return Number.isFinite(t)?t:0;};
 return [...list].sort((a,b)=>Number(isStaleRequest(b,now))-Number(isStaleRequest(a,now))
  ||Number(a.requestStatus==="IN_PROGRESS")-Number(b.requestStatus==="IN_PROGRESS")
  ||at(a)-at(b)||(a.id<b.id?-1:a.id>b.id?1:0));
}
/** The pinned list's name and need, split for display: the name in bold, the need in normal weight. */
export function splitNoticeName(text:string):{name:string;detail:string}{
 const i=text.indexOf("｜");
 return i<0?{name:text,detail:""}:{name:text.slice(0,i),detail:text.slice(i+1)};
}

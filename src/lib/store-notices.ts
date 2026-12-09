import type {CourseNoticeItem} from "./course-store-notices";
import type {NoticeReadTiming} from './notice-read-performance';
export type InitialStoreNoticeSummary={storeId:string;count:number;latestAt:string|null;readTiming?:NoticeReadTiming};
export const STORE_NOTICE_LABELS={BOOKING:"預約",LEAVE:"請假",CANCEL:"取消",MOVE:"改期",STOP:"停課",RESTORE:"恢復",UPDATE:"修改預約",COMPLETE:"完成服務",NO_SHOW:"未到",PAYMENT:"待核帳",RECEIVABLE:"待收款",LEAD:"待處理",SUPPORT:"待接手",VIP:"待聯繫",REMINDER:"待處理",DIGEST:"今日待辦",REQUEST:"顧客需求"} as const;
// Compatibility transport: list `handled` selects history, while item handledAt/handledByName and mark `handled` represent read state.
// Database handledAt remains business state and is never updated by UI read actions.
// Keep the course payload compatible while sharing presentation across modules.
// Customer requests (REQUEST) carry their own lifecycle; read state (handledAt above) never completes them.
export type StoreNoticeRequestStatus='PENDING'|'IN_PROGRESS'|'DONE';
/** How a closed (DONE) request was closed: 已處理 or 無需處理. */
export type StoreNoticeRequestOutcome='HANDLED'|'DISMISSED';
type RequestState={requestStatus:StoreNoticeRequestStatus;requestRevision:number;requestStatusAt:string|null;requestStatusByName:string|null;
 requestOutcome?:StoreNoticeRequestOutcome;requestRestoreTo?:Exclude<StoreNoticeRequestStatus,'DONE'>;requestHistory?:Array<{at:string;text:string}>;
 /** Read-only hint: the store executed a matching action after the request (never closes it). */
 requestEvidence?:string|null;
 /** When the customer first asked (the request row), for the pinned list's order and 超過 24 小時. */
 requestCreatedAt?:string};
export type StoreNoticeItem=Omit<CourseNoticeItem,"kind">&{kind:keyof typeof STORE_NOTICE_LABELS;targetId?:string;amountDue?:number}&Partial<RequestState>;
export type StoreNoticeRequestStatusResult={success:false;error:string}|{success:true;storeId:string;data:{id:string}&RequestState};
export type StoreNoticeLoadResult=({success:false;error:string}|{success:true;storeId:string;enabled:boolean;items:StoreNoticeItem[];count:number;canHandle:boolean;more:boolean;latestAt?:string|null;
 /** 最新消息 only, modules with customer requests: every open request, pinned above the list and kept out of `items`. */
 requests?:StoreNoticeItem[];requestCount?:number})&{readTiming?:NoticeReadTiming};
export type StoreNoticeMarkResult={success:false;error:string}|{success:true;storeId:string;data:{id:string;revision:number;handledAt:string|null;handledByName:string|null}};

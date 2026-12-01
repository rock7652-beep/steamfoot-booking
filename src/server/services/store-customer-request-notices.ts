import {prisma} from "@/lib/db";
import type {CustomerRequestStatus} from "@/lib/customer-request-categories";
/** Customer requests by reminder item id: open ones (待處理/處理中) stay in 最新消息 past the 10-day notice
 * retention until staff complete them; a completed one stays in history for 10 days after completion.
 * Before the request table exists (migration not yet applied) the reminder center works as before. */
export async function readCustomerRequestNoticeState(storeId:string,retainedAfter:Date){
 try{
  const rows=await prisma.$queryRaw<Array<{id:string;status:CustomerRequestStatus}>>`SELECT n.id,r.status FROM public."StoreCustomerRequest" r JOIN public."DigitalManagerNotice" n ON n."storeId"=r."storeId" AND n."eventKey"='customer-request:'||r.id AND n."eventType"='CUSTOMER_REQUEST' WHERE r."storeId"=${storeId} AND (r.status<>'DONE' OR r."statusChangedAt">${retainedAfter})`;
  return {open:rows.filter(r=>r.status!=='DONE').map(r=>r.id),done:rows.filter(r=>r.status==='DONE').map(r=>r.id)};
 }catch(e){
  if(e instanceof Error&&/StoreCustomerRequest/.test(e.message)&&/does not exist/.test(e.message))return {open:[] as string[],done:[] as string[]};
  throw e;
 }
}

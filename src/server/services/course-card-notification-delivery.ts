import {isLineDeliveryEventCurrent,lineDeliveryResumeAt} from "@/lib/line-delivery-pause";
import type { Prisma } from "@prisma/client";
import { monthRange,toLocalMonthStr } from "@/lib/date-utils";
import { isPreviewExternalIntegrationBlocked } from "@/lib/runtime-env";
import { getStoreForPlanByStoreId } from "@/lib/store-plan";
import { checkReminderSendLimit } from "@/lib/usage-gate";
import { pushMessage,pushSteamButlerMessage,type LineMessage } from "@/lib/line";
import { resolveCentralLineRecipientForCustomer } from "./central-line-recipient-loader";
import { resolveVerifiedReminderLineRoute } from "./verified-reminder-line-route";
import { rememberDeliveredNoticeQuotesLater } from "./care-notice-quotes";

/** Shared channel, preview, quota and identity policy for course card notifications. Caller holds store lock. */
export async function deliverCourseCardNotification(tx:Prisma.TransactionClient,input:{
  id:string;storeId:string;person:{id:string;lineUserId:string|null;lineLinkStatus:string};messages:LineMessage[];retryKey:string;now:Date;eventCreatedAt?:Date;transactionScoped?:boolean;
  /** A customer care notice: keep its delivered original for the butler (E7). Staff notices are not archived. */
  customerNotice?:true;
}) {
  const {id,storeId,person,messages,retryKey,now}=input;
  const skip=async(reason:string)=>{await tx.messageLog.update({where:{id},data:{status:"SKIPPED",errorMessage:reason}});return "SKIPPED" as const;};
  if(isPreviewExternalIntegrationBlocked()) return skip("隔離預覽未向外發送；不代表 LINE 送達");
  const range=monthRange(toLocalMonthStr(now));
  const count=await tx.messageLog.count({where:input.transactionScoped?{storeId,id:{not:id},OR:[{status:"SENT",sentAt:{gte:range.start,lte:range.end}},{status:"PENDING",createdAt:{gte:range.start,lte:range.end}}]}:{storeId,status:"SENT",sentAt:{gte:range.start,lte:range.end}}});
  if(!checkReminderSendLimit(await (input.transactionScoped?getStoreForPlanByStoreId(storeId,tx):getStoreForPlanByStoreId(storeId)),count).allowed) return skip("已達本月提醒額度");
  const recipient=await (input.transactionScoped?resolveCentralLineRecipientForCustomer(person.id,storeId,tx):resolveCentralLineRecipientForCustomer(person.id,storeId));
  const route=input.transactionScoped?await resolveVerifiedReminderLineRoute(storeId,person.lineLinkStatus==="LINKED"?person.lineUserId:null,recipient,person.id,tx):await resolveVerifiedReminderLineRoute(storeId,person.lineLinkStatus==="LINKED"?person.lineUserId:null,recipient,person.id);
  if(route.status==="BLOCKED") return skip(`LINE 身分未確認：${route.reason}`);
  const eventCreatedAt=input.eventCreatedAt??(lineDeliveryResumeAt()?(await tx.messageLog.findUnique({where:{id},select:{createdAt:true}}))?.createdAt:now);
  if(!isLineDeliveryEventCurrent(eventCreatedAt))return skip("停發期間的舊通知不補發");
  const result=route.channel==="STORE"?await pushMessage(storeId, route.recipientLineUserId, messages, retryKey, eventCreatedAt):await pushSteamButlerMessage(route.recipientLineUserId, messages, retryKey, eventCreatedAt);
  const uncertain=input.transactionScoped&&!result.success&&!result.httpStatus&&result.errorType!=="line_api_rejected";
  await tx.messageLog.update({where:{id},data:{status:result.success?"SENT":uncertain?"PENDING":"FAILED",lineRoute:route.channel,sentAt:result.success?now:null,errorMessage:result.success?null:result.error}});
  // E7: archive the delivered original after the response, never on the main client inside this store-locked transaction.
  if(input.customerNotice&&route.channel==="STORE") await rememberDeliveredNoticeQuotesLater({storeId,lineUserId:route.recipientLineUserId,messages,result});
  return result.success?"SENT" as const:"FAILED" as const;
}

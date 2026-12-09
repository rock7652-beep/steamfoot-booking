import "server-only";
import {createHash} from "node:crypto";
import type {Prisma} from "../../../generated/course-client";
import {AppError} from "@/lib/errors";
import {dayRange,toLocalMonthStr} from "@/lib/date-utils";
import type {CourseFeeHistoryInput,CourseFeeHistoryPreview} from "@/lib/course-fee-history-correction";
import {readTeacherFeeSeats,capturedTeacherFee} from "./course-teacher-fee";
import {refreshCourseSettlementMonths} from "./course-financial-recalculation";
type Client=Pick<Prisma.TransactionClient,"$queryRaw"|"$executeRaw">;
type Actor={storeId:string;userId:string};
type Row={id:string;staffId:string;startsAt:Date;endsAt:Date;rule:Record<string,unknown>;revision:number;durationMinutes:number;teacherAttendance:string;cancelledAt:null;musicPricePerLesson:number|null;musicTeacherFeeBase:number|null;musicTrialMode:string|null};
function correctedRule(row:Row,input:CourseFeeHistoryInput){
 // Explicit correction is scoped to this teacher/class/period. Preserve the price source and algorithm.
 const prior={...row.rule};delete prior.planRules;delete prior.tuitionRules;
 return {...prior,...input.rule,historicalFeeCorrection:true};
}
async function inspect(tx:Client,actor:Actor,input:CourseFeeHistoryInput){
 const people=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM "Staff" WHERE "storeId"=${actor.storeId} AND id=${input.staffId}`;
 if(!people.length)throw new AppError("NOT_FOUND","找不到本店授課人員");
 if(input.templateId){const items=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM "CourseTemplate" WHERE "storeId"=${actor.storeId} AND id=${input.templateId}`;if(!items.length)throw new AppError("NOT_FOUND","找不到本店課程");}
 const rows=await tx.$queryRaw<Row[]>`
  SELECT s.id,s."startsAt",s."endsAt",s."cancelledAt",s."teacherAttendance",c.*
  FROM "CourseSession" s JOIN "CourseCompensationSnapshot" c ON c."storeId"=s."storeId" AND c."sessionId"=s.id
  WHERE s."storeId"=${actor.storeId} AND c."staffId"=${input.staffId} AND s."cancelledAt" IS NULL
    AND s."startsAt">=${dayRange(input.from).start} AND s."startsAt"<=${dayRange(input.to).end}
    AND (${input.templateId??null}::text IS NULL OR s."templateId"=${input.templateId??null})
  ORDER BY s.id LIMIT 1001`;
 if(!rows.length)throw new AppError("NOT_FOUND","這段期間沒有可更正的課次");
 if(rows.length>1000)throw new AppError("VALIDATION","這段期間超過 1,000 堂，請縮小期間");
 const seats=await readTeacherFeeSeats(tx,actor.storeId,rows.map(r=>r.id));
 const payments=await tx.$queryRaw<Array<{id:string;sessionId:string;amount:number;voidedAt:Date|null}>>`
  SELECT id,"sessionId",amount,"voidedAt" FROM "CourseFeePayment"
  WHERE "storeId"=${actor.storeId} AND "sessionId"=ANY(${rows.map(r=>r.id)}::text[]) ORDER BY id`;
 let before=0,after=0;
 for(const row of rows){
  const prior=capturedTeacherFee(row,seats.get(row.id)??[]),next=capturedTeacherFee({...row,rule:correctedRule(row,input)},seats.get(row.id)??[]);
  if(prior.amount===null||next.amount===null||!Number.isSafeInteger(prior.amount)||!Number.isSafeInteger(next.amount))throw new AppError("CONFLICT","有課次金額待核對，請先核對原課次");
  before+=prior.amount;after+=next.amount;
 }
 const paid=payments.filter(p=>!p.voidedAt).reduce((s,p)=>s+p.amount,0);
 const fingerprint=createHash("sha256").update(JSON.stringify({input,rows,seats:[...seats],payments})).digest("hex");
 const preview:CourseFeeHistoryPreview={fingerprint,sessions:rows.length,months:[...new Set(rows.map(r=>toLocalMonthStr(r.startsAt)))].sort(),before,after,difference:after-before,paid,balance:after-paid};
 return {preview,rows};
}
export async function previewCourseFeeHistory(tx:Client,actor:Actor,input:CourseFeeHistoryInput){return (await inspect(tx,actor,input)).preview;}
/** Caller holds the common store lock; audit ID makes retries of the same immutable intent idempotent. */
export async function applyCourseFeeHistory(tx:Client,actor:Actor,input:CourseFeeHistoryInput,expectedFingerprint:string,requestKey:string){
 const auditId="course-fee-correction:"+requestKey;
 const intent=JSON.stringify({input,expectedFingerprint});
 const prior=await tx.$queryRaw<Array<{storeId:string;actorUserId:string;afterJson:{intent:string;preview:CourseFeeHistoryPreview}}>>`SELECT "storeId","actorUserId","afterJson" FROM "AuditLog" WHERE id=${auditId}`;
 if(prior.length){if(prior[0].storeId!==actor.storeId||prior[0].actorUserId!==actor.userId||prior[0].afterJson.intent!==intent)throw new AppError("CONFLICT","此更正請求已使用，請重新核對");return prior[0].afterJson.preview;}
 const {preview,rows}=await inspect(tx,actor,input);
 if(preview.fingerprint!==expectedFingerprint)throw new AppError("CONFLICT","課次或付款已有更新，請重新查看影響");
 for(const row of rows){await tx.$executeRaw`UPDATE "CourseCompensationSnapshot" SET rule=${JSON.stringify(correctedRule(row,input))}::jsonb,revision=revision+1 WHERE "storeId"=${actor.storeId} AND "sessionId"=${row.id}`;}
 await refreshCourseSettlementMonths(tx,actor,preview.months,"更正過去拆帳："+input.reason);
 await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","storeId",module,"targetType","targetId",action,summary,"beforeJson","afterJson")
  VALUES (${auditId},${actor.userId},${actor.storeId},'COURSE','CourseCompensationSnapshot',${input.staffId},'CORRECT_HISTORY',${input.reason},${JSON.stringify({rows})}::jsonb,${JSON.stringify({intent,preview})}::jsonb)`;
 return preview;
}

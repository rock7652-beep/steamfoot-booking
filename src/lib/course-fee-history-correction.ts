import {z} from "zod";
import {compensationRule} from "./course-compensation";
import {dayRange,toLocalDateStr} from "./date-utils";
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>toLocalDateStr(dayRange(v).start)===v,"日期不正確");
export const courseFeeHistoryInput=z.object({
 expectedStoreId:z.string().min(1).max(180),staffId:z.string().min(1).max(180),templateId:z.string().min(1).max(180).optional(),
 from:date,to:date,rule:compensationRule,reason:z.string().trim().min(1,"請填寫更正原因").max(500),
}).superRefine((v,c)=>{if(v.from>v.to)c.addIssue({code:"custom",path:["to"],message:"結束日期不可早於開始日期"});if(v.to>toLocalDateStr())c.addIssue({code:"custom",path:["to"],message:"歷史更正不能包含未來日期"});});
export type CourseFeeHistoryInput=z.infer<typeof courseFeeHistoryInput>;
export type CourseFeeHistoryPreview={fingerprint:string;sessions:number;months:string[];before:number;after:number;difference:number;paid:number;balance:number};

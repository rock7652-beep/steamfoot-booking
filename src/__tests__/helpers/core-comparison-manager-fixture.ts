// Deterministic comparison only. No model, network message, or production account.
import { appendFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { expect, it, vi } from "vitest";
import manifest from "../../../scripts/qa/brand-ai-quality/core-comparison-cases.json";
import type { prisma as Prisma } from "@/lib/db";
import { addTaiwanDuration, parseTaipeiDateTime, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";

const ids = manifest.cases.filter(x=>x.domain==="manager").map(x=>x.id);
type ManagerCase = {id:string; answer: string[]; records: Record<string,unknown>; inputSha256:string};
export function registerComparisonManager(enabled:boolean, seed:()=>Promise<void>, db:typeof Prisma, storeId:string) {
  const active = enabled && (process.env.STORE_AI_CORE_COMPARISON_DRY==="1" || process.env.STORE_AI_CORE_COMPARISON==="1");
  if (!active) return;
  if (ids.length!==10 || new Set(ids).size!==10) throw Error("COMPARISON_MANAGER_SCENARIOS_INVALID");
  for(const id of ids) it(`core comparison manager ${id}`,async()=>{
    await seed();
    const { buildStoreManagerReport, formatStoreManagerReport, staffReportView, redactStoreManagerReport } =
      await import("@/server/services/store-manager-report");
    const { completedStoreWork } = await import("@/server/services/store-ai-tool-facts");
    const { computeDaySlots } = await import("@/server/services/day-slot-availability");
    const day=toLocalDateStr(), yesterday=addTaiwanDuration(day,-1,"DAY"), tomorrow=addTaiwanDuration(day,1,"DAY");
    const now=parseTaipeiDateTime(day,"22:00")!, noon=parseTaipeiDateTime(day,"12:00")!;
    const at=(hour:string,date=day)=>parseTaipeiDateTime(date,hour)!;
    const answer:string[]=[];
    const records:Record<string,unknown>={};
    const report = () => buildStoreManagerReport(storeId,now,db,undefined,"steamfoot");
    const capture=async()=>{const r=await report();answer.push(formatStoreManagerReport(r).join("\n"));records.report=r;return r;};
    const log=(channel:"LINE"|"MSGR"|"TRIAL",diagnostics:NonNullable<Parameters<typeof db.storeAiTrialLog.create>[0]["data"]["diagnostics"]>,outcome:Parameters<typeof db.storeAiTrialLog.create>[0]["data"]["outcome"]="ANSWER",when=noon)=>db.storeAiTrialLog.create({
      data:{storeId,actorUserId:"owner-u",channel,outcome,createdAt:when,diagnostics}
    });
    const work=(name:string,result:Record<string,unknown>)=>({name,text:JSON.stringify(result)});
    const receipt=(calls:{name:string;text:string}[])=>completedStoreWork(calls);
    // Same fixture dates and business records, on the same synthetic schema.
    await db.shopConfig.create({data:{storeId,trialEnabled:true}});
    await db.businessHours.create({data:{storeId,dayOfWeek:parseTaiwanDateToDbDate(tomorrow).getUTCDay(),isOpen:true,
      openTime:"10:00",closeTime:"11:00",slotInterval:60,defaultCapacity:1}});
    const revenue=async(date:string,amount:number)=>db.transaction.create({data:{storeId,revenueStaffId:"staff-1",customerId:"cust-a",
      transactionType:"PACKAGE_PURCHASE",amount,createdAt:at("12:00",date),transactionDate:at("12:00",date)}});
    if(id==="M01"){
      const calls=[work("book_appointment",{executed:true}),work("book_appointment",{executed:false,needsCustomerConfirmation:true}),
        work("report_cannot_attend",{executed:true,action:"CANCEL"}),work("report_cannot_attend",{executed:true,action:"NO_SHOW_MAKEUP"}),
        work("report_cannot_attend",{executed:false,managerNotified:true}),work("relay_customer_request",{requestRecorded:true,alreadyRecorded:false,updated:false}),
        work("relay_customer_request",{requestRecorded:true,alreadyRecorded:true}),work("relay_customer_request",{requestRecorded:true,updated:true}),
        work("request_human_support",{handedOver:true,alreadyWaiting:false}),work("request_human_support",{handedOver:true,alreadyWaiting:true}),
        work("move_some_people",{executed:true,alreadyDone:true}),work("get_my_bookings",{bookings:[]})];
      records.receipts=calls;
      await log("LINE",{delivered:true,completed:receipt(calls)});
      const r=await capture();
      expect(r.ai?.completed).toMatchObject({booking_created:1,booking_cancelled:1,no_show_recorded:1,manager_notified:1,request_relayed:1,human_handoff:1});
      expect(r.ai?.completed.booking_moved).toBeUndefined();
    } else if(id==="M02" || id==="M10"){
      const slotModule=await import("@/server/services/day-slot-availability");
      const spy=vi.spyOn(slotModule,"computeDaySlots").mockRejectedValueOnce(Error("COMPARISON_SYNTHETIC_AVAILABILITY_FAILURE"));
      try{
        const failed=await report();
        answer.push(formatStoreManagerReport(failed).join("\n"));records.failed=failed;
        expect(failed.today.openSlots).toBeNull();expect(failed.today.seats).toBeNull();
      }finally{spy.mockRestore();}
      if(id==="M10"){
        await db.booking.create({data:{id:"comparison-full",storeId,customerId:"cust-a",bookingDate:parseTaiwanDateToDbDate(tomorrow),
          slotTime:"10:00",people:1,bookingStatus:"CONFIRMED",revenueStaffId:"staff-1",customerPlanWalletId:"wallet-a"}});
        await db.storeCustomerRequest.create({data:{storeId,requesterKey:"comparison-done",category:"EVENT_SIGNUP",summary:"合成暖心講座，已由店長結案",needKey:"comparison-done",status:"DONE",createdAt:noon,statusChangedAt:at("13:00")}});
        const slots=await computeDaySlots(storeId,tomorrow,{customer:true,allowPast:false});
        expect(slots.slots.length).toBeGreaterThan(0);expect(slots.slots.every(x=>x.available===0)).toBe(true);
        const r=await capture();expect(r.today.openSlots).toBe(0);expect(r.requests.open).toBe(0);
      }
    } else if(id==="M03" || id==="M08"){
      const all = {revenue:true,bookings:true,plans:true,ai:true,payments:true,care:true};
      const restricted=await staffReportView(storeId,{id:"staff-1",role:"OWNER"},async (_role,_staff,code)=>code!=="transaction.read");
      expect(restricted.revenue).toBe(false);
      expect(restricted.payments).toBe(false);
      if(id==="M03"){
        await revenue(day,18389);
        const r=await report();expect(r.yesterday.revenue).toBe(18389);
        answer.push(formatStoreManagerReport(r,all).join("\n"),formatStoreManagerReport(r,restricted).join("\n"));
        records.report=r;records.view=restricted;
        expect(answer[1]).not.toContain("NT$18,389");
      }else{
        await revenue(yesterday,18389);
        await db.businessHours.create({data:{storeId,dayOfWeek:parseTaiwanDateToDbDate(day).getUTCDay(),isOpen:false,openTime:"10:00",closeTime:"11:00"}});
        const old=await buildStoreManagerReport(storeId,at("22:00",yesterday),db,undefined,"steamfoot");
        const stored=formatStoreManagerReport(old,all).join("\n");
        expect(old.yesterday.revenue).toBe(18389);
        const current=await report();
        const safe=redactStoreManagerReport(stored,restricted);
        answer.push(stored,safe,formatStoreManagerReport(current,restricted).join("\n"));
        records.previous=old;records.current=current;records.currentView=restricted;
        expect(current.yesterday.day).toBe("closed");expect(safe).not.toContain("NT$18,389");
      }
    } else if(id==="M04"){
      await log("LINE",{requester:"a",delivered:true,image:true});
      await log("LINE",{requester:"b",delivered:false,image:true});
      const r=await capture();
      expect(r.ai?.answered).toBe(1);expect(r.ai?.undelivered).toBe(1);
      expect(answer[0]).not.toMatch(/看圖|圖片/);
    } else if(id==="M05" || id==="M06"){
      const gap={kind:"knowledge",topic:"停車位置"};
      await log("LINE",{requester:"parking-a",delivered:true,gap,knowledgeNoteRevisions:{},publicLookup:"not_found"},"ANSWER",at("10:00"));
      if(id==="M05") await log("MSGR",{requester:"parking-b",delivered:true,gap,knowledgeNoteRevisions:{},publicLookup:"found"},"ANSWER",at("11:00"));
      await db.storeAiButlerSetting.update({where:{storeId},data:{knowledge:{transport:"店長核准交通與停車位置：青鳥合成停車場，收費依現場公告。"}}});
      if(id==="M06"){
        // Same customer, not two inferred customers. Record the later adopted approved source but no resolution claim.
        const {readAiButlerSettings}=await import("@/server/services/ai-butler-settings");
        const {buildStoreAiKnowledge}=await import("@/server/services/store-ai-knowledge");
        const settings=(await readAiButlerSettings(storeId,db)).settings;
        const sources=(await buildStoreAiKnowledge(storeId,settings,db,"steamfoot")).sources.filter(s=>s.id.startsWith("note-"));
        const revisions=Object.fromEntries(sources.map(s=>[s.id,createHash("sha256").update(s.text).digest("hex")]));
        expect(sources.length).toBeGreaterThan(0);
        await log("LINE",{requester:"parking-a",delivered:true,knowledgeNoteUse:revisions},"ANSWER",at("13:00"));
      }
      const r=await capture();
      // Same synthetic input for the immutable baseline, but candidate CI must verify the real SQL/report path.
      if(id==="M06" && process.env.CORE_COMPARISON_MANAGER_REPORT?.endsWith("/core-comparison-candidate.jsonl")){
        expect(r.ai?.knowledge?.gaps).toEqual(expect.arrayContaining([expect.objectContaining({kind:"updated",customers:1,adopted:1})]));
        expect(answer.at(-1)).toContain("後續回覆引用");
        expect(answer.at(-1)).toContain("尚未確認缺口已解決");
      }
    } else if(id==="M07"){
      const ok=receipt([work("relay_customer_request",{requestRecorded:true,alreadyRecorded:false,updated:false})]);
      const duplicate=receipt([work("relay_customer_request",{requestRecorded:true,alreadyRecorded:true,updated:false})]);
      await log("LINE",{requester:"a",delivered:true,completed:ok});
      await log("MSGR",{requester:"b",delivered:false,completed:duplicate});
      const r=await capture();
      expect(r.ai?.completed.request_relayed).toBe(1);
    } else if(id==="M09"){
      const calls=[work("reschedule_booking",{executed:false,preview:{executed:true},resultUnknown:true}),
        work("report_cannot_attend",{executed:true,action:"CANCEL"})];
      records.receipts=calls;
      await log("LINE",{requester:"a",delivered:true,completed:receipt(calls)});
      const r=await capture();
      expect(r.ai?.completed.booking_rescheduled).toBeUndefined();expect(r.ai?.completed.booking_cancelled).toBe(1);
    } else throw Error("COMPARISON_MANAGER_CASE_UNMAPPED");
    expect(answer.length).toBeGreaterThan(0);
    const fixture=manifest.cases.find(x=>x.id===id)!;
    const output:ManagerCase={id,answer,records,inputSha256:createHash("sha256").update(JSON.stringify({id,day,input: "input" in fixture ? fixture.input : fixture.reference})).digest("hex")};
    if(process.env.CORE_COMPARISON_MANAGER_REPORT) appendFileSync(process.env.CORE_COMPARISON_MANAGER_REPORT,JSON.stringify(output)+"\n",{mode:0o600});
  },120000);
}

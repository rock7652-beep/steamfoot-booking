import {requireMusicFinance} from "./music-finance-access";
import {musicSubjectDefaultId} from "@/lib/course-plan-compensation";
import "server-only";
import { saveSportsTeachingRule, readSportsTeachingRule } from "./sports-teaching-rule";
import { sportsNativePreview } from "@/lib/sports-native-preview";
import { createHash } from "node:crypto";
import { musicSubjectSaveInput } from "@/lib/music-subject-save";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { availableCourseTemplateName } from "./internal-catalog-name";
import { courseManager, courseTransaction } from "@/server/services/course-access";

export async function saveMusicSubjectWithReceipt(input: unknown) {
  const started = performance.now();
  let outcome = "error";
  try {
    const { id, expectedUpdatedAt, expectedStoreId, requestKey, sportsRule, nativeDefaults, ...values } = musicSubjectSaveInput.parse(input);
    const { storeId, user } = await courseManager(id ? "booking.update" : "booking.create");
    if (storeId !== expectedStoreId) throw new AppError("CONFLICT", "店舖已切換，請回原店確認後再操作。");
    if (!await prisma.storeFeatureEntitlement.findFirst({where:{storeId,featureKey:(await sportsNativePreview(storeId))?"business.fitness":"business.music",status:"ENABLED"},select:{storeId:true}}))
      throw new AppError("FORBIDDEN", "此功能僅適用音樂教室");
    if(nativeDefaults&&(await sportsNativePreview(storeId)))throw new AppError("FORBIDDEN","音樂項目設定不可套用運動店");
    if(nativeDefaults?.compensation){
      if(id&&!expectedUpdatedAt)throw new AppError("CONFLICT","請重新開啟教學項目後再編輯計酬");
      await courseManager("teacher.compensation.manage");
      await requireMusicFinance(user,storeId,"teacher.compensation.manage");
    }
    if (sportsRule) {
      if(id&&!expectedUpdatedAt)throw new AppError("CONFLICT","請重新開啟教學項目後再編輯規則");
      if (!(await sportsNativePreview(storeId))) throw new AppError("FORBIDDEN", "此設定僅適用運動店");
      await courseManager("staff.manage");
      await courseManager("teacher.compensation.manage");
      if (!["OWNER", "ADMIN"].includes(user.role)) throw new AppError("FORBIDDEN", "僅店長可設定項目計酬");
    }
    const receiptId = id ?? `subject_${createHash("sha256").update(JSON.stringify([storeId, user.id, requestKey])).digest("hex")}`;
    const row = await courseTransaction(storeId, async tx => {
      const applyRule = async (row: {id:string;name:string}, replay = false) => {
        if(nativeDefaults){
          const {compensation,...nativeFields}=nativeDefaults;
          const defaults={...nativeFields,description:values.description};
          const versions=await tx.courseTemplate.findMany({where:{storeId,musicSubjectId:row.id},select:{id:true,name:true,durationMinutes:true,visibility:true,description:true,precautions:true}});
          // Allocate inside the store transaction lock. Ignore the schedule
          // being renamed, but never reuse a different item's schedule.
          const scheduleName = (excludeId?: string) => availableCourseTemplateName(tx,storeId,`${row.name} · 排課`,excludeId);
          if(replay){if(!versions.length||versions.some(v=>Object.entries(defaults).some(([key,value])=>v[key as keyof typeof v]!==value)))throw new AppError("CONFLICT","項目設定已有更新，請重新開啟核對");}
          else if(versions.length){
            await tx.courseTemplate.updateMany({where:{storeId,musicSubjectId:row.id},data:defaults});
            // Only the deterministically identified internal schedule follows
            // the subject name. Preserve independently named course versions.
            const generated = versions.find(version=>version.id===`subject_schedule_${row.id}`);
            if(generated){
              const name = await scheduleName(generated.id);
              if(name!==generated.name)await tx.courseTemplate.updateMany({where:{id:generated.id,storeId,musicSubjectId:row.id},data:{name}});
            }
          }
          else {
            // Older saves can retain this name after a subject rename.
            // Create a separate schedule without altering the existing one.
            const name = await scheduleName();
            await tx.courseTemplate.create({data:{id:`subject_schedule_${row.id}`,storeId,musicSubjectId:row.id,name,...defaults,capacity:1,pointCost:1,musicScheduleMode:"APPOINTMENT"}});
          }
          if(compensation){
            const key={storeId,templateId:musicSubjectDefaultId(row.id),staffId:""};
            const current=await tx.courseCompensation.findUnique({where:{storeId_templateId_staffId:key}});
            const same=JSON.stringify(current?.rules)===JSON.stringify([compensation]);
            if(replay&&!same)throw new AppError("CONFLICT","項目計酬已有更新，請重新開啟核對");
            if(!replay&&!same){
              if(!versions.some(v=>v.id===key.templateId))await tx.courseTemplate.upsert({where:{id:key.templateId},create:{id:key.templateId,storeId,musicSubjectId:row.id,name:await availableCourseTemplateName(tx,storeId,`${row.name} · 預設`),...defaults,capacity:1,pointCost:1,musicScheduleMode:"APPOINTMENT"},update:{}});
              await tx.courseCompensation.upsert({where:{storeId_templateId_staffId:key},create:{...key,rules:[compensation]},update:{rules:[compensation],revision:{increment:1}}});
              const {enqueueOperationAudit}=await import("./operation-audit-outbox");
              await enqueueOperationAudit({actorUserId:user.id,storeId,module:"MUSIC",targetType:"MusicSubject",targetId:row.id,action:"MUSIC_ITEM_COMPENSATION",summary:`設定「${row.name}」預設計酬`,before:current?.rules??undefined,after:[compensation]},tx,requestKey);
            }
          }
        }
        if (sportsRule) {
          const {assertSportsProductionReady}=await import("./sports-production-readiness");await assertSportsProductionReady(tx,storeId);
          const previousRule = await saveSportsTeachingRule(tx, storeId, row, sportsRule, replay);
          if(!replay){
            const coachIds = [...new Set([...(previousRule?.coachIds ?? []), ...sportsRule.coachIds])];
            const coaches = coachIds.length ? await tx.$queryRaw<Array<{id:string;name:string}>>`SELECT s.id,COALESCE(s."displayName",u.name) AS name FROM "Staff" s JOIN "User" u ON u.id=s."userId" WHERE s."storeId"=${storeId} AND s.id=ANY(${coachIds}::text[])` : [];
            const names = (ids:string[]) => [...ids].sort().map(id=>coaches.find(c=>c.id===id)?.name ?? "姓名未保存");
            const {enqueueOperationAudit}=await import("./operation-audit-outbox");
            await enqueueOperationAudit({actorUserId:user.id,storeId,module:"FITNESS",targetType:"MusicSubject",targetId:row.id,action:"SPORTS_ITEM_RULE",summary:`設定「${row.name}」授課資格與計酬`,before:previousRule?{name:row.name,pointCost:previousRule.pointCost,coachNames:names(previousRule.coachIds),rules:previousRule.expectedCompensation?[previousRule.expectedCompensation]:[]}:undefined,after:{name:row.name,pointCost:sportsRule.pointCost,coachNames:names(sportsRule.coachIds),rules:[sportsRule.compensation]}},tx,requestKey);
          }
        }
        if(!replay && (nativeDefaults?.compensation || sportsRule)){
          const {recalculateCourseFinancialHistory}=await import("./course-financial-recalculation");
          const {sportsTeachingTemplateId}=await import("./sports-teaching-rule");
          await recalculateCourseFinancialHistory(tx,{storeId,userId:user.id},{templateId:sportsRule?sportsTeachingTemplateId(storeId,row.id):musicSubjectDefaultId(row.id)});
        }
      };
      if (id) {
        const result = await tx.musicSubject.updateMany({where:{id,storeId,...(expectedUpdatedAt?{updatedAt:new Date(expectedUpdatedAt)}:{})},data:values});
        if (!result.count) {
          // A response may be lost after committing an edit. Confirm its current
          // state without rewriting a newer revision or claiming key ownership.
          const current = await tx.musicSubject.findFirst({where:{id,storeId}});
          if (current && Object.entries(values).every(([key,value]) => current[key as keyof typeof current] === value)) {
            await applyRule(current, true);
            return current;
          }
          throw new AppError("CONFLICT", "課程資料已有更新，請重新開啟後再編輯");
        }
        const saved = await tx.musicSubject.findFirstOrThrow({where:{id,storeId}});
        await applyRule(saved);
        return saved;
      }
      // The store transaction lock serializes same-key retries; the primary key
      // persists the receipt without a new table or migration.
      const previous = await tx.musicSubject.findFirst({where:{id:receiptId,storeId}});
      if (previous) {
        if (Object.entries(values).some(([key,value]) => previous[key as keyof typeof previous] !== value))
          throw new AppError("CONFLICT", "這次送出已處理且內容不同，請先核對清單。");
        await applyRule(previous, true);
        return previous;
      }
      const saved = await tx.musicSubject.create({data:{id:receiptId,storeId,...values}});
      await applyRule(saved);
      return saved;
    }).catch(error => {
      // A rejected transaction is rolled back, so a known uniqueness conflict
      // must not trap the form in an ambiguous same-request retry loop.
      if (error && typeof error === "object" && "code" in error && error.code === "P2002")
        throw new AppError("CONFLICT", "教學項目或排課名稱已存在，請核對清單或修改名稱後再儲存。");
      throw error;
    });
    const savedRule = sportsRule ? await courseTransaction(storeId, tx => readSportsTeachingRule(tx, storeId, row.id)) : undefined;
    outcome = "saved";
    return {storeId,data:{...(nativeDefaults??{}),...(savedRule ? {sportsRule:savedRule} : {}),id:row.id,name:row.name,category:row.category,description:row.description,isActive:row.isActive,updatedAt:row.updatedAt.toISOString()}};
  } finally {
    console.info("[MUSIC_SUBJECT_SAVE_PERF]", {outcome,totalMs:Math.round(performance.now()-started)});
  }
}

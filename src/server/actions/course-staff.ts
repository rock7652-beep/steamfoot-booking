"use server";
import {validatePlanCompensation} from "@/lib/course-plan-compensation";
import { isMusicCourseStoreFromEntitlements } from "@/server/services/course-business-profile";
import {replaceStaffPermissionGrants} from "@/server/services/staff-permission-write";
import { Prisma as RetirementPrisma } from "@prisma/client";
import { musicRetirementSql } from "@/server/services/music-retirement-sql";
import { assertMusicSourceTeacherDraftEditable } from "@/server/services/music-source-teacher-drafts";
import { ResourceConflict, handleCourseActionError } from "@/server/services/course-resources";
import { parseTaipeiDateTime } from "@/lib/date-utils";
import { musicTeacherSettings, type MusicTeacherSettings } from "@/lib/music-teacher-settings";
import { getEffectiveActorRole } from "@/lib/hq-store-view-context";
import { z } from "zod";
import { sportsNativePreview } from "@/lib/sports-native-preview";
import { checkPermission } from "@/lib/permissions";
import { hashSync } from "bcryptjs";
import { prisma } from "@/lib/db";
import { courseManager, courseManagerRead } from "@/server/services/course-access";
import { COURSE_PERMISSIONS } from "@/lib/course-permissions";
import { canMusicFinance, requireMusicFinance, isMusicFinanceStore, readMusicFinanceScope } from "@/server/services/music-finance-access";
import { canManageStaffRole, canAssignStaffRole, assertStoreRetainsOwner, readStaffManagerGrants } from "@/lib/staff-role-policy";
import { ALL_PERMISSIONS, getDefaultPermissionsForRole } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { compensationRule, type CompensationRule } from "@/lib/course-compensation";
import {
  getStoreLimitsByStoreId,
  requireStoreFeature,
} from "@/lib/feature-gate";
import { FEATURES } from "@/lib/feature-flags";
import {
  revalidateStaff,
  revalidateStaffPermissions,
} from "@/lib/revalidation";
import { revalidatePath } from "next/cache";
import {courseStaffSaveInput} from "@/lib/course-staff-save";
import {readSavedCourseStaff} from "@/server/services/course-staff-save-snapshot";
import {settingsSaveUncertain} from "@/server/services/settings-save-error";
import {revalidateStaffInRoute} from "@/lib/revalidation";
const id = z.string().min(1).max(180);
const teachingFee = z.object({
  templateId: id,
  value: compensationRule.nullable(),
  revision: z.number().int().min(0),
});
export async function readCourseStaffTeaching(staffId: string) {
  try {
    const { user, storeId } = await courseManagerRead("staff.view");
    if (!["OWNER", "MANAGER", "ADMIN"].includes(user.role)) throw new AppError("FORBIDDEN", "無人員管理權限");
    id.parse(staffId);
    const [nativeSports,staff,financeAllowed]=await Promise.all([
      sportsNativePreview(storeId),
      prisma.staff.findFirst({where:{id:staffId,storeId}}),
      canMusicFinance(user,storeId,"teacher.compensation.read",staffId),
    ]);
    const canReadFees=financeAllowed && (!nativeSports || await checkPermission(user.role,user.staffId,"teacher.compensation.read"));
    if (!staff) throw new AppError("NOT_FOUND", "找不到本店人員");
    const [fees,settings,defaults]=canReadFees ? await Promise.all([
      prisma.$queryRaw<Array<{templateId: string; rules: CompensationRule[]; revision: number}>>`SELECT "templateId", rules, revision FROM "CourseCompensation" WHERE "storeId"=${storeId} AND "staffId"=${staffId}`,
      prisma.$queryRaw<MusicTeacherSettings[]>`SELECT "defaultRatio"::float8 AS "defaultRatio","subjectRules",revision FROM "CourseTeacherCompensationSetting" WHERE "storeId"=${storeId} AND "staffId"=${staffId}`,
      nativeSports ? prisma.$queryRaw<Array<{templateId:string;rules:CompensationRule[];revision:number}>>`SELECT "templateId",rules,revision FROM "CourseCompensation" WHERE "storeId"=${storeId} AND "staffId"=''` : Promise.resolve([]),
    ]) : [[],[],[]] as [{templateId:string;rules:CompensationRule[];revision:number}[],MusicTeacherSettings[],{templateId:string;rules:CompensationRule[];revision:number}[]];
    const data={ defaults, version: staff.updatedAt.toISOString(), qualificationIds: staff.courseQualifiedTemplateIds, fees, musicSettings:settings[0]??{defaultRatio:null,subjectRules:{},revision:0} };
    return { success: true as const, ...data };
  } catch (e) { const result = handleCourseActionError(e); return { success: false as const, error: result.error ?? "讀取失敗" }; }
}
const colors = [
  "#355b46",
  "#b28a3e",
  "#0d9488",
  "#7c3aed",
  "#2563eb",
  "#be185d",
];
export async function saveCourseStaff(input: unknown) {return saveCourseStaffWork(input);}
export async function saveCourseStaffConfirmed(input:unknown){
 try{const {values,...receipt}=courseStaffSaveInput.parse(input);return await saveCourseStaffWork({...values,requestKey:receipt.requestKey},receipt);}
 catch(error){return {...handleCourseActionError(error),uncertain:settingsSaveUncertain(error)};}
}
async function saveCourseStaffWork(input:unknown,receipt?:Omit<ReturnType<typeof courseStaffSaveInput.parse>,"values">){
  try {
    const { user, storeId } = await courseManager("staff.manage");
    if (!["OWNER", "MANAGER", "ADMIN"].includes(user.role))
      throw new AppError("FORBIDDEN", "無人員管理權限");
    if(receipt&&receipt.expectedStoreId!==storeId)throw new AppError("CONFLICT","門市已切換，請重新開啟設定");
    await requireStoreFeature(storeId, FEATURES.STAFF_MANAGEMENT);
    const d = z
      .object({
        id: id.optional(),
        linkedStaffId: z.union([id,z.literal("")]).optional(),
        name: z.string().trim().min(1).max(80),
        phone: z.string().trim().max(30).default(""),
        defaultClassFee:z.number().int().min(0).max(1000000).nullable().optional(),
        emergencyContactName: z.string().trim().max(80).default(""),
        emergencyContactPhone: z.string().trim().max(30).default(""),
        kind: z.enum(["manager", "coach"]),
        backendRole: z.enum(["OWNER", "MANAGER", "STAFF"]).optional(),
        applyRolePreset: z.boolean().optional(),
        coachEnabled: z.boolean().optional(),
        qualificationIds: z.array(id).max(500).optional(),
        qualificationsConfirmed: z.boolean().optional(),
        teachingVersion: z.string().datetime().optional(),
        teachingFees: z.array(teachingFee).max(500).optional(),
        musicSettings: musicTeacherSettings.optional(),
        financeTeacherIds: z.array(id).max(500).nullable().optional(),
        birthday: z.string().optional(),
        emergencyContactRelation: z.string().trim().max(40).default(""),
        confirmDeactivate: z.boolean().default(false),
        email: z.string().email().optional(),
        contactEmail: z.union([z.string().email(), z.literal("")]).optional(),
        password: z.string().min(8).max(100).optional(),
        customerId: id.optional(),
        active: z.boolean().default(true),
        memberEnabled: z.boolean().default(true),
        permissions: z.array(z.enum(ALL_PERMISSIONS)).optional(),
        requestKey: z.string().uuid(),
      })
      .parse(input);
    if(d.kind==="manager"&&getEffectiveActorRole(user)!=="OWNER")throw new AppError("FORBIDDEN","只有老闆能修改後台人員");
    if (d.backendRole && (d.kind !== "manager" || !canAssignStaffRole(getEffectiveActorRole(user), d.backendRole))) throw new AppError("FORBIDDEN", "店長不能提升帳號角色");
    const nativeSports=(await sportsNativePreview(storeId));
    if(nativeSports && (d.teachingFees || d.musicSettings || d.defaultClassFee!==undefined) && !await checkPermission(user.role,user.staffId,"teacher.compensation.manage"))throw new AppError("FORBIDDEN","尚未授權教練計酬設定");
    if(!nativeSports && d.teachingFees?.some(f=>f.value?.mode==="HOUR"))throw new AppError("VALIDATION","此模組不支援按時計酬");
    if(d.teachingFees || d.musicSettings || d.defaultClassFee!==undefined)await requireMusicFinance(user,storeId,"teacher.compensation.manage",d.id);
    if(d.defaultClassFee!==undefined && (d.kind!=="coach" || await isMusicFinanceStore(storeId)))throw new AppError("VALIDATION","運動授課人員才能設定每堂預設授課費");
    if (d.permissions?.some((p) => !COURSE_PERMISSIONS.includes(p)))
      throw new AppError("FORBIDDEN", "只能設定課程模組的店內權限");
    if (d.permissions?.some(p=>["teacher.income.read.self","teacher.booking.leave","teacher.booking.reschedule","teacher.session.leave","teacher.session.reschedule"].includes(p)) && getEffectiveActorRole(user)!=="OWNER")
      throw new AppError("FORBIDDEN", "只有老闆能設定我的工作權限");
    if ((!nativeSports && d.musicSettings || !nativeSports && d.teachingFees?.some(f=>f.value?.mode==="SHARE")) && !await isMusicCourseStoreFromEntitlements(prisma, storeId))
      throw new AppError("VALIDATION","只有音樂教室可設定老師拆帳比例");
    // Resolve access outside the transaction. Production uses a one-connection
    // pool, so querying through the global client while a transaction owns that
    // connection would wait on itself until the pool timeout.
    const musicFinanceStore = await isMusicFinanceStore(storeId);
    const actorFinanceScope = musicFinanceStore && d.kind === "manager" ? await readMusicFinanceScope(user,storeId) : null;
    if(!d.id && d.kind==="manager" && d.coachEnabled)throw new AppError("VALIDATION","店務與授課請分別建立帳號");
    if (d.birthday && !parseTaipeiDateTime(d.birthday,"00:00")) throw new AppError("VALIDATION","生日格式不正確");
    const contacts = { emergencyContactRelation:d.emergencyContactRelation, ...(d.birthday!==undefined?{courseBirthday:d.birthday?new Date(d.birthday+"T00:00:00Z"):null}:{}), phone: d.phone, emergencyContactName: d.emergencyContactName, emergencyContactPhone: d.emergencyContactPhone };
    const limits = await getStoreLimitsByStoreId(storeId);
    if (!d.id && d.kind === "manager" && (!d.email || !d.password))
      throw new AppError("VALIDATION", "建立店長必須填登入信箱與密碼");
    const passwordHash = d.password ? hashSync(d.password, 10) : null;
    let relatedIds:string[]=[];
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Store" WHERE id = ${storeId} FOR UPDATE`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`staff-capacity:${storeId}`}, 0))`;
        const staffId = d.id ?? `course-person:${storeId}:${d.requestKey}`;
        const receiptId=`course-staff-receipt:${storeId}:${d.requestKey}`;
        if(receipt){const confirmed=await tx.auditLog.findUnique({where:{id:receiptId}});if(confirmed){if(confirmed.actorUserId!==user.id||confirmed.targetId!==staffId)throw new AppError("CONFLICT","儲存請求不一致，請重新開啟設定");relatedIds=z.object({relatedIds:z.array(z.string()).optional()}).safeParse(confirmed.afterJson).data?.relatedIds??[];return;}}

        const existing = await tx.staff.findFirst({
          where: { id: staffId, storeId },
          include: { user: true },
        });
        if (d.id && !existing)
          throw new AppError("NOT_FOUND", "找不到本店人員");
        if (existing) await assertMusicSourceTeacherDraftEditable(tx, existing, storeId);
        if (d.linkedStaffId) {
          const linked = await tx.staff.findFirst({ where: { id: d.linkedStaffId, storeId }, select: { id: true, userId: true } });
          if (linked) await assertMusicSourceTeacherDraftEditable(tx, linked, storeId);
        }
        if (!d.id && existing) return;
        if(receipt&&existing&&existing.updatedAt.toISOString()!==receipt.expectedVersion)throw new AppError("CONFLICT","人員資料已更新，請重新開啟核對；本次修改尚未儲存");
        if (existing && existing.user.role !== "CUSTOMER" && user.role === "MANAGER" && !canManageStaffRole(getEffectiveActorRole(user), existing.user.role))
          throw new AppError("FORBIDDEN", "店長只能管理門市人員");
        if (existing && !d.active) await assertStoreRetainsOwner(tx, storeId, existing.id);
        if (existing && d.backendRole && d.backendRole !== existing.user.role) {
          if (existing.user.role === "ADMIN") throw new AppError("FORBIDDEN", "系統管理者不能在店內改為其他角色");
          await readStaffManagerGrants(tx, user, storeId);
          if (existing.userId === user.id || !canManageStaffRole(getEffectiveActorRole(user), existing.user.role)) throw new AppError("FORBIDDEN", "不能調整自己或更高層級帳號");
          if (d.backendRole !== "OWNER") await assertStoreRetainsOwner(tx, storeId, existing.id);
          await tx.user.update({ where: { id: existing.userId }, data: { role: d.backendRole } });
          await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","targetType","targetId",action,"beforeJson","afterJson","createdAt") VALUES (${crypto.randomUUID()},${user.id},'StaffRole',${staffId},'UPDATE',${JSON.stringify({role:existing.user.role})}::jsonb,${JSON.stringify({role:d.backendRole,storeId})}::jsonb,now())`;
        }
        if (d.applyRolePreset && user.role !== "OWNER" && user.role !== "ADMIN") throw new AppError("FORBIDDEN", "請由老闆套用角色預設");
        if ((d.teachingFees || d.defaultClassFee !== undefined) && existing && d.teachingVersion !== existing.updatedAt.toISOString())
          throw new AppError("CONFLICT", "人員資料已更新，請重新開啟核對；本次修改尚未儲存");
        if (
          existing &&
          (existing.user.role !== "CUSTOMER") !== (d.kind === "manager")
        )
          throw new AppError(
            "CONFLICT",
            "不可用角色改名取代身分連結；請分別管理後台帳號與授課人員",
          );
        if (
          existing?.id === user.staffId &&
          (!d.active ||
            (d.permissions && !d.permissions.includes("staff.manage")))
        )
          throw new AppError("FORBIDDEN", "不能停用自己或移除自己的管理權限");
        if(d.kind==="manager" && d.coachEnabled && !existing?.courseCoachEnabled)throw new AppError("VALIDATION","店務與授課請分別建立帳號");
        const coachEnabled = d.coachEnabled ?? existing?.courseCoachEnabled ?? d.kind === "coach";
        let qualificationIds = [...new Set(d.qualificationIds ?? existing?.courseQualifiedTemplateIds ?? [])];
        const isMusicTeaching = musicFinanceStore;
        if(d.qualificationIds&&(isMusicTeaching||nativeSports)){
          const {ensureQualificationTemplates}=await import("@/server/services/teaching-qualification-templates");
          await ensureQualificationTemplates(tx,storeId,qualificationIds,nativeSports);
        }
        if (isMusicTeaching && d.qualificationIds) {
          if (existing && d.teachingVersion !== existing.updatedAt.toISOString()) throw new AppError("CONFLICT", "教師資格已有更新，請重新開啟後再核對");
          const versions = await tx.$queryRaw<Array<{id:string;musicSubjectId:string|null}>>`SELECT id,"musicSubjectId" FROM "CourseTemplate" WHERE "storeId"=${storeId}`;
          const subjects = new Set(versions.filter(t=>qualificationIds.includes(t.id)).map(t=>t.musicSubjectId).filter(Boolean));
          qualificationIds = [...new Set([...qualificationIds,...versions.filter(t=>subjects.has(t.musicSubjectId)).map(t=>t.id)])];
        }
        const qualificationsConfirmed = d.qualificationsConfirmed ?? existing?.courseQualificationsConfirmed ?? false;
        if (qualificationIds.length) {
          const rows=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM "CourseTemplate" WHERE "storeId"=${storeId} AND id=ANY(${qualificationIds}::text[])`;
          if(rows.length!==qualificationIds.length) throw new AppError("FORBIDDEN","授課資格包含非本店課程");
        }
        if(existing?.status === "ACTIVE" && !d.active && !d.confirmDeactivate) throw new AppError("CONFLICT","請確認停用：所有工作存取立即撤銷，既有課次保留待交接");
        if(existing?.status === "ACTIVE" && !d.active) {
          const [impact]=await tx.$queryRaw<Array<{count:bigint}>>(RetirementPrisma.sql`SELECT count(*) AS count FROM "CourseSession" WHERE "storeId"=${storeId} ${musicRetirementSql(storeId,"CourseSession")} AND "coachId"=${existing.id} AND "cancelledAt" IS NULL AND "endsAt">CURRENT_TIMESTAMP`);
          const unfinished=Number(impact?.count??0);
          if(unfinished) throw new AppError("CONFLICT",`仍有 ${unfinished} 堂未結束課次，請先完成改派或取消後再停用`);
        }
        const removed=existing?.courseQualifiedTemplateIds?.filter(id=>!qualificationIds.includes(id)) ?? [];
        if(existing && d.active && ((existing.courseCoachEnabled && !coachEnabled) || removed.length)) {
          const rows=await tx.$queryRaw<Array<{id:string;name:string;startsAt:Date;capacity:number}>>(RetirementPrisma.sql`SELECT id,"nameSnapshot" AS name,"startsAt",capacity FROM "CourseSession" WHERE "storeId"=${storeId} ${musicRetirementSql(storeId,"CourseSession")} AND "coachId"=${existing.id} AND "cancelledAt" IS NULL AND "endsAt">CURRENT_TIMESTAMP AND (${!coachEnabled} OR "templateId"=ANY(${removed}::text[])) ORDER BY "startsAt"`);
          if(rows.length) throw new ResourceConflict("尚有未結束課次（含進行中），請先交接再移除授課人員身分或資格",rows.map(r=>({...r,startsAt:r.startsAt.toISOString()})));
        }
        if(existing?.courseQualificationsConfirmed && !qualificationsConfirmed) throw new AppError("VALIDATION","已確認資格不可改回待補；請調整可教課程");
        const courseFields={courseCoachEnabled:coachEnabled,courseQualifiedTemplateIds:qualificationIds,courseQualificationsConfirmed:qualificationsConfirmed};
        if (d.teachingFees) {
          const feeIds = d.teachingFees.map(f => f.templateId);
          if (new Set(feeIds).size !== feeIds.length || (!isMusicTeaching && feeIds.length !== qualificationIds.length) || feeIds.some(id => !qualificationIds.includes(id)))
            throw new AppError("VALIDATION", "每個可教授課程都需有一筆授課費");
          const current = await tx.$queryRaw<Array<{templateId:string;revision:number}>>`SELECT "templateId", revision FROM "CourseCompensation" WHERE "storeId"=${storeId} AND "staffId"=${staffId} FOR UPDATE`;
          for (const fee of d.teachingFees) {
            if ((current.find(r => r.templateId === fee.templateId)?.revision ?? 0) !== fee.revision)
              throw new AppError("CONFLICT", "授課費已更新，請重新開啟核對；本次修改尚未儲存");
          }
        }
        const count = await tx.staff.count({
          where: { storeId, status: "ACTIVE" },
        });
        if (
          d.active &&
          (!existing || existing.status !== "ACTIVE") &&
          limits.maxStaff !== null &&
          count >= limits.maxStaff
        )
          throw new AppError("FORBIDDEN", "已達方案人員額度上限");
        let memberUserId: string | undefined;
        if (d.customerId) {
          const c = await tx.customer.findFirst({
            where: { id: d.customerId, storeId, mergedIntoCustomerId: null },
            include: { identityLinks: { select: { userId: true } } },
          });
          const userIds = [
            ...new Set(
              [
                c?.userId,
                ...(c?.identityLinks.map((l) => l.userId) ?? []),
              ].filter((v): v is string => !!v),
            ),
          ];
          if (!c || userIds.length !== 1)
            throw new AppError(
              "VALIDATION",
              "請先完成此顧客的固定帳號綁定，再加入授課人員",
            );
          const account = await tx.user.findFirst({
            where: { id: userIds[0], status: "ACTIVE", role: "CUSTOMER" },
          });
          if (!account)
            throw new AppError("FORBIDDEN", "請選擇已啟用的會員帳號");
          memberUserId = account.id;
          const link = await tx.staffMemberLink.findUnique({
            where: {
              uq_staff_member_link_user_store: {
                userId: memberUserId,
                storeId,
              },
            },
          });
          if (link && link.staffId !== staffId)
            throw new AppError(
              "CONFLICT",
              "此顧客已連結另一位授課人員，請編輯原人員",
            );
        }
        if (existing) {
          const beforeStaff={displayName:existing.displayName,status:existing.status,phone:existing.phone,courseBirthday:existing.courseBirthday,emergencyContactName:existing.emergencyContactName,emergencyContactPhone:existing.emergencyContactPhone,emergencyContactRelation:existing.emergencyContactRelation,courseCoachEnabled:existing.courseCoachEnabled,courseQualifiedTemplateIds:existing.courseQualifiedTemplateIds,courseDefaultClassFee:existing.courseDefaultClassFee?.toString()??null};
          await tx.staff.update({
            where: { id: existing.id },
            data: {
              ...contacts,
              ...courseFields,
              ...(d.defaultClassFee!==undefined?{courseDefaultClassFee:d.defaultClassFee}:{}),
              displayName: d.name,
              status: d.active ? "ACTIVE" : "INACTIVE",
              spaceFeeEnabled: false,
            },
          });
          // Only operational synthetic accounts are edited for coaches. A real
          // member account remains untouched when work access is disabled.
          const nextEmail=d.kind==="manager"?d.email:d.contactEmail;
          const accountChanged=
            existing.user.name!==d.name ||
            (d.kind==="manager"&&d.active&&existing.user.status!=="ACTIVE") ||
            (nextEmail!==undefined&&(nextEmail||null)!==existing.user.email) ||
            (d.kind==="manager"&&passwordHash!==null);
          if ((d.kind === "manager" || d.contactEmail !== undefined) && accountChanged)
            await tx.user.update({
              where: { id: existing.userId },
              data: { name: d.name, ...(d.kind==="manager"&&d.active?{status:"ACTIVE" as const}:{}), ...(nextEmail!==undefined ? { email: nextEmail||null } : {}), ...(d.kind==="manager"&&passwordHash ? { passwordHash } : {}) },
            });
          await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","targetType","targetId",action,"beforeJson","afterJson","createdAt") VALUES (${crypto.randomUUID()},${user.id},'Staff',${staffId},'UPDATE',${JSON.stringify(beforeStaff)}::jsonb,${JSON.stringify({storeId,displayName:d.name,status:d.active?"ACTIVE":"INACTIVE",...contacts,...courseFields,...(d.defaultClassFee!==undefined?{courseDefaultClassFee:d.defaultClassFee}:{})})}::jsonb,now())`;
        } else
          await tx.user.create({
            data: {
              id: `course-user:${storeId}:${d.requestKey}`,
              name: d.name,
              email: (d.kind === "manager" ? d.email : d.contactEmail) || null,
              passwordHash: d.kind === "manager" ? passwordHash : null,
              role: d.kind === "manager" ? d.backendRole ?? "STAFF" : "CUSTOMER",
              status: d.kind === "manager" ? "ACTIVE" : "SUSPENDED",
              staff: {
                create: {
                  id: staffId,
                  storeId,
                  ...contacts,
              ...courseFields,
              ...(d.defaultClassFee!==undefined?{courseDefaultClassFee:d.defaultClassFee}:{}),
              displayName: d.name,
                  colorCode: colors[count % colors.length],
                  spaceFeeEnabled: false,
                  status: d.active ? "ACTIVE" : "INACTIVE",
                },
              },
            },
          });
        if (d.linkedStaffId !== undefined) {
          const prior=await tx.courseStaffPersonLink.findFirst({
            where:{storeId,OR:[{managerStaffId:staffId},{instructorStaffId:staffId}]},
          });
          if(prior)relatedIds.push(prior.managerStaffId,prior.instructorStaffId);
          if(d.linkedStaffId)relatedIds.push(d.linkedStaffId);
          const expectedManagerId=d.kind==="manager"?staffId:d.linkedStaffId;
          const expectedInstructorId=d.kind==="coach"?staffId:d.linkedStaffId;
          if(prior && d.linkedStaffId && (prior.managerStaffId!==expectedManagerId || prior.instructorStaffId!==expectedInstructorId))
            throw new AppError("CONFLICT","請先解除舊連結並儲存，再連結另一人");
          if(prior && !d.linkedStaffId) {
            await tx.courseStaffPersonLink.delete({where:{id:prior.id}});
            await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","targetType","targetId",action,"beforeJson","afterJson","createdAt") VALUES (${crypto.randomUUID()},${user.id},'CourseStaffPersonLink',${prior.id},'DELETE',${JSON.stringify({storeId,managerStaffId:prior.managerStaffId,instructorStaffId:prior.instructorStaffId})}::jsonb,'null'::jsonb,now())`;
          }
          if(d.linkedStaffId && !prior) {
            if(d.linkedStaffId===staffId)throw new AppError("VALIDATION","不能連結自己的帳號");
            const counterpart=await tx.staff.findFirst({where:{id:d.linkedStaffId,storeId},include:{user:true}});
            if(!counterpart || (counterpart.user.role==="CUSTOMER")!==(d.kind==="manager"))throw new AppError("VALIDATION","請選擇本店另一種身分的帳號");
            const occupied=await tx.courseStaffPersonLink.findFirst({where:{storeId,OR:[{managerStaffId:d.linkedStaffId},{instructorStaffId:d.linkedStaffId}]}});
            if(occupied)throw new AppError("CONFLICT","此人已連結其他身分，請先核對");
            const link=await tx.courseStaffPersonLink.create({data:{storeId,managerStaffId:expectedManagerId,instructorStaffId:expectedInstructorId,linkedByUserId:user.id}});
            await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","targetType","targetId",action,"beforeJson","afterJson","createdAt") VALUES (${crypto.randomUUID()},${user.id},'CourseStaffPersonLink',${link.id},'CREATE','null'::jsonb,${JSON.stringify({storeId,managerStaffId:link.managerStaffId,instructorStaffId:link.instructorStaffId})}::jsonb,now())`;
          }
          if(d.linkedStaffId) {
            // Only shared contact fields are synced; login email, LINE binding,
            // permissions, teaching fees and monthly records remain independent.
            const counterpart=await tx.staff.findFirst({where:{id:d.linkedStaffId,storeId},select:{id:true,userId:true,displayName:true,phone:true,courseBirthday:true,emergencyContactName:true,emergencyContactPhone:true,emergencyContactRelation:true,user:{select:{name:true}}}});
            if(!counterpart)throw new AppError("NOT_FOUND","找不到本店已連結人員");
            const before={displayName:counterpart.displayName,phone:counterpart.phone,courseBirthday:counterpart.courseBirthday,emergencyContactName:counterpart.emergencyContactName,emergencyContactPhone:counterpart.emergencyContactPhone,emergencyContactRelation:counterpart.emergencyContactRelation};
            const after={displayName:d.name,...contacts};
            if(JSON.stringify(before)!==JSON.stringify(after)){
              await tx.staff.update({where:{id:counterpart.id},data:after});
              await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","targetType","targetId",action,"beforeJson","afterJson","createdAt") VALUES (${crypto.randomUUID()},${user.id},'Staff',${counterpart.id},'UPDATE',${JSON.stringify(before)}::jsonb,${JSON.stringify({...after,storeId,linkedFromStaffId:staffId})}::jsonb,now())`;
            }
            if(counterpart.user.name!==d.name)await tx.user.update({where:{id:counterpart.userId},data:{name:d.name}});
          }
        }
        let compensationChanged=d.defaultClassFee!==undefined && (existing?.courseDefaultClassFee==null?null:Number(existing.courseDefaultClassFee))!==d.defaultClassFee;
        if(d.musicSettings) {
          const before=await tx.$queryRaw<MusicTeacherSettings[]>`SELECT "defaultRatio"::float8 AS "defaultRatio","subjectRules",revision FROM "CourseTeacherCompensationSetting" WHERE "storeId"=${storeId} AND "staffId"=${staffId} FOR UPDATE`;
          if((before[0]?.revision??0)!==d.musicSettings.revision)throw new AppError("CONFLICT","老師拆帳設定已更新，請重新開啟核對");
          compensationChanged=before[0]?.defaultRatio!==d.musicSettings.defaultRatio || JSON.stringify(before[0]?.subjectRules??{})!==JSON.stringify(d.musicSettings.subjectRules);
          const keys=Object.keys(d.musicSettings.subjectRules);
          for(const key of keys.filter(key=>key.startsWith("plan:")))validatePlanCompensation(d.musicSettings.subjectRules[key],before[0]?.subjectRules[key]);
          const planIds=keys.filter(key=>key.startsWith("plan:")).map(key=>key.slice(5));
          if(planIds.length){const plans=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM "CoursePointPlan" WHERE "storeId"=${storeId} AND id=ANY(${planIds}::text[])`;if(plans.length!==planIds.length)throw new AppError("FORBIDDEN","收費方案包含非本店資料");}
          const ids=keys.filter(key=>!key.startsWith("plan:"));
          if(ids.length){const subjects=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM "MusicSubject" WHERE "storeId"=${storeId} AND id=ANY(${ids}::text[])`;if(subjects.length!==ids.length)throw new AppError("FORBIDDEN","科目包含非本店資料");}
          await tx.$executeRaw`INSERT INTO "CourseTeacherCompensationSetting" ("storeId","staffId","defaultRatio","subjectRules",revision) VALUES (${storeId},${staffId},${d.musicSettings.defaultRatio},${JSON.stringify(d.musicSettings.subjectRules)}::jsonb,1) ON CONFLICT ("storeId","staffId") DO UPDATE SET "defaultRatio"=EXCLUDED."defaultRatio","subjectRules"=EXCLUDED."subjectRules",revision="CourseTeacherCompensationSetting".revision+1,"updatedAt"=now()`;
          await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","targetType","targetId",action,"beforeJson","afterJson","createdAt") VALUES (${crypto.randomUUID()},${user.id},'CourseTeacherCompensationSetting',${staffId},'UPDATE',${JSON.stringify(before[0]?{...before[0],staffName:d.name}:null)}::jsonb,${JSON.stringify({...d.musicSettings,staffName:d.name,storeId,scope:"FROM_TODAY"})}::jsonb,now())`;
        }
        if (d.teachingFees) {
          const priorFees=await tx.$queryRaw<Array<{templateId:string;rules:unknown;revision:number}>>`SELECT "templateId",rules,revision FROM "CourseCompensation" WHERE "storeId"=${storeId} AND "staffId"=${staffId}`;
          const feeTemplates=await tx.$queryRaw<Array<{id:string;name:string}>>`SELECT id,name FROM "CourseTemplate" WHERE "storeId"=${storeId}`;
          const feeSnapshot=(fees:Array<{templateId:string;rules:unknown}>)=>Object.fromEntries(fees.map(f=>[f.templateId,{name:feeTemplates.find(t=>t.id===f.templateId)?.name??"課程名稱未保存",rules:f.rules}]));
          const nextFees=new Map(priorFees.map(f=>[f.templateId,f]));
          for(const fee of d.teachingFees)nextFees.set(fee.templateId,{templateId:fee.templateId,rules:fee.value?[fee.value]:[],revision:fee.revision});
          await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","targetType","targetId",action,"beforeJson","afterJson","createdAt") VALUES (${crypto.randomUUID()},${user.id},'CourseCompensation',${staffId},'UPDATE',${JSON.stringify({storeId,staffName:d.name,teachingFees:feeSnapshot(priorFees)})}::jsonb,${JSON.stringify({storeId,staffName:d.name,teachingFees:feeSnapshot([...nextFees.values()]),scope:"FROM_TODAY"})}::jsonb,now())`;
          for (const fee of d.teachingFees) {
            const rules = JSON.stringify(fee.value ? [fee.value] : []);
            compensationChanged ||= JSON.stringify(priorFees.find(f=>f.templateId===fee.templateId)?.rules??[])!==rules;
            await tx.$executeRaw`INSERT INTO "CourseCompensation" ("storeId","templateId","staffId",rules,revision) VALUES (${storeId},${fee.templateId},${staffId},${rules}::jsonb,1) ON CONFLICT ("storeId","templateId","staffId") DO UPDATE SET rules=EXCLUDED.rules,revision="CourseCompensation".revision+1,"updatedAt"=NOW()`;
          }
        }
        if(compensationChanged){
          const {recalculateCourseFinancialHistory}=await import("@/server/services/course-financial-recalculation");
          await recalculateCourseFinancialHistory(tx,{storeId,userId:user.id},{staffId});
        }
        if (d.kind === "manager") {
          const actorStaff=await tx.staff.findFirst({where:{id:user.staffId??"",storeId,userId:user.id},include:{permissions:{where:{granted:true}}}});
          if(!actorStaff && user.role !== "ADMIN")throw new AppError("FORBIDDEN","找不到本店授權人員");
          if(existing?.user.role === "OWNER" && user.role !== "OWNER" && user.role !== "ADMIN")throw new AppError("FORBIDDEN","不能修改店主帳號");
          const priorPermissions=existing?await tx.staffPermission.findMany({where:{staffId},select:{permission:true,granted:true}}):[];
          const requested = d.permissions ?? (existing ? priorPermissions.filter(p=>p.granted).map(p=>p.permission) : getDefaultPermissionsForRole(d.backendRole ?? "STAFF"));
          const resultingRole = d.backendRole ?? existing?.user.role ?? "STAFF";
          const granted = resultingRole === "OWNER" || resultingRole === "ADMIN" ? [...ALL_PERMISSIONS] : [...new Set([
            ...(existing && !d.applyRolePreset ? priorPermissions.filter(p=>p.granted && !COURSE_PERMISSIONS.includes(p.permission as typeof COURSE_PERMISSIONS[number])).map(p=>p.permission) : getDefaultPermissionsForRole(resultingRole).filter(p=>!COURSE_PERMISSIONS.includes(p))),
            ...requested,
          ])];
          if(user.role === "MANAGER" && ALL_PERMISSIONS.some(code=>priorPermissions.some(p=>p.granted&&p.permission===code)!==granted.includes(code) && !actorStaff?.permissions.some(p=>p.permission===code)))throw new AppError("FORBIDDEN","不能授予自己未持有的權限");
          if(musicFinanceStore) {
            const existingScope=await tx.$queryRaw<Array<{teacherIds:string[]|null}>>`SELECT "teacherIds" FROM "CourseTeacherFinanceScope" WHERE "storeId"=${storeId} AND "staffId"=${staffId}`;
            if(d.financeTeacherIds===undefined)d.financeTeacherIds=existingScope[0]?.teacherIds??null;
            if(resultingRole === "OWNER" && d.financeTeacherIds!==null)throw new AppError("FORBIDDEN","店主保留全店範圍");
            const teacherIds=d.financeTeacherIds===null?null:[...new Set(d.financeTeacherIds)];
            if(teacherIds!==null && granted.includes("teacher.settlement.confirm"))throw new AppError("VALIDATION","確認全店月結需要全店教師範圍；請改選全店或關閉該權限");
            if(actorFinanceScope!==null && (teacherIds===null || teacherIds.some(id=>!actorFinanceScope.includes(id))))throw new AppError("FORBIDDEN","不能擴大自己或他人的教師財務範圍");
            if(teacherIds?.length){const found=await tx.staff.count({where:{storeId,id:{in:teacherIds},courseCoachEnabled:true}});if(found!==teacherIds.length)throw new AppError("FORBIDDEN","指定教師包含非本店教師");}
            const before=await tx.$queryRaw<Array<{teacherIds:string[]|null}>>`SELECT "teacherIds" FROM "CourseTeacherFinanceScope" WHERE "storeId"=${storeId} AND "staffId"=${staffId}`;
            await tx.$executeRaw`INSERT INTO "CourseTeacherFinanceScope" ("storeId","staffId","teacherIds") VALUES (${storeId},${staffId},${teacherIds}::text[]) ON CONFLICT ("storeId","staffId") DO UPDATE SET "teacherIds"=EXCLUDED."teacherIds","updatedAt"=now()`;
            await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","targetType","targetId",action,"beforeJson","afterJson","createdAt") VALUES (${crypto.randomUUID()},${user.id},'CourseTeacherFinanceScope',${staffId},'UPDATE',${JSON.stringify(before[0]??null)}::jsonb,${JSON.stringify({storeId,teacherIds})}::jsonb,now())`;
          }
          await replaceStaffPermissionGrants(tx,staffId,granted);
          await tx.$executeRaw`INSERT INTO "AuditLog" (id,"actorUserId","targetType","targetId",action,"beforeJson","afterJson","createdAt") VALUES (${crypto.randomUUID()},${user.id},'StaffPermission',${staffId},'UPDATE',${JSON.stringify(priorPermissions)}::jsonb,${JSON.stringify({storeId,granted})}::jsonb,now())`;
        }
        if (memberUserId) {
          const priorLink=await tx.staffMemberLink.findUnique({where:{uq_staff_member_link_staff_store:{staffId,storeId}}});
          if(priorLink && priorLink.userId!==memberUserId) throw new AppError("CONFLICT","已有固定會員連結，不可覆蓋；請先處理身分審查");
        }
        if (memberUserId && coachEnabled)
          await tx.staffMemberLink.upsert({
            where: { uq_staff_member_link_staff_store: { staffId, storeId } },
            create: {
              storeId,
              staffId,
              userId: memberUserId,
              linkedByUserId: user.id,
              courseMemberEnabled: d.memberEnabled,
            },
            update: {
              userId: memberUserId,
              courseMemberEnabled: d.memberEnabled,
              revokedAt: d.active && coachEnabled ? null : new Date(),
              linkedByUserId: user.id,
            },
          });
        if (!d.active || !coachEnabled)
          await tx.staffMemberLink.updateMany({
            where: { staffId, storeId },
            data: { revokedAt: new Date() },
          });
        else if (coachEnabled)
          await tx.staffMemberLink.updateMany({
            where: { staffId, storeId },
            data: { revokedAt: null },
          });
        if(receipt)await tx.auditLog.create({data:{id:receiptId,actorUserId:user.id,targetType:"Staff",targetId:staffId,action:"SETTINGS_SAVE_CONFIRMED",afterJson:{storeId,relatedIds}}});
      },
      { timeout: 20000 },
    );
    const data=receipt?await readSavedCourseStaff(storeId,d.id??`course-person:${storeId}:${d.requestKey}`,user,relatedIds):undefined;
    let syncWarning=false;
    try{
      if(receipt)revalidateStaffInRoute();else{revalidateStaff();revalidateStaffPermissions();}
      revalidatePath("/dashboard/service-fee-calculator");revalidatePath("/hq/dashboard/revenue");revalidatePath("/dashboard/teachers");revalidatePath("/dashboard/coaches");revalidatePath("/dashboard/courses");revalidatePath("/book");
    }catch(error){if(!receipt)throw error;syncWarning=true;}
    return receipt?{success:true as const,storeId,data,syncWarning}:{success:true as const};
  } catch (e) {
    return {...handleCourseActionError(e),uncertain:!!receipt&&settingsSaveUncertain(e)};
  }
}

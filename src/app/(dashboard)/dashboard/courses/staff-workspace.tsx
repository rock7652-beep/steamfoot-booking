"use client";
import {CourseFeeHistoryCorrection} from "@/components/admin/course-fee-history-correction";
import {TeachingPlanFeeEditor} from "@/components/admin/teaching-plan-fee-editor";
import type {TeachingPlanChoice} from "@/lib/course-plan-compensation";
import {teachingQualificationCount} from "@/lib/teaching-qualification-groups";
import {useCoursePersonnelText} from "@/components/course-personnel-label";

import {CourseStaffBasicFields,CourseStaffPersonalFields,CourseStaffPermissionFields,CourseStaffServiceRow} from "./staff-editor-fields";
import {CourseStaffList,type CourseStaffDisplayRow} from "./staff-list";
import { SportsCoachFeeFields } from "@/components/admin/sports-coach-fee-fields";
import { compensationRule } from "@/lib/course-compensation";
import { CourseSetupStepBadge } from "@/components/admin/course-setup-step-badge";
import { SETTINGS_SAVED } from "@/lib/music-subject-save";
import { courseTemplateLabel } from "@/lib/course-template-presentation";
import { CourseOwnIncomeSwitch, type CourseWorkPermissionFeedback,type WorkPermissionWriter } from "@/components/admin/course-own-income-switch";
import { courseDisplayText } from "@/lib/course-display-text";
import { CustomerDetailFields } from "@/components/customer-detail-fields";
import { useMusicDataRevision } from "@/components/operations/panel-read-cache";
import { createPortal } from "react-dom";
import { DashboardLink } from "@/components/dashboard-link";
import styles from "@/components/admin/management-layout.module.css";
import { usePanelReader } from "@/components/operations/panel-read-cache";
import { FrontendPreviewQuickLink } from "@/components/frontend-preview/quick-link";
import {fitnessEditorFooter, fitnessEditorSave} from "@/components/admin/course-editor-styles";
import {type TeacherFeeDraft,type TeacherPlan} from "@/components/admin/music-teacher-fee-editor";
import type {MusicTeacherSettings} from "@/lib/music-teacher-settings";
import {useCourseDisplayOrder} from "@/components/admin/course-display-order";
import type {CourseOrderSnapshot} from "@/lib/course-display-order";

import {CourseTestDataFilter,isCourseTestData} from "@/components/admin/course-test-data-filter";
import {CourseStatusButton,useCourseStatusRows} from "@/components/admin/course-status-button";
import {CourseStaffAssignments} from "@/components/admin/course-staff-assignments";
import {CourseCustomerPicker} from "@/components/admin/course-customer-picker";
import {CourseBatchBar} from "@/components/admin/course-batch-selection";
import {CourseStaffAvailabilityEditor,type CourseAvailabilitySaveHandle,type CourseAvailabilitySource} from "./course-staff-availability-editor";
import {CourseConflicts,type ConflictItem} from "@/components/admin/course-conflicts";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useTransition,type ReactNode } from "react";
import { ExclusiveMenu } from "@/components/admin/exclusive-menu";
import { StaffRoleControl } from "@/components/admin/staff-role-control";
import {CourseStaffEditorFrame} from "./staff-editor-frame";
import { useCourseDraftGuard } from "@/components/admin/use-course-draft-guard";

import {usePathname,useSearchParams} from "next/navigation";
import {useSettingsSave,type SettingsSaveTransport} from "@/components/admin/use-settings-save";
import {useConfirmedSettingsRows} from "@/components/admin/use-confirmed-settings-rows";
import {savedCourseStaff,courseStaffConflicts} from "@/lib/course-staff-save";
import { readCourseStaffTeaching } from "@/server/actions/course-staff";
import {readNativeCourseStaffTeaching} from "@/lib/course-staff-teaching-read-client";
export type CourseStaffPerson = {
  revision?:number;
  gender?:string;
  linkedStaffId?:string;
  linkedStaffName?:string;
  financeTeacherIds?:string[]|null;
  updatedAt?: string;
  coachLoginReady:boolean;
  coachEnabled:boolean;
  defaultClassFee?:string;
  qualificationIds:string[];
  qualificationsConfirmed:boolean;
  birthday:string;
  emergencyContactRelation:string;
  assignments:ConflictItem[];
  id: string;
  name: string;
  kind: "manager" | "coach";
  canEdit?: boolean;
  role?: string;
  email: string;
  contactEmail?:string;
  notificationsEnabled?:boolean;
  phone: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  active: boolean;
  memberEnabled: boolean;
  permissions: string[];
  customerId: string;
};
type Person=CourseStaffPerson;
export type CourseStaffSource={confirmDiscard?:boolean;autoRolePermissions?:boolean;compactServices?:boolean;previewEnabled?:boolean;allowInheritFee?:(templateId:string)=>boolean;
 save:SettingsSaveTransport;
 savedSchema:import("zod").ZodType<{rows:Person[]},import("zod").ZodTypeDef,unknown>;
 readTeaching:typeof readCourseStaffTeaching;
 availability?:CourseAvailabilitySource;
 status:import("@/lib/course-catalog-driver").CatalogStatusDriver;
 order:import("@/lib/course-display-order").CourseOrderWriter;
 personLabel:string;
 editablePermissions?:string[];
 assignmentHref:(item:ConflictItem)=>string;
 basicFields:(person:Person|null)=>ReactNode;
 extraValues:(person:Person|null,form:FormData)=>Record<string,unknown>;
 feeFields?:(person:Person|null,id:string,mode:string)=>ReactNode;
 customerChoices:{id:string;name:string;phone:string;lineName:string|null}[];
 workPermissions:{permission:string;label:string}[];
 savePermission:WorkPermissionWriter;
};
function identity(p: Pick<Person,"kind"|"coachEnabled"|"memberEnabled"|"customerId"|"role">,music=false) {
  const accountRole = p.role === "OWNER" ? "老闆" : p.role === "STAFF" ? "門市人員" : "店長";
  return p.kind === "manager" ? (p.coachEnabled ? `${accountRole}兼${music?"教師":"教練"}` : accountRole) : !p.coachEnabled ? "未啟用工作身分" : p.memberEnabled && p.customerId ? (music?"教師兼顧客":"教練兼顧客"):(music?"教師":"教練");
}
const field = "min-h-11 min-w-0 max-w-full w-full rounded-xl border border-earth-200 bg-white px-3 py-2 text-base text-earth-800 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-100";
const button =
  "min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-earth-200 bg-white px-3 py-2 text-sm text-primary-800 hover:bg-primary-50 disabled:opacity-50";
export function CourseStaffWorkspace({
  source,
  sportsNative=false,
  teachingPlans=[],
  sportsDefaultFees:initialSportsDefaultFees=[],
  initialCreate=false,
  initialCustomer,
  onPanelClose,
  salaryHref = null,
  previewStoreId,
  counterpartChoices:sourceCounterpartChoices=[],
  displayOrder,
  financeScope=null,
  teacherChoices:sourceTeacherChoices=[],
  accountKind,
  feeEnabled:feeAccess=true,
  canEditFees:editFeeAccess=true,
  staff: sourceStaff,
  maxStaff,
  templates,
  customers,
  canManage,
  canAssignRoles = false,
  canManageOwnIncome = false,
  personalIncomeEnabled = false,
  rolePresets = {},
  permissionGroups,
  music = false,
}: {
  source?:CourseStaffSource;
  initialCreate?:boolean;
  initialCustomer?:{id:string;name:string;phone:string;email?:string;birthday?:string;emergencyContactName?:string;emergencyContactPhone?:string;linkMember?:boolean};
  onPanelClose?:()=>void;
  teachingPlans?:TeachingPlanChoice[];
  sportsNative?:boolean; previewStoreId?: string;
  sportsDefaultFees?:{templateId:string;rules:unknown}[];
  salaryHref?: string | null; salaryLabel?: string;
  counterpartChoices?:{id:string;name:string;phone:string;birthday:string;emergencyContactName:string;emergencyContactPhone:string;emergencyContactRelation:string;linked:boolean}[];
  financeScope?:string[]|null;
  teacherChoices?:{id:string;name:string}[];
  displayOrder?:CourseOrderSnapshot;
  accountKind?:"manager"|"coach";
  feeEnabled?:boolean;
  canEditFees?:boolean;
  staff: Person[];
  maxStaff: number | null;
  templates:TeacherPlan[];
  customers: { id: string; name: string }[];
  canManage: boolean;
  canAssignRoles?: boolean;
  canManageOwnIncome?: boolean;
  personalIncomeEnabled?: boolean;
  rolePresets?: Record<string, string[]>;
  music?:boolean;
  permissionGroups: {
    label: string;
    codes: { code: string; label: string }[];
  }[];
}) {
  const personnelText = useCoursePersonnelText();
  const [staffPage,setStaffPage]=useState(0);
  const [showInactive,setShowInactive]=useState(false);
  const confirmed=useConfirmedSettingsRows<Person>(sourceStaff,row=>row.revision===undefined?row.updatedAt??JSON.stringify(row):String(row.revision), (current,receipt)=>current.revision!==undefined&&receipt.revision!==undefined?current.revision>=receipt.revision:!!current.updatedAt&&!!receipt.updatedAt&&current.updatedAt>=receipt.updatedAt);
  const accountRows=useMemo(()=>confirmed.rows.filter(row=>!accountKind||row.kind===accountKind),[confirmed.rows,accountKind]);
  const [staff,applyStatus,busyIds,setStatusBusy]=useCourseStatusRows(accountRows,"active");
  const pathname=usePathname();
  const setupParams=useSearchParams();
  const guidedCoachSetup=sportsNative&&accountKind==="coach"&&setupParams.get("setupStep")==="coach";
  const request=useSettingsSave<{rows:Person[]}>( `${pathname.split("/dashboard")[0]}/dashboard/settings-save/course/staff`,previewStoreId??"",source?.savedSchema??savedCourseStaff,source?.save);
  const submitLock=useRef(false);
  const [notice,setNotice]=useState("");
  const counterpartChoices=sourceCounterpartChoices.map(choice=>{
    const row=confirmed.rows.find(row=>row.id===choice.id);
    return row?{...choice,name:row.name,phone:row.phone,birthday:row.birthday,emergencyContactName:row.emergencyContactName,emergencyContactPhone:row.emergencyContactPhone,emergencyContactRelation:row.emergencyContactRelation,linked:!!row.linkedStaffId}:choice;
  });
  const teacherChoices=sourceTeacherChoices.map(choice=>{
    const row=confirmed.rows.find(row=>row.id===choice.id);
    return row?{...choice,name:row.name}:choice;
  });
  const [linkedStaffId,setLinkedStaffId]=useState("");
  const selectedCounterpart=counterpartChoices.find(c=>c.id===linkedStaffId);
 const [hideTestData,setHideTestData]=useState(music);
  const [selected,setSelected]=useState<string[]>([]);
  const [search, setSearch] = useState(""),
    [filter, setFilter] = useState("all"),
    [role, setRole] = useState("all"),
    [open, setOpen] = useState(initialCreate&&canManage),
    [person, setPerson] = useState<Person | null>(null),
    [kind, setKind] = useState<"coach" | "manager">(accountKind??"coach"),
    [error, setError] = useState(""),
    [key, setKey] = useState(()=>initialCreate&&canManage?crypto.randomUUID():"");
  const feeEnabled=feeAccess&&(financeScope===null||!!person&&financeScope.includes(person.id));
  const canEditFees=editFeeAccess&&(financeScope===null||!!person&&financeScope.includes(person.id));
  const [financeTeacherDraft,setFinanceTeacherIds]=useState<string[]|null>(null);
  const [coachEnabled,setCoachEnabled]=useState(accountKind!=="manager");
  const [qualificationIds,setQualificationIds]=useState<string[]>([]);
  const [mounted,setMounted]=useState(false);
  useEffect(()=>setMounted(true),[]);
  const [qualificationSearch,setQualificationSearch]=useState("");
  const [qualificationScope,setQualificationScope]=useState("all");
  const [qualificationPage,setQualificationPage]=useState(0);
  const qualificationItems=music?Array.from(new Map(templates.map(t=>[t.musicSubjectId??t.id,{...t,name:t.subjectName??t.name}])).values()):templates;
  const matchingTemplates=qualificationItems.filter(t=>(t.currentTeaching!==false||qualificationIds.includes(t.id)||qualificationScope==="other")&&(music?t.name:courseTemplateLabel(t)).toLocaleLowerCase().includes(qualificationSearch.trim().toLocaleLowerCase()) && (qualificationScope!=="selected" || qualificationIds.includes(t.id)));
  const qualificationPages=Math.max(1,Math.ceil(matchingTemplates.length/10));
  const visibleQualificationPage=Math.min(qualificationPage,qualificationPages-1);
  const [qualificationsTouched,setQualificationsTouched]=useState(false);
  const [conflicts,setConflicts]=useState<ConflictItem[]>([]);
  const [tab,setTab]=useState("basic");
  const [submitAfterTime,setSubmitAfterTime]=useState(false);
  const availabilitySave=useRef<CourseAvailabilitySaveHandle>(null);
  const [scheduleVisited,setScheduleVisited]=useState(false);
  const [availabilityVisited,setAvailabilityVisited]=useState(false);
  const unifiedTeachingTabs=!source&&(music||sportsNative);
  const [availabilityGuard,setAvailabilityGuard]=useState({dirty:false,pending:false});
  const [incomePending,setIncomePending]=useState(false);
  const [permissionFeedback,setPermissionFeedback]=useState<CourseWorkPermissionFeedback|null>(null);
  const updateAvailabilityGuard=useCallback((value:{dirty:boolean;pending:boolean})=>setAvailabilityGuard(value),[]);
  const [readOnly,setReadOnly]=useState(false);
  const [dirty,setDirty]=useState(false);
  const [selectedCustomerId,setSelectedCustomerId]=useState(initialCustomer?.linkMember?initialCustomer.id:"");
  const [linePickerOpen,setLinePickerOpen]=useState(true);
  const [teachingDirty,setTeachingDirty]=useState(false);
  const [sportsDefaults,setSportsDefaults]=useState(initialSportsDefaultFees);
  const [fees,setFees]=useState<Record<string,TeacherFeeDraft>>({});
  const [musicSettings,setMusicSettings]=useState<MusicTeacherSettings>({defaultRatio:null,subjectRules:{},revision:0});
  const [teachingVersion,setTeachingVersion]=useState<string>();
  const [defaultFeeDirty,setDefaultFeeDirty]=useState(false);
  const [feesReady,setFeesReady]=useState(initialCreate&&canManage);
  const [feesError,setFeesError]=useState("");
  const [,setInvalidTemplateId]=useState<string>();
  const [savedStaffId,setSavedStaffId]=useState("");
  const [reloadFees,setReloadFees]=useState(0);
  const syncRevision = useMusicDataRevision();
  const [loadedFeeRevision,setLoadedFeeRevision] = useState(0);
  const [backendRole, setBackendRole] = useState("STAFF");
  const [applyRolePreset, setApplyRolePreset] = useState(false);
  const [permissionDraft, setPermissions] = useState<string[]>([]);
  const [transitionPending, start] = useTransition();
  const pending=transitionPending||request.pending||incomePending,locked=pending||request.uncertain;
  useEffect(()=>{if(submitAfterTime&&!pending&&!availabilityGuard.pending){setSubmitAfterTime(false);document.getElementById("course-staff-form")?.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));}},[submitAfterTime,pending,availabilityGuard.pending]);
  const readTeaching = usePanelReader(source?"module-staff-teaching":"course-staff-teaching", source?.readTeaching??(unifiedTeachingTabs?readNativeCourseStaffTeaching:readCourseStaffTeaching));
  useCourseDraftGuard(source?.confirmDiscard!==false&&open&&(dirty||availabilityGuard.dirty),open&&(locked||availabilityGuard.pending));
  useEffect(() => {
    if (!open || (!unifiedTeachingTabs&&tab!=="qualifications") || (dirty && feesReady) || pending || (feesReady && loadedFeeRevision===syncRevision) || !person || (!canManage && !feeEnabled)) return;
    let active = true;
    readTeaching.read(person.id).then(result => {
      if (!active) return;
      if (!result.success) { setFeesError(result.error); return; }
      const loadedFees:Record<string,TeacherFeeDraft>=Object.fromEntries(result.fees.map(f => {
        if (sportsNative) {
          if (!f.rules.length) return [f.templateId,{mode:"INHERIT",value:"",revision:f.revision}];
          const parsed=compensationRule.safeParse(f.rules.length===1?f.rules[0]:null);
          if(!parsed.success)throw new Error(personnelText("教練計酬設定待核對"));
          return [f.templateId,{mode:parsed.data.mode,value:String(parsed.data.value),revision:f.revision}];
        }
        return [f.templateId, {
          mode: !f.rules.length ? "INHERIT" : f.rules.length === 1 && f.rules[0].mode === "SHARE" ? "SHARE" : "CLASS",
          value: f.rules.length === 1 && (f.rules[0].mode === "CLASS" || (music && f.rules[0].mode === "SHARE")) ? String(f.rules[0].value) : "",
          revision: f.revision,
        }];
      }));
      if(sportsNative)setSportsDefaults(result.defaults??[]);
      const loadedSettings=result.musicSettings??{defaultRatio:null,subjectRules:{},revision:0};
      setFees(loadedFees);
      setMusicSettings(loadedSettings);
      setTeachingVersion(result.version);
      setQualificationIds(result.qualificationIds);
      setFeesReady(true);
      setLoadedFeeRevision(syncRevision);
    }).catch(() => { if (active) setFeesError("授課費讀取失敗，請重試；尚未覆蓋原設定。"); });
    return () => { active = false; };
  }, [open, tab, feesReady, person, canManage, reloadFees, music, sportsNative, feeEnabled, templates, readTeaching, personnelText,unifiedTeachingTabs,dirty,loadedFeeRevision,pending,syncRevision]);
  const activeCount = staff.filter(p => p.active).length;
  const atLimit = maxStaff !== null && activeCount >= maxStaff;
  const order=useCourseDisplayOrder("staff",staff,displayOrder,canManage&&!search&&filter==="all"&&role==="all"&&!hideTestData&&!busyIds.length,p=>p.active,source?.order);
  const rows = staff
    .filter(
      (s) =>
        (s.id===savedStaffId || ((!hideTestData||!isCourseTestData(s.name)) && `${s.name} ${s.phone} ${s.email} ${s.contactEmail ?? ""}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()) &&
        (filter === "all" || s.active === (filter === "active")) &&
        (role === "all" || (role === "coach" ? s.coachEnabled : role === "both" ? s.kind === "manager" && s.coachEnabled : ["OWNER", "MANAGER", "STAFF"].includes(role) ? s.role === role : s.kind === role)))),
    )
    .sort((a, b) => Number(b.active) - Number(a.active)||order.compare(a,b));
  const allowedPermissionCodes = permissionGroups.flatMap((group) => group.codes.map((item) => item.code));
  const unrestrictedRole = backendRole === "OWNER" || backendRole === "ADMIN";
  const permissions = kind === "manager" && unrestrictedRole ? allowedPermissionCodes : permissionDraft;
  const financeTeacherIds = kind === "manager" && unrestrictedRole ? null : financeTeacherDraft;
  const [permissionSearch,setPermissionSearch]=useState("");
  const permissionQuery=permissionSearch.trim().toLocaleLowerCase();
  const visiblePermissionGroups = permissionGroups
    .map((group) => ({
      ...group,
      codes: group.codes.filter(({ code, label }) =>
        (!permissionQuery||`${personnelText(group.label)} ${code} ${personnelText(label)}`.toLocaleLowerCase().includes(permissionQuery)) && (source || !["teacher.compensation.read","teacher.compensation.manage","teacher.settlement.read","teacher.settlement.confirm","teacher.settlement.pay","teacher.income.read.self","teacher.booking.leave","teacher.booking.reschedule","teacher.session.leave","teacher.session.reschedule"].includes(code)),
      ),
    }))
    .filter((group) => group.codes.length);
  const activeRows=rows.filter(p=>p.active),inactiveRows=rows.filter(p=>!p.active);
  const inactiveForced=filter==="inactive"||!!search||role!=="all";
  const inactiveExpanded=inactiveForced||showInactive||inactiveRows.some(s=>s.id===savedStaffId);
  const staffPages=Math.max(1,Math.ceil(activeRows.length/20));
  const currentStaffPage=Math.min(staffPage,staffPages-1);
  const visibleRows=[...activeRows.slice(currentStaffPage*20,(currentStaffPage+1)*20),...(inactiveExpanded?inactiveRows:[])];
  function edit(p: Person | null) {
    if(locked)return;request.reset();setPermissionFeedback(null);
    setAvailabilityGuard({dirty:false,pending:false});setScheduleVisited(false);setAvailabilityVisited(false);
    setAvailabilityGuard({dirty:false,pending:false});
    setLinkedStaffId(p?.linkedStaffId??"");
    setMusicSettings({defaultRatio:null,subjectRules:{},revision:0});
    setDirty(false);setTeachingDirty(false);setDefaultFeeDirty(false);setFees({});setSportsDefaults(initialSportsDefaultFees);setTeachingVersion(undefined);setFeesReady(!p);setFeesError("");setInvalidTemplateId(undefined);
    setSelectedCustomerId(p?.customerId??"");setLinePickerOpen(!p?.customerId);
    setPerson(p);setCoachEnabled(p?.coachEnabled ?? accountKind!=="manager");setQualificationIds(p?.qualificationIds ?? []);setQualificationSearch("");setQualificationScope("all");setQualificationPage(0);setQualificationsTouched(false);setConflicts([]);setTab("basic");setReadOnly(!canManage || p?.canEdit === false);
    const allowed = new Set(permissionGroups.flatMap((g) => g.codes.map((c) => c.code)));
    setBackendRole(p?.role ?? "STAFF"); setApplyRolePreset(false);
    setPermissions((p?.role==="OWNER" ? allowedPermissionCodes : p?.permissions ?? rolePresets.STAFF ?? []).filter((permission) => allowed.has(permission)));
    setFinanceTeacherIds(p?.financeTeacherIds??financeScope);
    setPermissionSearch("");
    setKind(p?.kind ?? accountKind ?? "coach");
    setError("");
    setKey(crypto.randomUUID());
    setOpen(true);
  }
  function close() {
    if (locked || availabilityGuard.pending) return;
    if(onPanelClose&&(dirty||availabilityGuard.dirty)&&!window.confirm("尚有未儲存的變更，確定離開？"))return;
    setOpen(false);
    onPanelClose?.();
  }
  return (
    <div className={styles.workspace}>
      {notice&&<p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{notice}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <label className="min-w-48 flex-1 sm:max-w-xs">
          <span className="sr-only">搜尋人員</span>
          <input
            className={field}
            aria-label="搜尋人員"
            placeholder="搜尋姓名／電話／信箱"
            value={search}
            onChange={(e) => {setSelected([]);setSearch(e.target.value);setStaffPage(0);}}
          />
        </label>
        <select
          className={button}
          aria-label="人員角色"
          value={role}
          onChange={(e)=>{setSelected([]);setRole(e.target.value);}}
        >
          <option value="all">全部角色</option>
          <option value="OWNER">老闆</option><option value="MANAGER">店長</option><option value="STAFF">門市人員</option>
          <option value="coach">{music?personnelText("教師"):personnelText(courseDisplayText("教練", music))}</option>{staff.some(s=>s.kind==="manager"&&s.coachEnabled)&&<option value="both">舊資料兼任（待拆分）</option>}
        </select>
        <select
          className={button}
          aria-label="人員狀態"
          value={filter}
          onChange={(e) => {setSelected([]);setFilter(e.target.value);setStaffPage(0);}}
        >
          <option value="all">全部狀態</option>
          <option value="active">啟用</option>
          <option value="inactive">停用</option>
        </select>

        {canManage && (
          <button className="ml-auto min-h-11 shrink-0 whitespace-nowrap rounded-lg bg-primary-700 px-3 py-2 text-sm text-white hover:bg-primary-800" onClick={() => edit(null)}>
            {accountKind==="coach"?(source?`新增${source.personLabel}`:music?personnelText("新增教師"):personnelText(courseDisplayText("新增教練", music))):"新增人員"}
          </button>
        )}
      </div>
      {canManage && atLimit && <p className="text-xs text-amber-800">啟用人員已達上限（{activeCount}／{maxStaff}）。可建立停用人員；啟用時須有剩餘名額。</p>}
<div className={`flex flex-wrap items-center gap-x-5 gap-y-1 ${!music ? "min-h-11" : ""}`}>
      {music&&<CourseTestDataFilter names={staff.map(p=>p.name)} checked={hideTestData} onChange={v=>{setSelected([]);setStaffPage(0);setHideTestData(v);}}/>}
      {canManage && <CourseBatchBar driver={source?.status} key={`${hideTestData}:${search}:${filter}:${role}:${inactiveExpanded}`} canDelete={canManage&&!source} names={Object.fromEntries(visibleRows.map(p=>[p.id,p.name]))} kind="staff" blockedIds={busyIds} states={Object.fromEntries(visibleRows.map(p=>[p.id,p.active]))} onApplied={applyStatus} onPendingChange={setStatusBusy} ids={visibleRows.map(p=>p.id)} selected={selected} onChange={setSelected}/>}
      {!music && <p className="ml-auto whitespace-nowrap text-sm text-earth-500">共 {rows.length} 筆／全部 {staff.length} 筆</p>}
</div>
      {music?<>      <div className="overflow-x-auto rounded-xl border border-earth-200 bg-white">
        <table data-striped-list className={"min-w-[720px] w-full text-left text-sm"}>
          <thead className="bg-earth-50">
            <tr>
              {["姓名", "聯絡方式", "身分", "LINE／通知", "操作"].map((t) => (
                <th key={t} className={`px-3 py-2 font-medium ${!music ? ({"姓名":"w-[20%]","電話":"w-[16%]","E-mail":"w-[28%]","身分":"w-[18%]","系統通知":"w-[12%]"} as Record<string,string>)[t] ?? "" : ""} whitespace-nowrap ${t==="操作"?"w-[72px] min-w-[72px] max-w-[72px] text-center":""}`}>
                  {t}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-earth-100">
            {visibleRows.map((p,index) => (
              <Fragment key={p.id}>
              {!p.active&&(index===0||visibleRows[index-1]?.active)&&<tr data-list-divider className="border-y border-earth-200 bg-earth-100"><td colSpan={5} className="px-3 py-1"><button type="button" disabled={inactiveForced} className="flex min-h-9 w-full items-center justify-between text-left font-medium text-earth-600 disabled:cursor-default" onClick={()=>{setSelected([]);setShowInactive(v=>!v);}}><span>停用人員（{inactiveRows.length}）</span><span>{inactiveForced?"篩選結果":inactiveExpanded?"收合":"展開"}</span></button></td></tr>}
              <tr
                {...order.rowProps(p.id)}
                className={p.active ? "" : "bg-earth-50/80 text-earth-400"}
              >
                <td className="whitespace-nowrap px-3 py-1">{canManage&&order.handle(p.id,p.name)}{canManage && p.canEdit !== false && <input type="checkbox" aria-label={`選取 ${p.name}`} className="mr-2" disabled={busyIds.includes(p.id)} checked={selected.includes(p.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/>}{<button type="button" className="min-h-11 font-medium text-primary-900 hover:underline" onPointerEnter={()=>readTeaching.prefetch(p.id)} onFocus={()=>readTeaching.prefetch(p.id)} onTouchStart={()=>readTeaching.prefetch(p.id)} onClick={()=>{edit(p);setReadOnly(music || !canManage || p?.canEdit === false);}}>{p.name}</button>}{!p.active && p.assignments.length>0 && <span className="ml-2 text-xs text-amber-800">{p.assignments.length} 堂待交接</span>}</td>
                <td className="px-3 py-1"><a className="block min-h-11 whitespace-nowrap text-primary-800 hover:underline" href={p.phone?`tel:${p.phone}`:undefined}>{p.phone||"—"}</a><span className="block max-w-64 break-words text-earth-600">{(p.kind==="manager"?p.email:p.contactEmail)||""}</span></td>
                <td className="px-3 py-1"><div className="flex flex-wrap items-center gap-x-3">{personnelText(identity(p,music))}{p.coachEnabled&&<button type="button" disabled={busyIds.includes(p.id)} onClick={()=>{edit(p);setTab("qualifications");}} className="min-h-11 text-left text-sm text-primary-800">{p.qualificationsConfirmed&&teachingQualificationCount(templates,p.qualificationIds,music||sportsNative)>0?`可教 ${teachingQualificationCount(templates,p.qualificationIds,music||sportsNative)} 項`:"授課待設定"}</button>}{!p.active&&<span className="text-earth-500">停用</span>}</div></td>
                <td className="px-3 py-1">{p.coachEnabled?<button type="button" disabled={busyIds.includes(p.id)} onClick={()=>{edit(p);setTab("work");}} className="min-h-11 text-left text-primary-800">{p.coachLoginReady?(p.notificationsEnabled===false?"LINE 已綁定・通知關閉":"LINE 已綁定"):"LINE 未綁定"}</button>:<span className="text-earth-500">{p.notificationsEnabled===false?"通知已關閉":p.coachLoginReady?"通知已開啟":"待連結 LINE"}</span>}</td>
                <td className="whitespace-nowrap px-3 py-1 text-center"><ExclusiveMenu quiet triggerText="⋯" label={`${p.name}操作`}>{!source&&previewStoreId&&canAssignRoles&&canManage&&canEditFees&&p.canEdit!==false&&p.coachEnabled&&(financeScope===null||financeScope.includes(p.id))&&<CourseFeeHistoryCorrection storeId={previewStoreId} staffId={p.id} name={p.name} music={music} templates={templates.map(t=>({id:t.id,name:t.name}))}/>}<button type="button" className="min-h-11 w-full px-3 text-left text-sm" onClick={()=>edit(p)}>{canManage&&p.canEdit!==false?"編輯":"查看"}</button>{canManage&&p.canEdit!==false&&<CourseStatusButton quiet kind="staff" id={p.id} disabled={busyIds.includes(p.id)} active={p.active} onApplied={applyStatus} onPendingChange={setStatusBusy}/>} {p.coachEnabled&&<button type="button" className="min-h-11 w-full px-3 text-left text-sm" onClick={()=>{edit(p);setTab("qualifications");}}>授課設定</button>}{music&&p.coachEnabled&&salaryHref&&(financeScope===null||financeScope.includes(p.id))&&<DashboardLink className="flex min-h-11 w-full items-center px-3 text-left text-sm" href={`${salaryHref}?teacherId=${encodeURIComponent(p.id)}`}>薪資</DashboardLink>}{music&&p.coachEnabled&&previewStoreId&&<FrontendPreviewQuickLink storeId={previewStoreId} personId={p.id} role="work" label={personnelText("預覽教師工作台")}/>}</ExclusiveMenu></td>
              </tr>
              </Fragment>
            ))}
            {!inactiveExpanded&&inactiveRows.length>0&&<tr data-list-divider className="border-y border-earth-200 bg-earth-100"><td colSpan={5} className="px-3 py-1"><button type="button" className="flex min-h-9 w-full items-center justify-between text-left font-medium text-earth-600" onClick={()=>{setSelected([]);setShowInactive(true);}}><span>停用人員（{inactiveRows.length}）</span><span>展開</span></button></td></tr>}
          </tbody>
        </table>
      </div>
</>:<>      <CourseStaffList music={music} inactiveCount={inactiveRows.length} inactiveForced={inactiveForced} inactiveExpanded={inactiveExpanded} onToggleInactive={()=>{setSelected([]);setShowInactive(v=>!v);}} rows={visibleRows.map((p):CourseStaffDisplayRow=>({
        id:p.id,name:p.name,phone:p.phone,email:p.kind==='manager'?p.email:p.contactEmail??'',active:p.active,rowProps:order.rowProps(p.id),onPrefetch:()=>readTeaching.prefetch(p.id),onOpen:()=>{edit(p);setReadOnly(!canManage||p.canEdit===false);},
        beforeName:<>{canManage&&order.handle(p.id,p.name)}{canManage&&p.canEdit!==false&&<input type="checkbox" aria-label={`選取 ${p.name}`} className="mr-2" disabled={busyIds.includes(p.id)} checked={selected.includes(p.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/>}</>,
        afterName:!p.active&&p.assignments.length>0?<span className="ml-2 text-xs text-amber-800">{p.assignments.length} 堂待交接</span>:undefined,
        identity:<>{source&&p.kind==='coach'?source.personLabel:personnelText(identity(p,music))}{p.coachEnabled&&<button type="button" disabled={busyIds.includes(p.id)} onClick={()=>{edit(p);setTab('qualifications');}} className="min-h-11 text-left text-sm text-primary-800">{p.qualificationsConfirmed&&teachingQualificationCount(templates,p.qualificationIds,music||sportsNative)>0?`可${source?"服務":"教"} ${teachingQualificationCount(templates,p.qualificationIds,music||sportsNative)} 項`:'授課待設定'}</button>}{!p.active&&<span className="text-earth-500">停用</span>}</>,
        notifications:source&&!p.coachEnabled?<span className="text-earth-500">後台帳號</span>:p.coachEnabled?<button type="button" disabled={busyIds.includes(p.id)} onClick={()=>{edit(p);setTab('work');}} className="min-h-11 text-left text-primary-800">{source?(p.coachLoginReady?'會員已連結・LINE 關閉':'尚未連結會員'):p.coachLoginReady?(p.notificationsEnabled===false?'LINE 已綁定・通知關閉':'LINE 已綁定'):'LINE 未綁定'}</button>:<span className="text-earth-500">{p.notificationsEnabled===false?'通知已關閉':p.coachLoginReady?'通知已開啟':'待連結 LINE'}</span>,
        actions:<ExclusiveMenu quiet triggerText="⋯" label={`${p.name}操作`}>{!source&&previewStoreId&&canAssignRoles&&canManage&&canEditFees&&p.canEdit!==false&&p.coachEnabled&&(financeScope===null||financeScope.includes(p.id))&&<CourseFeeHistoryCorrection storeId={previewStoreId} staffId={p.id} name={p.name} music={music} templates={templates.map(t=>({id:t.id,name:t.name}))}/>}<button type="button" className="min-h-11 w-full px-3 text-left text-sm" onClick={()=>edit(p)}>{canManage&&p.canEdit!==false?'編輯':'查看'}</button>{canManage&&p.canEdit!==false&&<CourseStatusButton driver={source?.status} quiet kind="staff" id={p.id} disabled={busyIds.includes(p.id)} active={p.active} onApplied={applyStatus} onPendingChange={setStatusBusy}/>} {p.coachEnabled&&<button type="button" className="min-h-11 w-full px-3 text-left text-sm" onClick={()=>{edit(p);setTab('qualifications');}}>授課設定</button>}</ExclusiveMenu>
      }))}/>
</>}
      {staffPages>1 && <nav aria-label="人員分頁" className="mt-3 flex flex-wrap items-center justify-end gap-3 text-sm"><span>啟用 {activeRows.length} 人 · 第 {currentStaffPage+1}／{staffPages} 頁</span><button className={button} disabled={!currentStaffPage} onClick={()=>setStaffPage(currentStaffPage-1)}>上一頁</button><button className={button} disabled={currentStaffPage+1>=staffPages} onClick={()=>setStaffPage(currentStaffPage+1)}>下一頁</button></nav>}
      {open && mounted && createPortal(
        <CourseStaffEditorFrame className={`${styles.panel} ${music ? "" : "fitness-management-editor"}`} titleId="course-staff-title" title={<>{person ? (readOnly ? (accountKind==="coach" ? (source?`查看${source.personLabel}`:music?personnelText("查看教師"):personnelText(courseDisplayText("查看教練", music))):"查看人員"):(accountKind==="coach" ? (source?`編輯${source.personLabel}`:music?personnelText("編輯教師"):personnelText(courseDisplayText("編輯教練", music))):"編輯人員")) : (accountKind==="coach" ? (source?`新增${source.personLabel}`:music?personnelText("新增教師"):personnelText(courseDisplayText("新增教練", music))):"新增人員")}
              {person&&<span>・{person.name}</span>}
              {accountKind === "coach" && <CourseSetupStepBadge step="coach" />}</>} headerAction={<>{person && person.coachEnabled && previewStoreId && (!source||source.previewEnabled) && <FrontendPreviewQuickLink storeId={previewStoreId} personId={person.id} role="work" label={source?`預覽${source.personLabel}工作頁`:music?"預覽老師工作頁":"預覽教練工作頁"} />}</>} onClose={close} locked={locked} value={tab} items={[["basic","基本資料"],...(coachEnabled?[["qualifications",music?"授課與拆帳":"授課設定"],...(unifiedTeachingTabs?[...(person?[["availability","授課時間與課表"]]:[]),["work","工作權限與 LINE"]]:[["work","LINE 與權限"],...(person?(sportsNative?[["schedule","授課明細"],["availability","授課時間"]]:[["schedule","課表與時間"]]):[])])]:[]),...(kind==="manager"?[["permissions","後台帳號／權限"]]:[])].map(([id,label])=>[id,source?label.replaceAll("授課","服務"):label])} onTabChange={id=>{setTab(id);if(id==="schedule")setScheduleVisited(true);if(id==="availability")setAvailabilityVisited(true);}}>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
            {!person && tab === "basic" && (kind === "manager" || atLimit) && <p className={`mb-3 text-sm ${atLimit ? "text-amber-800" : "text-earth-600"}`}>啟用人員 {activeCount} 位。{atLimit ? "啟用人員已達上限，可選停用建立；日後啟用仍須檢查額度。" : `店務使用信箱登入，${personnelText(music?"教師":courseDisplayText("教練", music))}另建帳號並連結 LINE 會員。`}</p>}
            <CourseConflicts items={conflicts}/>
            {tab==="work"&&person?.kind==="coach"&&person.coachEnabled&&previewStoreId&&<section className="mb-4 border-b border-earth-100 pb-4"><h3 className="mb-2 font-medium text-primary-900">我的工作權限</h3><div className="grid auto-rows-fr grid-cols-[repeat(auto-fit,minmax(min(100%,250px),1fr))] gap-2">{(source?.workPermissions.map(p=>[p.permission,p.label])??[
              ["teacher.income.read.self","查看自己的薪酬"],
              ["teacher.booking.leave","代學員請假"],
              ["teacher.booking.reschedule","替學員改期"],
              ["teacher.session.leave","自己請假（整堂停課）"],
              ["teacher.session.reschedule","自己調課（整堂改時間）"],
            ]).map(([permission,label])=><CourseOwnIncomeSwitch save={source?.savePermission} key={`${person.id}:${permission}`} permission={permission} label={label} storeId={previewStoreId} staffId={person.id} initialEnabled={person.permissions.includes(permission)} canEdit={canManageOwnIncome&&!readOnly} onFeedback={setPermissionFeedback} blocked={dirty||transitionPending||request.pending||request.uncertain||incomePending} storeEnabled={personalIncomeEnabled} music={music} lineBound={person.coachLoginReady} onPendingChange={setIncomePending} onSaved={data=>{
              const updated={...person,...(data.revision===undefined?{}:{revision:data.revision}),updatedAt:data.updatedAt,permissions:[...person.permissions.filter(p=>p!==permission),...(data.enabled?[permission]:[])]};
              confirmed.confirm(updated);setPerson(updated);
            }}/>)}</div>{!personalIncomeEnabled&&<p className="mt-2 text-sm text-earth-600">門市尚未開放本人薪酬查詢。</p>}</section>}
            {error && (
              <p role="alert" className="mb-3 text-red-700">
                {error}
              </p>
            )}
            {readOnly && person && <section className="space-y-3">{unifiedTeachingTabs&&tab==="availability"&&<><CourseStaffAvailabilityEditor staffId={person.id} readOnly/><CourseStaffAssignments items={person.assignments} label="已排課程"/></>}
              {music ? <>
              {tab === "basic" && music && <><CustomerDetailFields className="@min-[44rem]/staff:grid-cols-3" items={[
                {label:"姓名",value:person.name},{label:"身分",value:personnelText(identity(person,music))},{label:"狀態",value:person.active?"啟用":"停用"},
                {label:"電話",value:person.phone||"未填"},{label:"Email",value:person.kind==="manager"?person.email:person.contactEmail||"未填"},{label:"生日",value:person.birthday||"未填"},
                {label:"系統通知",value:person.notificationsEnabled===false?"關閉":"開啟"},
              ]}/><details><summary className="min-h-11 cursor-pointer py-2">緊急聯絡資料</summary><CustomerDetailFields items={[{label:"姓名",value:person.emergencyContactName||"未填"},{label:"關係",value:person.emergencyContactRelation||"未填"},{label:"電話",value:person.emergencyContactPhone||"未填"}]}/></details></>}
              {tab === "basic" && !music && <dl className={music?"divide-y divide-earth-100":"grid gap-x-6 sm:grid-cols-2"}>{[["姓名",person.name],["身分",personnelText(identity(person,music))],["電話",person.phone || "未填"],["Email",person.kind==="manager"?person.email:person.contactEmail||"未填"],["系統通知",person.notificationsEnabled===false?"關閉":"開啟"],["生日",person.birthday || "未填（選填）"],["緊急聯絡",[person.emergencyContactName || "姓名未填",person.emergencyContactRelation || "關係未填",person.emergencyContactPhone || "電話未填"].join("／")],["狀態",person.active ? "啟用":"停用"]].map(([label,value])=><div key={label} className="grid grid-cols-[6rem_1fr] gap-2 border-b border-earth-100 py-2 text-sm"><dt className="text-earth-500">{label}</dt><dd>{value}</dd></div>)}</dl>}
              {(tab === "qualifications" || tab === "work") && <>
                {tab === "qualifications" && <><p className="rounded-lg bg-primary-50 px-3 py-2 text-sm">授課設定：{person.qualificationsConfirmed && qualificationIds.length ? "已設定可教授課程" : "待補"}</p>{!music && <details><summary className="min-h-11 cursor-pointer py-2">可教授課程</summary><p>{templates.filter(t=>qualificationIds.includes(t.id)).map(t=>t.name).join("、")||"尚未設定"}</p></details>}</>}
                {tab === "work" && <><details><summary className="min-h-11 cursor-pointer py-2">會員連結 · {person.coachLoginReady?"已開通工作入口":"尚未開通工作入口"}</summary><p>{person.customerId ? customers.find(c=>c.id===person.customerId)?.name??"已連結會員":"尚未連結會員"}</p><p className="py-2 text-sm text-earth-600">授課資格與登入分開管理；編輯會員連結後開通工作入口。</p></details></>}
              </>}
</> : <>              {tab === "basic" && <dl className={music?"divide-y divide-earth-100":"grid gap-x-6 sm:grid-cols-2"}>{[["姓名",person.name],["身分",source&&person.kind==='coach'?source.personLabel:personnelText(identity(person,music))],["電話",person.phone || "未填"],["Email",person.kind==="manager"?person.email:person.contactEmail||"未填"],["系統通知",person.notificationsEnabled===false?"關閉":"開啟"],["生日",person.birthday || "未填（選填）"],["緊急聯絡",[person.emergencyContactName || "姓名待補",person.emergencyContactRelation || "關係待補",person.emergencyContactPhone || "電話待補"].join("／")],["狀態",person.active ? "啟用":"停用"]].map(([label,value])=><div key={label} className="grid grid-cols-[6rem_1fr] gap-2 border-b border-earth-100 py-2 text-sm"><dt className="text-earth-500">{label}</dt><dd>{value}</dd></div>)}</dl>}
              {(tab === "qualifications" || tab === "work") && <><h3 className="font-medium">授課設定狀態</h3><p>{person.qualificationsConfirmed && qualificationIds.length ? "已設定可教授課程" : "授課設定待補"}</p><h3 className="font-medium">可教授課程</h3><p>{templates.filter(t=>qualificationIds.includes(t.id)).map(courseTemplateLabel).join("、") || "尚未設定"}</p><h3 className="pt-3 font-medium">{music?personnelText("老師登入狀態"):personnelText(courseDisplayText("教練登入狀態", music))}</h3><p>{person.coachLoginReady ? (music?personnelText("已開通老師登入"):personnelText(courseDisplayText("已開通教練登入", music))) : (music?personnelText("尚未開通老師登入"):personnelText(courseDisplayText("尚未開通教練登入", music)))}</p>{!person.coachLoginReady && <p className="text-sm text-earth-600">先由授課人員完成本店會員登入，再編輯此頁「連結既有顧客」並儲存。授課設定與登入分開，不影響店長依資格排課。</p>}<h3 className="pt-3 font-medium">會員連結</h3><p>{person.customerId ? customers.find(c=>c.id===person.customerId)?.name ?? "已連結會員" : "尚未連結 · 我的工作尚不可使用"}</p>{person.customerId && <p>{person.memberEnabled ? "會員專區／我的工作":"僅我的工作"}</p>}{person.assignments.length ? <CourseStaffAssignments itemHref={source?.assignmentHref} service={!!source} items={person.assignments} label={person.active?"目前授課":"待交接課次"}/> : <p className="pt-3 text-earth-500">沒有未結束且未取消的課次。</p>}</>}
</>}
              {tab === "qualifications" && music && feeEnabled && feesReady && <TeachingPlanFeeEditor readOnly qualificationReadOnly plans={teachingPlans} templates={templates.filter(t=>qualificationIds.includes(t.id))} qualificationIds={qualificationIds} fees={fees} settings={musicSettings} onSettings={()=>{}} onQualification={()=>{}}/>}
              {tab === "schedule" && <CourseStaffAssignments itemHref={source?.assignmentHref} service={!!source} items={person.assignments} label="已排課程" fitness/>}
              {tab === "permissions" && <><h3 className="font-medium">後台登入</h3><p>{person.email}</p><h3 className="pt-3 font-medium">店內管理權限</h3>{permissionGroups.map(g=><details key={g.label}><summary className="min-h-11 cursor-pointer py-3">{g.label} · {g.codes.filter(c=>permissions.includes(c.code)).length} 項</summary><p>{g.codes.filter(c=>permissions.includes(c.code)).map(c=>c.label).join("、") || "未開啟"}</p></details>)}</>}
            </section>}
            <form
              id="course-staff-form"
              key={person?.id??key}
              noValidate
              hidden={readOnly}
              onInvalidCapture={(e)=>{const details=(e.target as HTMLElement).closest("details");if(details)details.open=true;const group=(e.target as HTMLElement).closest<HTMLElement>("[data-staff-tab]");if(group)setTab(group.dataset.staffTab!);}}
              onChangeCapture={e=>{if(!(e.target as HTMLElement).closest("[data-browse-control]")){setDirty(true);if((e.target as HTMLElement).closest('[data-staff-tab="qualifications"]'))setTeachingDirty(true);}}}
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (pending || submitLock.current || (teachingDirty && !feesReady)) return;

                const invalidFee=teachingDirty && coachEnabled && feeEnabled && canEditFees ? qualificationIds.find(id=>{if(!fees[id]||fees[id].mode==="INHERIT")return false;const raw=fees[id].value;const value=Number(raw);return !raw.trim() || !Number.isFinite(value) || value<0 || value>(fees[id].mode==="SHARE"?100:1000000) || Math.abs(value*100-Math.round(value*100))>0.000001;}) : undefined;

                if(invalidFee){setInvalidTemplateId(invalidFee);setTab("qualifications");setQualificationSearch("");setQualificationScope("all");setQualificationPage(Math.max(0,Math.floor(templates.findIndex(t=>t.id===invalidFee)/10)));setError(`請填寫「${templates.find(t=>t.id===invalidFee)?.name??"課程"}」的分潤（比例 0 至 100%，固定金額 0 至 1,000,000 元，最多兩位小數）。`);return;}
                const invalid=e.currentTarget.querySelector<HTMLInputElement | HTMLSelectElement>("input:invalid,select:invalid,textarea:invalid");
                if(invalid){const group=invalid.closest<HTMLElement>("[data-staff-tab]");if(group)setTab(group.dataset.staffTab!);setQualificationSearch("");setError("請完成標示的欄位。");requestAnimationFrame(()=>{const details=invalid.closest("details");if(details)details.open=true;invalid.focus();invalid.reportValidity();});return;}
                const submittedForm=e.currentTarget;
                const d = new FormData(submittedForm);
                const deactivating=person?.active && d.get("active")==="no";
                if(!request.uncertain && person?.linkedStaffId && !linkedStaffId && !window.confirm("確定解除同一人連結？兩個身分及過往紀錄都會保留。"))return;
                if(!request.uncertain && deactivating && !window.confirm(`確認停用？立即撤銷所有工作存取，${person.assignments.length} 堂未結束課次保留待交接；會員與歷史不變。`)) return;
                if(!request.uncertain && person && kind === "manager" && backendRole !== (person.role ?? "STAFF") && !window.confirm(`確認將 ${person.name} 的後台角色改為 ${backendRole}？將依目前選定的權限儲存。`))return;
                submitLock.current=true;
                start(async () => {
                  try {
                    const r = await request.save({expectedVersion:person?.updatedAt??null,values:{
                      ...source?.extraValues(person,d),
                      id: person?.id,
                      linkedStaffId,
                      name: d.get("name"),
                      kind,
                      coachEnabled,
                      qualificationIds: coachEnabled ? qualificationIds : person?.qualificationIds ?? [],
                      qualificationsConfirmed: coachEnabled ? (!person || person.qualificationsConfirmed || qualificationsTouched) : person?.qualificationsConfirmed ?? false,
                      teachingVersion:teachingVersion??person?.updatedAt,

                      musicSettings: teachingDirty && (music||sportsNative) && coachEnabled && feeEnabled && canEditFees ? musicSettings : undefined,
                      teachingFees: teachingDirty && !music && !sportsNative && coachEnabled && feeEnabled && canEditFees ? qualificationIds.map(templateId => ({templateId, value: !fees[templateId] || fees[templateId].mode==="INHERIT" ? null : {mode: fees[templateId].mode, value: Number(fees[templateId].value)}, revision: fees[templateId]?.revision ?? 0})) : undefined,

                      emergencyContactRelation:d.get("emergencyContactRelation"),
                      birthday:d.get("birthday"),
                      confirmDeactivate:!!deactivating,
                      phone: d.get("phone"),
                      defaultClassFee:!music&&!sportsNative&&kind==="coach"&&feeEnabled&&canEditFees&&(!person||defaultFeeDirty) ? (d.get("defaultClassFee") ? Number(d.get("defaultClassFee")) : null) : undefined,
                      contactEmail: kind === "coach" ? d.get("contactEmail") : undefined,
                      emergencyContactName: d.get("emergencyContactName"),
                      emergencyContactPhone: d.get("emergencyContactPhone"),
                      email:
                        kind === "manager"
                          ? d.get("email")
                          : undefined,
                      password:
                        kind === "manager"
                          ? d.get("password") || undefined
                          : undefined,
                      customerId:
                        coachEnabled
                          ? d.get("customerId") || undefined
                          : undefined,
                      active: d.get("active") === "yes",
                      memberEnabled:
                        coachEnabled
                          ? d.get("memberEnabled") === "yes"
                          : person?.memberEnabled ?? true,
                      financeTeacherIds:music&&kind==="manager"?(unrestrictedRole?null:financeTeacherIds):undefined,
                      backendRole: kind === "manager" && (!person || backendRole !== (person.role ?? "STAFF")) ? backendRole : undefined,
                      applyRolePreset: kind === "manager" && applyRolePreset,
                      permissions:
                        kind === "manager" ? permissions : undefined,
                      requestKey: key,
                    }});
                    if (!r.success) {setError(r.error);setConflicts(courseStaffConflicts.safeParse("conflicts" in r?r.conflicts:[]).data??[]);}
                    else {
                      r.data.rows.forEach(row=>confirmed.confirm(row));
                      setSavedStaffId(person?.id??r.data.rows[0]?.id??"");
                      r.data.rows.forEach(row=>readTeaching.invalidate(row.id));
                      setNotice(r.syncWarning?"已儲存；其他頁面更新失敗，請重新整理核對。":music?(accountKind==="coach"?(person?personnelText("教師資料已儲存"):personnelText("教師已新增")):(person?"人員資料已儲存":"人員已新增")):"");
                      const saved=r.data.rows.find(row=>row.id===(person?.id??r.data.rows[0]?.id));
                      if(saved){if(guidedCoachSetup&&!person)setOpen(false);if(guidedCoachSetup&&previewStoreId)window.dispatchEvent(new CustomEvent(SETTINGS_SAVED,{detail:{storeId:previewStoreId}}));const password=submittedForm.querySelector<HTMLInputElement>('input[name="password"]');if(password)password.value="";setPerson(saved);setKey(crypto.randomUUID());setDirty(false);setTeachingDirty(false);setDefaultFeeDirty(false);setQualificationsTouched(false);setFeesReady(false);setError("");setConflicts([]);}
                    }
                  } catch {
                    setError("儲存失敗，請重試");
                  }finally{submitLock.current=false;}
                });
              }}
            >
              <fieldset disabled={readOnly || locked} className="contents">
              <div data-staff-tab="basic" hidden={tab!=="basic"} className={tab==="basic" ? music?"grid grid-cols-1 gap-2 @min-[28rem]/staff:grid-cols-3":"grid grid-cols-1 gap-3 min-[400px]:grid-cols-2" : "hidden"}>
              <CourseStaffBasicFields key={`basic:${linkedStaffId}`} name={person?.name??selectedCounterpart?.name??initialCustomer?.name??""} active={person?.active!==false} phone={person?.phone??selectedCounterpart?.phone??initialCustomer?.phone}/>
              {source?.basicFields(person)}

              {kind === "manager" && coachEnabled && <label className="col-span-full flex min-h-11 items-center gap-2"><input type="checkbox" checked={coachEnabled} onChange={e=>setCoachEnabled(e.target.checked)}/>兼任授課</label>}
              <CourseStaffPersonalFields email={kind==='coach'?person?.contactEmail??initialCustomer?.email??'':undefined} scopeKey={linkedStaffId} birthday={person?.birthday??selectedCounterpart?.birthday??initialCustomer?.birthday} emergencyContactName={person?.emergencyContactName??selectedCounterpart?.emergencyContactName??initialCustomer?.emergencyContactName} emergencyContactPhone={person?.emergencyContactPhone??selectedCounterpart?.emergencyContactPhone??initialCustomer?.emergencyContactPhone} emergencyContactRelation={person?.emergencyContactRelation??selectedCounterpart?.emergencyContactRelation}>
                <label hidden={!!source} className="col-span-full block">{kind==="coach"?"連結後台人員（同一人）":music?personnelText("連結教師（同一人）"):personnelText("連結教練（同一人）")}<select className={field} aria-label="連結既有身分" value={linkedStaffId} onChange={e=>{setLinkedStaffId(e.target.value);setDirty(true);}}><option value="">不連結</option>{counterpartChoices.filter(c=>!c.linked||c.id===person?.linkedStaffId).map(c=><option key={c.id} value={c.id}>{c.name}{c.phone?`（${c.phone}）`:""}</option>)}</select></label>
                {person?.linkedStaffId&&<p className="col-span-full text-sm text-earth-600">已連結：{person.linkedStaffName}・權限各自獨立</p>}
              </CourseStaffPersonalFields>
              </div>
              <div data-staff-tab="qualifications" hidden={tab!=="qualifications" || !coachEnabled} className="space-y-3">
                <section className="space-y-2">

                  {!music&&<div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-medium text-primary-900">{source?.compactServices?"服務與拆帳":feeEnabled?"授課課程／費用":"可教授課程"}</h3><span className="text-sm text-earth-500">{source?.compactServices?"新預約生效":"今天起生效，舊帳不變"} · 已選 {qualificationIds.length} {source?.compactServices?"項":"門"}</span></div>}

                  {!music && !sportsNative && feeEnabled && canEditFees && <label className="grid items-center gap-x-3 text-sm sm:grid-cols-[12rem_12rem_1fr]">預設授課費（元／堂）<input className={field} type="number" name="defaultClassFee" min="0" max="1000000" step="1" placeholder="未設定" defaultValue={person?.defaultClassFee??""} onChange={()=>{setDefaultFeeDirty(true);setTeachingDirty(true);}}/><span className="text-sm text-earth-500">留空沿用預設；0 不計費。</span></label>}

                  {sportsNative && feeEnabled && <p className="text-sm text-earth-600">{source?"勾選服務後設定拆帳，既有預約費率保留。":personnelText("教練預設沿用教學項目設定；有個別設定時優先套用。今天起的課次套用新費率，過去課次保留原費率。")}</p>}
                  {person && !person.qualificationsConfirmed && <p className="rounded-lg bg-secondary-50 p-2 text-sm text-earth-700">舊資料待補：調整可教授課程後儲存即可；未調整時維持待補，既有課次保留。</p>}
                  {!music&&<div data-browse-control className="flex flex-wrap gap-2"><input className={`${field} min-w-0 flex-1`} aria-label="搜尋可教授課程" placeholder={source?.compactServices?"搜尋服務名稱":"搜尋課程名稱"} value={qualificationSearch} onChange={e=>{setQualificationSearch(e.target.value);setQualificationPage(0);}}/>
                  <select className="min-h-11 rounded-xl border border-earth-200 px-2 text-sm" aria-label="授課課程篩選" value={qualificationScope} onChange={e=>{setQualificationScope(e.target.value);setQualificationPage(0);}}><option value="all">{source?.compactServices?"目前服務":"目前課程"}</option><option value="other">包含其他項目</option><option value="selected">已選（{qualificationIds.length}）</option></select></div>}
                  {feeEnabled&&!feesReady ? <p role="status" className="rounded-lg bg-earth-50 p-3 text-sm">{feesError || "讀取授課設定中…"}{feesError && <button type="button" className={button} onClick={()=>{setFeesError("");setReloadFees(v=>v+1);}}>重試</button>}</p> : (music||sportsNative)&&!source ? <TeachingPlanFeeEditor key={person?.id??"new"} plans={teachingPlans} showFees={feeEnabled} templates={templates} qualificationIds={qualificationIds} fees={fees} settings={musicSettings} readOnly={!canEditFees} qualificationReadOnly={!canManage} onSettings={v=>{setMusicSettings(v);setDirty(true);setTeachingDirty(true);}} onQualification={(id,selected)=>{setQualificationsTouched(true);setDirty(true);setTeachingDirty(true);setQualificationIds(ids=>selected?[...new Set([...ids,id])]:ids.filter(v=>v!==id));}}/> : <div className={source?.compactServices?"max-h-[min(42vh,22rem)] overflow-y-auto overscroll-contain rounded-xl border border-earth-200 divide-y divide-earth-100":"rounded-xl border border-earth-200 divide-y divide-earth-100"}>
                    {matchingTemplates.slice(visibleQualificationPage*10,(visibleQualificationPage+1)*10).map(t => {
                      const groupIds=music&&t.musicSubjectId?templates.filter(v=>v.musicSubjectId===t.musicSubjectId).map(v=>v.id):[t.id];
                      const selected = groupIds.some(id=>qualificationIds.includes(id));
                      return <CourseStaffServiceRow key={t.id} name={music?t.name:courseTemplateLabel(t)} selected={selected} wide={sportsNative} compact={source?.compactServices} inactiveLabel={t.currentTeaching===false?(t.isActive===false?"停用":sportsNative?"歷史項目":"未販售"):undefined} onSelect={value=>{setQualificationsTouched(true);setQualificationIds(ids=>value?[...new Set([...ids,...groupIds])]:ids.filter(id=>!groupIds.includes(id)));}}>

                        {selected&&feeEnabled&&source?.feeFields?.(person,t.id,fees[t.id]?.mode??"INHERIT")}
                        {selected && feeEnabled && sportsNative ? <SportsCoachFeeFields compact={source?.compactServices} allowInherit={!source||!!source.allowInheritFee?.(t.id)} name={courseTemplateLabel(t)} draft={fees[t.id]} defaultRules={sportsDefaults.find(f=>f.templateId===t.id)?.rules} disabled={!canEditFees} onChange={value=>setFees(old=>({...old,[t.id]:value}))}/> : selected && feeEnabled ? <label className="flex items-center gap-1"><input aria-label={`${courseTemplateLabel(t)}每堂授課費`} className={`${field} min-w-0`} type="number" inputMode="decimal" min="0" max="1000000" step="0.01" placeholder="沿用預設" value={fees[t.id]?.value ?? ""} onChange={e=>setFees(old=>({...old,[t.id]:e.target.value?{mode:"CLASS",value:e.target.value,revision:old[t.id]?.revision??0}:{mode:"INHERIT",value:"",revision:old[t.id]?.revision??0}}))}/><span className="shrink-0 text-xs">元／堂</span></label> : <span className="text-center text-earth-400">—</span>}

                      </CourseStaffServiceRow>;
                    })}
                    {!matchingTemplates.length && <p className="p-3 text-sm text-earth-500">沒有符合的課程</p>}
                  </div>}
                  {qualificationPages>1 && <nav aria-label="授課設定分頁" className="flex flex-wrap items-center justify-end gap-2 text-sm"><span>第 {visibleQualificationPage+1}／{qualificationPages} 頁</span><button type="button" className={button} disabled={!visibleQualificationPage} onClick={()=>setQualificationPage(visibleQualificationPage-1)}>上一頁</button><button type="button" className={button} disabled={visibleQualificationPage+1>=qualificationPages} onClick={()=>setQualificationPage(visibleQualificationPage+1)}>下一頁</button></nav>}
                </section>
              </div>
              <div data-staff-tab="work" hidden={tab!=="work" || !coachEnabled} className="space-y-3">
                <div className="flex min-h-11 flex-wrap items-center gap-2"><h3 className="font-medium text-primary-900">LINE 綁定</h3><span role="status" className="min-w-0 break-words text-sm text-earth-600">{selectedCustomerId?`${person?.customerId===selectedCustomerId?"已綁定":"待儲存"}・${customers.find(c=>c.id===selectedCustomerId)?.name??"LINE 會員"}`:person?.customerId?"待解除綁定・未儲存":"未綁定"}</span>{person?.customerId&&<button type="button" className="ml-auto min-h-11 px-2 text-sm text-primary-800" aria-expanded={linePickerOpen} onClick={()=>setLinePickerOpen(value=>!value)}>{linePickerOpen?"收合":"更換綁定"}</button>}</div>
              {coachEnabled && (
                <label className="block" hidden={!linePickerOpen}>
                  選擇 LINE 會員
                  <div data-browse-control><CourseCustomerPicker choices={source?.customerChoices} enabled={!readOnly && tab==="work" && linePickerOpen} name="customerId" initial={person?.customerId ? [{id:person.customerId,name:customers.find(c=>c.id===person.customerId)?.name??"已連結顧客"}] : !person&&initialCustomer?.linkMember?[{id:initialCustomer.id,name:initialCustomer.name}]:[]} onChange={rows=>{setSelectedCustomerId(rows[0]?.id??"");setDirty(true);}}/></div>

                  <span className="text-xs text-earth-500">
                    請選已完成本店 LINE 登入的顧客。
                  </span>
                </label>
              )}
              {coachEnabled && (
                <label className="block" hidden={!!source||!selectedCustomerId}>
                  可使用功能
                  <select
                    className={field}
                    name="memberEnabled"
                    defaultValue={
                      person?.memberEnabled === false ? "no" : "yes"
                    }
                  >
                    <option value="yes">會員專區＋我的工作</option>
                    <option value="no">僅我的工作</option>
                  </select>
                  <span className="text-sm text-earth-500">
                    {music?"連結後生效，顧客資料與歷史保留。":"連結後可使用「我的工作」，顧客資料與歷史保留。"}
                  </span>
                </label>
              )}

              </div>
              {!readOnly && !unifiedTeachingTabs && coachEnabled && person && scheduleVisited && <div data-browse-control data-staff-tab="schedule" hidden={tab!=="schedule"} className="space-y-3">
                <CourseStaffAssignments itemHref={source?.assignmentHref} service={!!source} items={person.assignments} label={person.active?"已排課程":"待交接課次"} fitness/>
                {!sportsNative&&<details><summary className="min-h-11 cursor-pointer border-t border-earth-100 py-2 font-medium text-primary-900">可授課時間</summary><CourseStaffAvailabilityEditor onEntityRevision={revision=>{setPerson(p=>p?{...p,revision}:p);}} source={source?.availability} key={person.id} storeId={previewStoreId} staffId={person.id} fitness externalSave saveRef={availabilitySave} onGuard={updateAvailabilityGuard}/></details>}
              </div>}
              {!readOnly&&unifiedTeachingTabs&&coachEnabled&&person&&availabilityVisited&&<div data-browse-control data-staff-tab="availability" hidden={tab!=="availability"} className="space-y-3"><CourseStaffAvailabilityEditor onEntityRevision={revision=>{setPerson(p=>p?{...p,revision}:p);}} key={person.id} storeId={previewStoreId} staffId={person.id} fitness externalSave saveRef={availabilitySave} onGuard={updateAvailabilityGuard}/><CourseStaffAssignments items={person.assignments} label="已排課程" fitness/></div>}
              {!unifiedTeachingTabs&&sportsNative&&coachEnabled&&person&&availabilityVisited&&<div data-browse-control data-staff-tab="availability" hidden={tab!=="availability"} className="space-y-3"><CourseStaffAvailabilityEditor onEntityRevision={revision=>{setPerson(p=>p?{...p,revision}:p);}} source={source?.availability} key={person.id} storeId={previewStoreId} staffId={person.id} fitness externalSave saveRef={availabilitySave} onGuard={updateAvailabilityGuard}/></div>}
              <div data-staff-tab="permissions" hidden={tab!=="permissions"} className="space-y-3">
                {kind === "manager" && <StaffRoleControl automaticPreset={!!source?.autoRolePermissions} role={backendRole} canAssignRoles={canAssignRoles} presets={rolePresets}
                  onRole={value => { setBackendRole(value); if(source?.autoRolePermissions){const allowed=new Set(source.editablePermissions??allowedPermissionCodes);setPermissions((rolePresets[value]??[]).filter(code=>allowed.has(code)));setApplyRolePreset(true);}setDirty(true); }}
                  onPreset={value => { setPermissions(backendRole==="OWNER"?allowedPermissionCodes:value); setApplyRolePreset(true); setDirty(true); }}/>}
                {source?.autoRolePermissions&&<p role="status" className="text-sm text-primary-800">已開啟 {permissions.length} 項 · 新增 {permissions.filter(code=>!person?.permissions.includes(code)).length} 項 · 移除 {(person?.permissions??[]).filter(code=>!permissions.includes(code)).length} 項；儲存後生效。</p>}
                <fieldset className="space-y-2 rounded-lg border border-earth-200 p-3" disabled={unrestrictedRole}><legend className="px-1 text-sm font-medium">薪酬權限</legend><div className="flex flex-wrap gap-3">{permissionGroups.flatMap(g=>g.codes).filter(p=>["teacher.compensation.read","teacher.compensation.manage","teacher.settlement.read","teacher.settlement.confirm","teacher.settlement.pay"].includes(p.code)).map(({code,label})=><label key={code} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={permissions.includes(code)} onChange={e=>{setPermissions(values=>e.target.checked?[...new Set([...values,code])]:values.filter(v=>v!==code));setDirty(true);}}/>{label}</label>)}</div></fieldset>
                {music&&permissions.some(code=>code.startsWith("teacher.compensation.")||code.startsWith("teacher.settlement."))&&<fieldset className="space-y-2 rounded-lg border p-3"><legend className="text-sm font-medium">教師財務範圍</legend><select aria-label={personnelText("教師財務範圍")} className={field} value={financeTeacherIds===null?"all":"selected"} onChange={e=>{setFinanceTeacherIds(e.target.value==="all"?null:[]);setDirty(true);}}><option value="all" disabled={financeScope!==null}>全店教師</option><option value="selected">指定教師</option></select>{financeTeacherIds!==null&&<div className="flex flex-wrap gap-3">{teacherChoices.map(t=><label key={t.id} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={financeTeacherIds.includes(t.id)} onChange={e=>{setFinanceTeacherIds(ids=>e.target.checked?[...(ids??[]),t.id]:(ids??[]).filter(id=>id!==t.id));setDirty(true);}}/>{t.name}</label>)}</div>}<p className="rounded bg-earth-50 p-2 text-sm text-earth-700">目前可查看：{financeTeacherIds===null?personnelText("全店教師"):financeTeacherIds.length?teacherChoices.filter(t=>financeTeacherIds.includes(t.id)).map(t=>t.name).join("、"):personnelText("尚未選擇教師")}。實際能查看或操作哪些資料，仍以下方拆帳／月結權限為準。</p>{financeTeacherIds!==null&&permissions.includes("teacher.settlement.confirm")&&<p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-900">「確認全店月結」需要全店教師範圍；目前指定教師範圍只可查看授權教師，請改選全店或關閉該權限。</p>}</fieldset>}

              {kind === "manager" && (
                  <div className="grid grid-cols-1 gap-3 min-[520px]:grid-cols-2">
                    <label className="block text-sm">
                      {music?"登入信箱（必填）":"登入信箱 *"}
                      <input
                        className={field}
                        name="email"
                        type="email"
                        defaultValue={person?.email}
                        required
                      />
                    </label>
                    <label className="block text-sm">
                      {person ? "重設密碼（留空保留原密碼）" : music?"登入密碼（必填，至少 8 字元）":"登入密碼 *（至少 8 字元）"}
                      <input
                        className={field}
                        name="password"
                        type="password"
                        minLength={8}
                        required={!person}
                        autoComplete="new-password"
                      />
                    </label>
                  </div>
              )}

              {kind === "manager" && (
                source?<>                <CourseStaffPermissionFields allCodes={allowedPermissionCodes} disabled={unrestrictedRole} groups={visiblePermissionGroups.map(g=>({...g,label:music?g.label:g.label.replaceAll("教師",courseDisplayText("教練",music))}))} editableCodes={source?.editablePermissions??allowedPermissionCodes} permissions={permissions} onChange={v=>{setPermissions(v);setDirty(true);}}/>

</>:<>                <fieldset disabled={unrestrictedRole} className="space-y-2"><details><summary className="min-h-11 cursor-pointer py-2 font-medium text-primary-800">進階權限・已開啟 {permissions.length}／{allowedPermissionCodes.length} 項</summary>
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-primary-800">店內管理權限</h3>
                      <p className="text-xs text-earth-500">已開啟 {permissions.length}／{allowedPermissionCodes.length} 項；套用範本後仍可逐項調整。</p>
                    </div>
                    <div className="flex gap-1">
                      {<button type="button" className="min-h-11 rounded-lg border border-earth-200 px-3 text-sm" onClick={()=>{setPermissions(allowedPermissionCodes.filter(code=>code.endsWith(".read")||code.endsWith(".view")));setDirty(true);}}>套用僅查看</button>}
                      <button type="button" className="min-h-11 rounded-lg border border-earth-200 px-3 text-sm" onClick={()=>{setPermissions(allowedPermissionCodes);setDirty(true);}}>全部開啟</button>
                      <button type="button" className="min-h-11 rounded-lg border border-earth-200 px-3 text-sm" onClick={()=>{setPermissions([]);setDirty(true);}}>全部清除</button>
                    </div>
                  </div>
                  <input
                    className={`${field} !min-h-10 !py-1.5 text-sm`}
                    aria-label="搜尋權限"
                    placeholder="搜尋權限名稱"
                    value={permissionSearch}
                    onChange={(event)=>setPermissionSearch(event.target.value)}
                    data-browse-control
                  />
                  <div className="grid grid-cols-1 gap-2 min-[520px]:grid-cols-2">
                    {visiblePermissionGroups.map((g) => {
                      const groupCodes = g.codes.map((item) => item.code);
                      const selectedCount = groupCodes.filter((code) => permissions.includes(code)).length;
                      return (
                        <details name={permissionQuery ? undefined : "staff-permission-sections"} key={g.label} open={permissionQuery ? true : undefined} className="rounded-lg border border-earth-200 bg-white px-3">
                          <summary className="cursor-pointer py-2 text-sm font-medium text-primary-800">
                            {personnelText(music ? g.label : g.label.replaceAll("教師", personnelText(courseDisplayText("教練", music))))} <span className="font-normal text-earth-500">{selectedCount}／{g.codes.length}</span>
                          </summary>
                          <div className="border-t border-earth-100 pb-2 pt-1">
{music && g.codes.some(item=>item.code.startsWith("teacher.")) && <fieldset className="space-y-2 rounded-lg border p-3"><legend className="text-sm font-medium">{personnelText("教師財務範圍")}</legend><select aria-label={personnelText("教師財務範圍")} className={field} value={financeTeacherIds===null?"all":"selected"} onChange={e=>{setFinanceTeacherIds(e.target.value==="all"?null:[]);setDirty(true);}}><option value="all" disabled={financeScope!==null}>{personnelText("全店教師")}</option><option value="selected">{personnelText("指定教師")}</option></select>{financeTeacherIds!==null&&<div className="flex flex-wrap gap-3">{teacherChoices.map(t=><label key={t.id} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={financeTeacherIds.includes(t.id)} onChange={e=>{setFinanceTeacherIds(ids=>e.target.checked?[...(ids??[]),t.id]:(ids??[]).filter(id=>id!==t.id));setDirty(true);}}/>{t.name}</label>)}</div>}<p className="rounded bg-earth-50 p-2 text-sm text-earth-700">目前可查看：{financeTeacherIds===null?personnelText("全店教師"):financeTeacherIds.length?teacherChoices.filter(t=>financeTeacherIds.includes(t.id)).map(t=>t.name).join("、"):personnelText("尚未選擇教師")}。實際能查看或操作哪些資料，仍以下方拆帳／月結權限為準。</p>{financeTeacherIds!==null&&permissions.includes("teacher.settlement.confirm")&&<p role="alert" className="rounded bg-amber-50 p-2 text-sm text-amber-900">{personnelText("「確認全店月結」需要全店教師範圍；目前指定教師範圍只可查看授權教師，請改選全店或關閉該權限。")}</p>}</fieldset>}
                            <div className="flex justify-end gap-1 pb-1">
                              <button type="button" className="rounded-md px-2 py-1 text-xs text-primary-800 hover:bg-primary-50" onClick={()=>{setPermissions((current)=>[...new Set([...current,...groupCodes])]);setDirty(true);}}>整組開啟</button>
                              <button type="button" className="rounded-md px-2 py-1 text-xs text-earth-600 hover:bg-earth-50" onClick={()=>{setPermissions((current)=>current.filter((code)=>!groupCodes.includes(code)));setDirty(true);}}>清除</button>
                            </div>
                            <div className="grid grid-cols-1 gap-x-2 min-[520px]:grid-cols-2">
                              {g.codes.map(({ code, label }) => (
                                <label key={code} className="flex min-h-9 items-center gap-2 rounded-md px-1 text-sm hover:bg-earth-50">
                                  <input
                                    className="h-4 w-4 shrink-0 accent-primary-700"
                                    type="checkbox"
                                    name="permission"
                                    value={code}
                                    checked={permissions.includes(code)}
                                    disabled={unrestrictedRole}
                                    onChange={(event) => setPermissions((current) => event.target.checked ? [...new Set([...current, code])] : current.filter((value) => value !== code))}
                                  />
                                  <span className="min-w-0 leading-tight">{personnelText(label)}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        </details>
                      );
                    })}
                  </div>
                  {!visiblePermissionGroups.length && <p className="rounded-lg border border-dashed border-earth-200 p-3 text-center text-sm text-earth-500">找不到符合的權限</p>}</details>
                </fieldset>
</>
              )}
              </div></fieldset>
            </form>
          </div>
          <footer className={fitnessEditorFooter}>
            {readOnly ? <button key="edit" type="button" className={button} disabled={!canManage || person?.canEdit === false} onClick={(event)=>{event.preventDefault();setReadOnly(false);}}>編輯資料</button> : <div className="flex items-center justify-end gap-2">
              <div data-course-permission-feedback role={permissionFeedback?.status==="error"||permissionFeedback?.status==="uncertain"?"alert":"status"} className={`mr-auto flex h-11 min-w-0 flex-1 items-center gap-2 overflow-y-auto text-sm ${permissionFeedback?.status==="error"||permissionFeedback?.status==="uncertain"?"text-red-700":"text-earth-600"}`}>
                <span className="min-w-0 break-words">{incomePending&&permissionFeedback?`${permissionFeedback.label}・儲存中…`:pending||availabilityGuard.pending?"儲存中…":dirty||availabilityGuard.dirty?"未儲存":permissionFeedback?`${permissionFeedback.label}・${permissionFeedback.status==="saved"?"已儲存 ✓":permissionFeedback.message??"請核對保存結果"}`:tab==="work"?"權限開關即時儲存":""}</span>
                {permissionFeedback?.status==="uncertain"&&<button type="button" className="min-h-11 shrink-0 text-primary-800 underline" onClick={()=>window.location.reload()}>重新整理核對</button>}
              </div>
              <button type="button" className={button} disabled={locked||availabilityGuard.pending} onClick={close}>取消</button>
              <button type="submit" form="course-staff-form" className={`${button} ${fitnessEditorSave} !border-primary-700 !bg-primary-700 !text-white`} disabled={locked||availabilityGuard.pending||(teachingDirty&&!feesReady)||(!!person&&!dirty&&!availabilityGuard.dirty)} onClick={event=>{
                if(!availabilityGuard.dirty)return;
                event.preventDefault();
                start(async()=>{if(!await availabilitySave.current?.save()){setTab(unifiedTeachingTabs?"availability":"schedule");return;}if(dirty)setSubmitAfterTime(true);});
              }}>{transitionPending||request.pending||availabilityGuard.pending?"儲存中…":request.uncertain?"重試確認儲存結果":!person?(accountKind==="coach"?(source?`新增${source.personLabel}`:music?personnelText("新增教師"):personnelText("新增教練")):"新增人員"):"儲存"}</button>
            </div>}
          </footer>
        </CourseStaffEditorFrame>, document.body
      )}
    </div>
  );
}


"use client";
import { RightSheetLayer } from "@/components/admin/right-sheet-host";
import {courseHasSeatLimit} from "@/lib/course-capacity";
import {useCustomerPlanPreload} from "@/components/admin/use-customer-plan-preload";
import {useIdleReadPreload} from "@/components/admin/use-calendar-month-preload";
import dynamic from "next/dynamic";
import {useRosterCustomerReader} from '@/components/admin/use-roster-customer-reader';
import {RosterCustomerPanel} from "./roster-customer-panel";
import {courseMemberWorkspaceCode} from "./member-workspace-entry";
import type {CourseAddOnCapabilities} from "@/server/services/course-add-ons";
const CourseBookingAddOns=dynamic(()=>import("@/components/add-ons/course-booking").then(m=>m.CourseBookingAddOns),{loading:()=> <p role="status">讀取附加項目中…</p>});
import {useCoursePersonnelText} from "@/components/course-personnel-label";

import type {CourseRosterSource,NativeRosterBooking,CourseRosterSnapshot,TeacherNoteSnapshotLease} from "./roster-source";
import {CourseRosterList,type CourseRosterDisplayRow} from "./roster-list";
import bookingLayout from "./sports-booking-layout.module.css";
import {startSportsBackgroundSync} from "@/lib/sports-background-sync";
import {readCourseSessionDetailClient} from "@/lib/course-session-detail-client";
import {readSportsSessionDetail} from "@/lib/sports-session-detail-client";
import {readCoursePurchaseOptions} from "@/lib/course-purchase-options-client";
import {usePanelReader} from "@/components/operations/panel-read-cache";
import {musicPanelRead} from "@/lib/music-panel-transport";
import { publishMusicFinanceChange, isMusicPreviewPage, subscribeMusicFinanceChange } from "@/lib/music-finance-sync";
import {CHECKOUT_OUTCOME_UNCONFIRMED,musicCheckoutTransport} from "@/lib/music-checkout-transport";
import { CoursePurchaseRecoveryNotice, useCoursePurchaseRecovery } from "./purchase-recovery";
import type { FeaturePresentationState } from "@/lib/effective-entitlement";
import { CourseOptionSelect } from "@/components/admin/course-option-select";
import { CourseBookingContextIndicator } from "./course-shared-card-indicator";
import { RosterReminders as SharedRosterReminders } from "@/components/admin/roster-reminders";
import { SportsRosterReminders } from "./sports-roster-reminders";
import sportsRoster from "./sports-roster.module.css";
import { SettingsPanelContext } from "@/components/admin/settings-panel-context";
import { useCustomerPanelGuard } from "@/components/admin/use-customer-panel-guard";
import { RetainedNoteEditor } from "@/components/operations/retained-note-editor";
import { CustomerPhoneLink } from "@/components/customer-detail-fields";
import {StudentMakeupStatus} from "./student-makeup-status";
import musicRoster from "./music-roster.module.css";
import { correctMusicRosterAttendance } from "@/server/actions/music-roster-attendance";
import { ModalPanel } from "@/components/admin/modal-panel";
import { CourseCompanionEditor } from "@/components/course-companion-editor";
import { useRetainedState, retainedString, retainedPage } from "@/components/operations/operation-scope";
import { previewCourseEnrollment, enrollCourseSeries } from "@/server/actions/course-roster-enrollment";
import { CustomerLabels } from "@/components/customer-labels";
import { RosterToolbar,rosterRowClassName,rosterStatusButtonClassName } from "@/components/admin/roster-primitives";
import {rosterLessonCost} from "./roster-lesson-cost";
import {RosterPlanSummary} from "./roster-plan-summary";
import {CourseAssignmentPayment} from "@/components/admin/course-assignment-payment";
import {ItemBalanceSummary} from "@/components/admin/item-balance-summary";
import {MusicAssignmentPayment} from "@/components/admin/music-assignment-payment";

import { CollectTrialModal } from "../bookings/collect-trial-modal";
import { type AssignmentSummary } from "@/components/admin/course-assignment-payment";
import { scheduleTeacherMakeup } from "@/server/actions/course";
import { CorrectTrialCollectionModal } from "../bookings/correct-trial-collection-modal";
import {
  createCourseTrial,
  collectCourseTrial,
  voidCourseTrialPayment,
} from "@/server/actions/course-trial";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition, type ComponentProps } from "react";
import { createPortal } from "react-dom";
import type { SaveState } from "@/hooks/use-responsive-action";
import { formatTWDateTime, toLocalDateStr, addTaiwanDuration } from "@/lib/date-utils";
import { COURSE_PAYMENT_LABELS } from "@/lib/course-checkout";

import { useRouter, useSearchParams } from "next/navigation";
import {
  updateCourseRosterBatch,
  loadCourseSessionDetail,
  loadCourseRosterQuick,
  saveCourseRosterNote,
  saveMusicTeacherNoteWithRoster,
  markCourseTeacherAttendance,
  createCourseBooking,
  loadCourseStudentPurchase,
  assignCoursePointCard,
  saveCourseCustomer,
  updateCourseBookingStatus,
  cancelCourseSession,
  previewFutureCourseStop,
  stopFutureCourseLessons,
} from "@/server/actions/course-members";
import type { CourseCardView } from "./member-workspace";
import type { getCourseRoster } from "@/server/queries/course-members";
import { OperationHistoryButton } from "@/components/operation-history-button";
import { joinManagerCourseWaitlist, promoteCourseWaitlistManually } from "@/server/actions/course-waitlist";

const button =
  "min-h-10 rounded-lg border border-earth-200 bg-white px-3 py-1.5 text-sm disabled:opacity-50";
const reminderButton = button.replace("min-h-10", "min-h-11");
const primaryButton =
  "min-h-10 rounded-lg border border-primary-700 bg-primary-700 px-3 py-1.5 text-sm text-white disabled:opacity-50";
const field =
  "min-h-10 w-full rounded-lg border border-earth-200 bg-white px-3 py-1.5 text-base";

type RosterView = "roster" | "member-booking" | "trial-booking";

const postClassBalanceDescription = "本方案扣除本堂全部使用同一卡的預約後餘額，不含其他方案；其他堂預約尚未扣點";

type RosterBooking = NativeRosterBooking;
// Old native cached payloads remain readable. Imported progress never falls back
// to array indexes or inferred placeholders when source fields are missing.
function remainingTermOrdinals(booking: RosterBooking) {
  if (booking.termUnscheduledOrdinals) return booking.termUnscheduledOrdinals;
  if (booking.openingImported) return [];
  return Array.from({length:Math.max(0,booking.termCount-booking.termLessons.length)},(_,index)=>booking.termLessons.length+index+1);
}

function TermPaymentHistory({ booking }: { booking: Awaited<ReturnType<typeof getCourseRoster>>[number] }) {
  if (!booking.termPayment && !booking.nextTerm) return null;
  const payment = (record: NonNullable<typeof booking.termPayment>) =>
    `${record.date ? toLocalDateStr(new Date(record.date)) : "已收款"} · NT$ ${record.amount.toLocaleString()} · ${COURSE_PAYMENT_LABELS[record.method ?? ""] ?? record.method ?? "付款方式未記錄"}`;
  return <div className="space-y-1 border-t border-earth-100 pt-2">
    {booking.termPayment && <p>本期付款：{payment(booking.termPayment)}</p>}
    {booking.nextTerm && <div>
      <p className="font-medium">下期已繳 {booking.nextPaidLessons} 堂 · {payment(booking.nextTerm.payment)}</p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {booking.nextTerm.lessons.length
          ? booking.nextTerm.lessons.map((lesson, index) => <span key={`${lesson.date}-${index}`} className="rounded-md bg-earth-50 px-2 py-1">{index + 1}. {toLocalDateStr(new Date(lesson.date))} {lesson.status}</span>)
          : <span className="text-earth-500">下期尚未排課</span>}
      </div>
    </div>}
  </div>;
}

export function CourseRoster({
  source,storeId,
  sportsNative=false,
  onBusyChange,refreshVersion=0,
  sessionId,
  capacity,
  canEdit:canEditProp,
  canCreate,
  allowTrialActions = true,
  view = "roster",
  onDone,
  onCommitted,
  onSessionCancelled,
  onAttendanceOptimistic,
  onTeacherAttendanceOptimistic,
  onCreateCustomer,
  onMemberBookingReadyChange,
  musicLayout = false,
  classType = null,
  teacherName = "",
  teacherPhone = "",
  roomName = "",
  courseName = "",
  coachId = "",
  roomId = "",
  initialAssignedCoach = "all",
  previewBookings,
  initialSnapshot,
  onSnapshotInvalidated,
  beginTeacherNoteSnapshot,
}: {
  source?:CourseRosterSource;storeId?:string;
  sessionId: string;
  capacity: number;
  canCreate: boolean;
  canEdit: boolean;
  sportsNative?:boolean;
  refreshVersion?:number;
  onBusyChange?:(busy:boolean)=>void;
  allowTrialActions?: boolean;
  view?: RosterView;
  onDone?: () => void;
  onCommitted?: () => void | Promise<boolean | null | void>;
  onSessionCancelled?: () => void;
  onAttendanceOptimistic?: (bookingId: string, status: "ATTENDED" | "NO_SHOW" | "CANCELLED" | "RESERVED" | null, leave?:boolean) => void;
  onTeacherAttendanceOptimistic?: (status: "SCHEDULED" | "LEAVE" | "NO_SHOW" | null) => void;
  onCreateCustomer?: () => void;
  onMemberBookingReadyChange?: (ready: boolean) => void;
  musicLayout?: boolean;
  classType?: string | null;
  teacherName?: string;
  teacherPhone?: string;
  roomName?: string;
  courseName?: string;
  coachId?: string;
  roomId?: string;
  initialAssignedCoach?: string;
  initialSnapshot?:CourseRosterSnapshot;
  onSnapshotInvalidated?:()=>void;
  beginTeacherNoteSnapshot?:(sessionId:string)=>TeacherNoteSnapshotLease|null;
  previewBookings?:readonly {id:string;customerName:string;status:string}[];
}) {
  const initial=initialSnapshot?.sessionId===sessionId?initialSnapshot:source?.snapshot?.sessionId===sessionId?source.snapshot:undefined;
  const seed=initial?.data;
  const seededRead=useRef(initial);
  const personnelText = useCoursePersonnelText();
  const [sourceReadFailed,setSourceReadFailed]=useState(false);
  const canEdit=canEditProp&&!sourceReadFailed;
  const [readStatus,setReadStatus]=useState<{sessionId:string;error:string;retrying:boolean}|null>(null);
  const readFailure=readStatus?.sessionId===sessionId?readStatus:null;
  const retryFullRead=useRef<()=>Promise<unknown>>(()=>Promise.resolve(null));
  const retryLock=useRef<object|null>(null);
  const router = useRouter();
  const sportsDetailReader=usePanelReader("sports-session-detail",readSportsSessionDetail,"",0);
  const musicDetailReader=usePanelReader("music-session-detail",readCourseSessionDetailClient,"",0);
  useEffect(()=>{
    if(!musicLayout)return;
    return()=>{window.dispatchEvent(new Event('music-roster-closed'));};
  },[musicLayout]);
  const purchaseOptionsReader=usePanelReader("course-purchase-options",readCoursePurchaseOptions,"",0);
  const noteEditorTitleId = useId();
  const rosterParams = useSearchParams();
  const [companionEditor, setCompanionEditor] = useState<{bookingId: string; add?: boolean} | null>(null);
  const readVersion = useRef(0);
  const invalidateRosterRead=useCallback(()=>{++readVersion.current;},[]);
  // A new session owns its locks and feedback. Late responses from a closed
  // session cannot unlock or relabel the current roster, even after A → B → A.
  const operationScope = useRef({ sessionId, locked: false, uncertain: false, inFlight: new Set<string>(), sequence: 0 });
  if (operationScope.current.sessionId !== sessionId) {
    operationScope.current = { sessionId, locked: false, uncertain: false, inFlight: new Set<string>(), sequence: 0 };
  }
  const currentSession = useRef(sessionId);
  const cancelledSession = useRef<string | null>(null);
  currentSession.current = sessionId;
  const noteScope = useRef({ sessionId, saveGenerations: new Map<string, number>() });
  if (noteScope.current.sessionId !== sessionId) noteScope.current = { sessionId, saveGenerations: new Map<string, number>() };
  const rosterMounted = useRef(false);
  useEffect(() => { rosterMounted.current = true; return () => { rosterMounted.current = false; }; }, []);
  const [transitionPending, start] = useTransition();
  const [operationFeedback, setOperationFeedback] = useState<{ scope: typeof operationScope.current; rows: Record<string, SaveState> }>({ scope: operationScope.current, rows: {} });
  const rowStates = operationFeedback.scope === operationScope.current ? operationFeedback.rows : {};
  const savingBookingIds = Object.keys(rowStates).filter(id => rowStates[id].phase === "saving");
  const uncertain = operationScope.current.uncertain;
  const [makeupPending,setMakeupPending]=useState(false);
  const pending = transitionPending || uncertain || makeupPending;
  const [studentPanel,setStudentPanel]=useState<{id:string;name:string;phone:string;cardId?:string}|null>(null);
  const [addOnsBusy,setAddOnsBusy]=useState(false);
  const bulkPending = pending || savingBookingIds.length > 0 || addOnsBusy;
  const ownerBusy=view==="roster"?transitionPending||makeupPending||savingBookingIds.length>0||addOnsBusy:bulkPending;
  useEffect(()=>{onBusyChange?.(ownerBusy||!!studentPanel);return()=>onBusyChange?.(false);},[ownerBusy,studentPanel,onBusyChange]);
  const [batchMode, setBatchMode] = useState(false);
  const [paymentMenu, setPaymentMenu] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [batchTarget, setBatchTarget] = useState<
    "ATTENDED" | "NO_SHOW" | "RESERVED"
  >("ATTENDED");
  const [showCancelled, setShowCancelled] = useState(false);
  const [expandedLessonIds, setExpandedLessonIds] = useState<string[]>([]);
  const [openActionMenu, setOpenActionMenu] = useState<{ bookingId?: string; kind?:"status"|"more"; attendance?:boolean; top: number; left: number } | null>(null);
  const [loaded, setLoaded] = useState(!!seed);
  const [sharedCardState, setSharedCardState] = useState<FeaturePresentationState>(seed?.sharedCardState??"ENABLED");
  useEffect(() => {
    if (sharedCardState !== "ENABLED" && companionEditor?.add) setCompanionEditor(null);
  }, [sharedCardState, companionEditor]);
  const [roster, setRoster] = useState<
    NativeRosterBooking[]
  >(()=>seed?.roster??[]);
  const [pendingMakeups, setPendingMakeups] = useState<Array<{id:string;customerId:string | null;cardId:string;date:string}>>(()=>seed?.pendingMakeups??[]);
  const [waitlist, setWaitlist] = useState<Array<{id:string;customerId:string | null;customerName:string;groupKey:string;position:number;createdAt:string}>>(()=>seed?.waitlist??[]);
  const [makeupForBookingId, setMakeupForBookingId] = useState("");
  const [cards, setCards] = useState<CourseCardView[]>(()=>seed?.cards??[]);
  const [learnerCustomers,setLearnerCustomers]=useState<Array<{id:string;name:string;phone:string}>>([]);
  useEffect(()=>setLearnerCustomers([]),[sessionId]);
  const [session, setSession] = useState<{
    enrollmentMode?:string;
    addOns?:CourseAddOnCapabilities|null;
    startsAt: string;
    pointCost: number;
    teacherNote: string;
    teacherAttendance:string;
    teacherAttendanceReason:string;
    teacherMakeupForSessionId:string|null;
    compatibleTemplateIds?: string[]; waitlistStopMinutes:number;
    waitlistEnabled?:boolean;
  } | null>(()=>seed?.session??null);
  const [trial, setTrial] = useState<
    Extract<
      Awaited<ReturnType<typeof loadCourseSessionDetail>>,
      { success: true }
    >["data"]["trial"] | null
  >(()=>seed?.trial??null);
  const [canPurchase, setCanPurchase] = useState(seed?.canPurchase??false);
  const rosterCustomerRevision=JSON.stringify(roster.map(row=>[row.id,row.status,row.cardId,row.cardRemaining]));
  const rosterCustomerReader=useRosterCustomerReader(sessionId,storeId,rosterParams.get("dataScope")==="legacy"?"legacy":undefined,rosterCustomerRevision);
  const customerPlanPreload=useCustomerPlanPreload({native:sportsNative,music:musicLayout,storeId,canReadCards:loaded&&!source&&canPurchase,canReadBookings:loaded&&!source,dataScope:rosterParams.get("dataScope")==="legacy"?"legacy":undefined});
  function prefetchRosterCustomer(customerId:string){if(!source)void courseMemberWorkspaceCode.read().catch(()=>{});customerPlanPreload.prefetch(customerId);if(!source)rosterCustomerReader.prefetch(JSON.stringify([customerId]));}
  useIdleReadPreload({enabled:loaded&&!source,blocked:bulkPending||!!companionEditor||!!studentPanel,keys:["member-workspace"],reader:courseMemberWorkspaceCode,startDelayMs:250,gapMs:0});
  // Prepare the music overview before its workspace, including learners who
  // already hold a card. Both schedulers retain the shared background limit.
  useIdleReadPreload({enabled:loaded&&!source,blocked:bulkPending||!!companionEditor||!!studentPanel,keys:[...new Set(roster.flatMap(row=>row.customerId&&(musicLayout||!row.cardId)?[row.customerId]:[]))].slice(0,20),reader:customerPlanPreload.backgroundReader,startDelayMs:musicLayout?250:1500,gapMs:musicLayout?0:500});
  useIdleReadPreload({enabled:loaded&&!source,blocked:bulkPending||!!companionEditor||!!studentPanel,keys:roster.filter(row=>row.customerId).slice(0,20).map(row=>JSON.stringify([row.customerId,musicLayout?undefined:row.cardId])),reader:rosterCustomerReader.background,startDelayMs:250,gapMs:0,concurrency:musicLayout?1:2});
  const [purchaseFor, setPurchaseFor] = useState<string | null>(null);
  const [purchaseOptions, setPurchaseOptions] = useState<Extract<Awaited<ReturnType<typeof loadCourseStudentPurchase>>, {success:true}>["data"] | null>(null);
  const [purchasePlanId, setPurchasePlanId] = useState("");
  const [purchaseRevenueStaffId,setPurchaseRevenueStaffId]=useState("");
  const [purchaseKey, setPurchaseKey] = useState("");
  const [purchaseError, setPurchaseError] = useState("");
  const [purchasePending, setPurchasePending] = useState(false);
  const [purchaseSummary, setPurchaseSummary] = useState<AssignmentSummary>({paid:null,valid:false});
  const purchaseRecovery = useCoursePurchaseRecovery(purchaseOptions?.customerId ?? undefined, !!purchaseFor && !source);
  const [paymentBooking, setPaymentBooking] = useState<string | null>(null);
  const [correctPayment, setCorrectPayment] = useState(false);
  const [noShowBooking, setNoShowBooking] = useState<{
    id: string;
    name: string;
    trial: boolean;
    term: boolean;
    fixed?:boolean;
  } | null>(null);
  const [cancelBooking, setCancelBooking] = useState<{
    id: string;
    name: string;
    status: "RESERVED" | "ATTENDED" | "NO_SHOW" | "CANCELLED";
    refund: number;
    unit: string;
  } | null>(null);
  const [enrollmentScope,setEnrollmentScope]=useState("SINGLE");
  const [enrollmentSessions,setEnrollmentSessions]=useState<Array<{id:string;startsAt:string;pointCost:number;full:boolean}>>([]);
  const [enrollmentLoading,setEnrollmentLoading]=useState(false);
  const [cardId, setCardId] = useState("");
  const [customerId, setCustomerId] = useState("");
  const [memberQuery, setMemberQuery] = useRetainedState(`course-roster:${sessionId}:${view}:query`,"",retainedString);
  const [statusFilter, setStatusFilter] = useRetainedState(`course-roster:${sessionId}:statusFilter`,"all",retainedString);
  const [paymentFilter, setPaymentFilter] = useRetainedState(`course-roster:${sessionId}:paymentFilter`,"all",retainedString);
  const [kindFilter, setKindFilter] = useRetainedState(`course-roster:${sessionId}:kindFilter`,"all",retainedString);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [assignedFilter, setAssignedFilter] = useRetainedState(`course-roster:${sessionId}:${initialAssignedCoach}:assigned`,initialAssignedCoach,retainedString);
  const [rosterScroll,setRosterScroll]=useRetainedState(`course-roster:${sessionId}:scroll`,0,retainedPage);
  const [retainedRows, setRetainedRows] = useState<string[]>([]);
  function resetFilterSelection() { setSelected([]); setRetainedRows([]); }

  const [trialQuery, setTrialQuery] = useState("");
  const [trialMode, setTrialMode] = useState<"existing" | "new">("new");
  const [message, setMessage] = useState("");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [futureStopTarget, setFutureStopTarget] = useState<{ bookingId?: string; name: string } | null>(null);
  const [futureStopPreview, setFutureStopPreview] = useState<{ sessionIds: string[]; bookingIds: string[]; customerName?: string } | null>(null);
  const [futureEffectiveDate, setFutureEffectiveDate] = useState("");
  const futurePreviewVersion = useRef(0);
  const [futureStopError, setFutureStopError] = useState("");
  const [futureStopPending, setFutureStopPending] = useState(false);
  const [requestKey, setRequestKey] = useState("");
  const [noteError,setNoteError]=useState("");
  const [editingNote, setEditingNote] = useState<{bookingId?:string;name:string;value:string}|null>(null);
  const noteWritePending = useRef(false);
  const activeNoteEditor = useRef(editingNote);
  activeNoteEditor.current = editingNote;
  const [noteDraft,setNoteDraft]=useState("");
  // An uncertain teacher write still blocks resubmission, but the user must
  // be able to leave the editor and reopen the roster to check the outcome.
  const noteCloseBlocked=pending&&!(uncertain&&!transitionPending&&!makeupPending&&musicLayout&&!source&&view==="roster"&&editingNote&&!editingNote.bookingId);
  const infoGuard = useCustomerPanelGuard(source?.confirmDiscard!==false);
  const allowInfoLeave=infoGuard.allowLeave;
  const [infoBooking,setInfoBooking]=useState<{id:string;sessionId:string}|null>(null);
  const [infoView, setInfoView] = useState<"notes" | "history">("notes");
  const infoBookingId=infoBooking?.sessionId===sessionId?infoBooking.id:null;
  const setInfoBookingId=useCallback((id:string|null)=>{setInfoView("notes");setInfoBooking(id?{id,sessionId}:null);},[sessionId]);
  useEffect(()=>{
    if(!infoBookingId || !musicLayout)return;
    const escape=(event:KeyboardEvent)=>{if(event.key!=="Escape" || document.querySelector('[role="dialog"][aria-label="顧客標籤"]'))return;event.preventDefault();event.stopImmediatePropagation();if(allowInfoLeave())setInfoBookingId(null);};
    document.addEventListener("keydown",escape,true);
    return ()=>document.removeEventListener("keydown",escape,true);
  },[infoBookingId,musicLayout,setInfoBookingId,allowInfoLeave]);
  const [studentLeave, setStudentLeave]=useState<{id:string;name:string;deductSeparate?:boolean}|null>(null);
  const [teacherDialog,setTeacherDialog]=useState<"NO_SHOW"|"LEAVE"|"SCHEDULED"|null>(null);
  const [teacherReason,setTeacherReason]=useState("");
  const [makeupDialog,setMakeupDialog]=useState(false);
  const [makeupDate,setMakeupDate]=useState("");
  const [makeupTime,setMakeupTime]=useState("09:00");

  function inlineBookingNote(bookingId: string): NonNullable<ComponentProps<typeof SharedRosterReminders>["inlineNote"]> {
    const scope = noteScope.current;
    let savedGeneration: number | undefined;
    const applySavedNote = (notes: string | null, generation: number) => {
      if (!rosterMounted.current || noteScope.current !== scope || scope.saveGenerations.get(bookingId) !== generation) return;
      // Also invalidate any refresh that started while the write was pending.
      ++readVersion.current;
      setRoster(rows => rows.map(row => row.id === bookingId ? {...row, notes: notes ?? ""} : row));
      onCommitted?.();
    };
    return {
      // OperationScope already isolates this retained editor by account/store.
      confirmDiscard:source?.confirmDiscard,
      scopeKey: `course-roster:${sessionId}:booking:${bookingId}`,
      maxLength: 1000,
      save: async (notes, expected) => {
        // The editor may remount after filtering while an older response is
        // delayed. Keep save ordering in the roster owner, not the row editor.
        const generation = (scope.saveGenerations.get(bookingId) ?? 0) + 1;
        scope.saveGenerations.set(bookingId, generation);
        savedGeneration = generation;
        // Reads already in flight must not restore a pre-save note afterward.
        ++readVersion.current;
        onSnapshotInvalidated?.();
        const result = await (source?.note??saveCourseRosterNote)({sessionId, bookingId, note: notes ?? "", expectedNote: expected ?? ""});
        // A filter can unmount the row while the same roster remains open.
        // Record the committed note even if its editor is no longer mounted.
        if (result.success) {
          applySavedNote(notes, generation);
          if(source&&"revision" in result&&typeof result.revision==='number'){
            const revision=result.revision;
            if(scope===noteScope.current)setRoster(rows=>rows.map(row=>row.id===bookingId&&row.service?{...row,service:{...row.service,revision}}:row));
          }
        }
        return result;
      },
      onSaved: (notes) => {
        if (savedGeneration !== undefined) applySavedNote(notes, savedGeneration);
      },
    };
  }

  function saveMusicTeacherNote(value:string,expected:string,lease:TeacherNoteSnapshotLease){
    const scope=operationScope.current;
    if(scope.locked||scope.uncertain||scope.inFlight.size){lease.dispose();return;}
    scope.locked=true;const version=++readVersion.current;
    const current=()=>rosterMounted.current&&operationScope.current===scope&&readVersion.current===version;
    setNoteError("");setMessage("儲存中…");
    start(async()=>{
      let saved=false;
      const recover=()=>{
        if(lease.invalidate()){
          publishMusicFinanceChange("general",undefined,onCommitted?{calendarRefreshOwned:true}:undefined);
          void Promise.resolve(onCommitted?.()).catch(()=>{});
        }
        if(current()){
          setMessage("備註已儲存，名單同步未完成，請重新讀取");
          setReadStatus({sessionId,error:"備註已儲存，名單同步未完成，請重新讀取",retrying:false});
        }
      };
      try{
        let result;
        try{result=await saveMusicTeacherNoteWithRoster({sessionId,note:value,expectedNote:expected});if(typeof result?.success!=="boolean")throw Error('Unconfirmed write');}
        catch{lease.invalidate();if(current()){scope.uncertain=true;setNoteError("結果待確認，輸入已保留，請重新開啟名單核對後再操作");setMessage("結果待確認，請重新開啟名單核對後再操作");}return;}
        if(!current()){if(result.success)recover();return;}
        if(!result.success){lease.invalidate();if("uncertain" in result&&result.uncertain)scope.uncertain=true;setNoteError(result.error??"備註尚未儲存");setMessage(result.error??"備註尚未儲存");return;}
        saved=true;setEditingNote(null);setMessage("備註已儲存，正在更新名單");
        if(result.sync?.state!=="ready"||result.sync.snapshot.sessionId!==sessionId||!lease.accept(result.sync.snapshot)){recover();return;}
        const data=result.sync.snapshot.data;
        // The old seed remains consumed until the parent delivers its new snapshot.
        setRoster(data.roster);setSession(data.session);setCards(data.cards);setTrial(data.trial);setWaitlist(data.waitlist??[]);setCanPurchase(data.canPurchase);setSharedCardState(data.sharedCardState??"ENABLED");setLoaded(true);setReadStatus(null);
        publishMusicFinanceChange("general",undefined,{calendarRefreshOwned:true});setMessage("備註已儲存");
      }catch{if(saved)recover();}
      finally{scope.locked=false;lease.dispose();}
    });
  }

  function notifyRosterChanged(){onSnapshotInvalidated?.();publishMusicFinanceChange("general",undefined,onCommitted?{calendarRefreshOwned:true}:undefined);onCommitted?.();}

  async function load(reportError = true): Promise<"loaded" | "failed" | "stale"> {
    if(sportsNative)sportsDetailReader.clear();
    const scope = operationScope.current;
    const version = ++readVersion.current;
    const isCurrent = () => rosterMounted.current && scope === operationScope.current && version === readVersion.current;
    try {
      const result = source?await source.read(sessionId):await (musicLayout?musicPanelRead("roster-quick",[sessionId],()=>loadCourseRosterQuick(sessionId)):loadCourseRosterQuick(sessionId));
      if (!isCurrent()) return "stale";
      if (!result.success) {
        if (reportError)setReadStatus({sessionId,error:result.error,retrying:false});
        return "failed";
      }
      setReadStatus(null);
      setRoster(result.data.roster);
      setSharedCardState(result.data.sharedCardState ?? "ENABLED");
      setWaitlist(result.data.waitlist ?? []);
      const current=result.data;if("session" in current)setSession(current.session);else setSession(old=>old ? {...old,teacherNote:current.teacherNote,teacherAttendance:current.teacherAttendance,teacherAttendanceReason:current.teacherAttendanceReason,waitlistStopMinutes:current.waitlistStopMinutes}:old);
      setLoaded(true);
      return "loaded";
    } catch {
      if (!isCurrent()) return "stale";
      if (reportError)setReadStatus({sessionId,error:"讀取失敗，現有名單已保留，請重試",retrying:false});
      return "failed";
    }
  }

  const quickLoad=useRef(load);quickLoad.current=load;
  const sourceVersion=useRef<string|undefined>(undefined);
  const sourceSync=source?.sync;
  const sourceReadBlocked=useRef(false);sourceReadBlocked.current=!!source?.readBlocked||!!studentPanel;
  const sourceRead=source?.read;
  const sourceSnapshot=source?.snapshot??initialSnapshot;
  const appliedSnapshot=useRef(seed);
  useEffect(()=>{
    if(!sourceSnapshot||sourceSnapshot.sessionId!==sessionId||sourceSnapshot.data===appliedSnapshot.current)return;
    const scope=operationScope.current;
    if(scope.locked||scope.inFlight.size||scope.uncertain||editingNote)return;
    ++readVersion.current;
    const current=sourceSnapshot.data;
    appliedSnapshot.current=current;
    setReadStatus(null);setSourceReadFailed(false);
    sourceVersion.current="readVersion" in current?current.readVersion:undefined;
    setRoster(current.roster);setSession(current.session);setCards(current.cards);
    setWaitlist(current.waitlist??[]);setTrial(current.trial);setCanPurchase(current.canPurchase);
    setSharedCardState(current.sharedCardState??"ENABLED");setLoaded(true);
  },[sourceSnapshot,sessionId,operationFeedback,editingNote]);
  useEffect(() => {
    let active = true;
    let readInFlight = false;
    const preloaded=seededRead.current?.sessionId===sessionId?seededRead.current.data:undefined;
    seededRead.current=undefined;
    let initialDetailLoaded = !!preloaded;

    sourceVersion.current=preloaded&&"readVersion" in preloaded?preloaded.readVersion:undefined;
    const refresh = (checkVersion=false) => {
      if(cancelledSession.current === sessionId)return Promise.resolve(null);
      if (sourceReadBlocked.current || (sportsNative && (readInFlight || operationScope.current.uncertain)) || operationScope.current.locked || operationScope.current.inFlight.size > 0) return Promise.resolve(null);
      if(checkVersion && !sourceRead && musicLayout && isMusicPreviewPage() && view === "roster" && initialDetailLoaded)return quickLoad.current().then(()=>null).catch(()=>null);
      readInFlight = true;
      const version = ++readVersion.current;
      return (sourceSync&&checkVersion?sourceSync(sessionId,sourceVersion.current):sourceRead?sourceRead(sessionId):sportsNative?sportsDetailReader.read(sessionId,view === "roster",view === "trial-booking"):musicLayout?musicDetailReader.read(sessionId,view === "roster",view === "trial-booking"):loadCourseSessionDetail(sessionId, view === "roster", view === "trial-booking"))

        .then((result) => {
          if (sourceReadBlocked.current || !active || version !== readVersion.current || currentSession.current !== sessionId) return null;
          if(result.success&&"unchanged" in result&&result.unchanged){setSourceReadFailed(false);setReadStatus(null);return true;}
          if (result.success&&result.data) {
            initialDetailLoaded = true;
            setReadStatus(null);
            setSourceReadFailed(false);sourceVersion.current="readVersion" in result.data?result.data.readVersion as string|undefined:undefined;
            setSession(result.data.session);
            setTrial(result.data.trial);
            setRoster(result.data.roster);
            setSharedCardState(result.data.sharedCardState ?? "ENABLED");
            setCards(result.data.cards);
            setLearnerCustomers("customers" in result.data&&Array.isArray(result.data.customers)?result.data.customers:[]);
            setPendingMakeups(result.data.pendingMakeups ?? []);
            setWaitlist(result.data.waitlist ?? []);
            setCanPurchase(result.data.canPurchase);
            setLoaded(true);
            setRequestKey((current) => current || crypto.randomUUID());
            return true;
          } else {
            if(sourceRead)setSourceReadFailed(true);
            setReadStatus({sessionId,error:"error" in result?result.error:"名單回應不完整",retrying:false});
            return false;
          }
        })
        .catch(() => {
          if (active && version === readVersion.current){if(sourceRead)setSourceReadFailed(true);setReadStatus({sessionId,error:"讀取失敗，現有名單已保留，請重試",retrying:false});}
          return false;
        }).finally(() => { readInFlight = false; });
    };
    retryFullRead.current=()=>{
      if(sportsNative)sportsDetailReader.clear();else if(musicLayout)musicDetailReader.clear();
      return refresh();
    };
    const unsubscribe = isMusicPreviewPage() ? subscribeMusicFinanceChange(() => { void refresh(true); }) : () => {};
    if(preloaded)setRequestKey(current=>current||crypto.randomUUID());
    else void refresh();
    const refreshVisibleRoster = () => {
      if (view === "roster" && document.visibilityState === "visible") {
        void refresh();
      }
    };
    if (sportsNative && view === "roster") {
      const stop = startSportsBackgroundSync(()=>refresh(true), () => operationScope.current.locked || operationScope.current.uncertain || operationScope.current.inFlight.size > 0);
      return () => { active = false; unsubscribe(); stop(); };
    }
    const timer =
      view === "roster"
        ? window.setInterval(refreshVisibleRoster, 60_000)
        : undefined;
    window.addEventListener("focus", refreshVisibleRoster);
    document.addEventListener("visibilitychange", refreshVisibleRoster);
    return () => {
      active = false;
      invalidateRosterRead();
      unsubscribe();
      if (timer) window.clearInterval(timer);
      window.removeEventListener("focus", refreshVisibleRoster);
      document.removeEventListener("visibilitychange", refreshVisibleRoster);
    };
  }, [sessionId, view, sportsNative,musicLayout,sportsDetailReader,musicDetailReader,refreshVersion,sourceRead,sourceSync,invalidateRosterRead]);

  function run(
    action: () => Promise<{ success: boolean; error?: string;rosterSnapshot?:import('@/lib/course-purchase-roster').CoursePurchaseRosterSnapshot }>,
    successMessage = "已完成",
    confirmedUpdates?: {bookingId:string;status:"ATTENDED"|"NO_SHOW"|"CANCELLED"|"RESERVED";absenceKind?:string|null} | {bookingId:string;status:"ATTENDED"|"NO_SHOW"|"CANCELLED"|"RESERVED";absenceKind?:string|null}[],
    teacherStatus?:"SCHEDULED"|"LEAVE"|"NO_SHOW",
    sessionCancelled = false,
  ) {
    const scope = operationScope.current;
    const updates = confirmedUpdates ? Array.isArray(confirmedUpdates) ? confirmedUpdates : [confirmedUpdates] : [];
    const quickAttendance = view === "roster" && updates.length === 1 && !teacherStatus;
    const bookingId = quickAttendance ? updates[0].bookingId : null;
    if (scope.locked || scope.uncertain ||
        (bookingId ? scope.inFlight.has(bookingId) || !musicLayout && scope.inFlight.size > 0 : scope.inFlight.size > 0)) return;
    rosterCustomerReader.clear();
    onSnapshotInvalidated?.();
    if (bookingId) scope.inFlight.add(bookingId);
    else scope.locked = true;
    const sequence = ++scope.sequence;
    const isCurrent = () => rosterMounted.current && scope === operationScope.current;
    const affectedIds = teacherStatus ? roster.map(row => row.id) : updates.map(row => row.bookingId);
    const feedback = (state: SaveState) => {
      if (!isCurrent()) return;
      setOperationFeedback(previous => {
        const rows = { ...(previous.scope === scope ? previous.rows : {}) };
        for (const id of affectedIds) rows[id] = state;
        return { scope, rows };
      });
    };
    feedback({ phase: "saving", message: "儲存中…" });
    ++readVersion.current;
    setMessage("處理中…");
    if (teacherStatus) { setStatusFilter("all"); setRetainedRows([]); setSelected([]); }
    if (statusFilter === "pending") setRetainedRows(ids => [...new Set([...ids, ...affectedIds])]);

    const applyConfirmed = () => {
      // Attendance and point balances only change after the server confirms.
      // Patch the current rows so an independent note save is never reverted.
      if (updates.length && !source) {
        const changes = new Map(updates.map(item => [item.bookingId, item]));
        setRoster(rows => {
          const deltas = new Map<string, number>();
          for (const update of updates) {
            const old = rows.find(row => row.id === update.bookingId);
            if (musicLayout || !old?.cardId) continue;
            const wasDebited = old.status === "ATTENDED" || old.status === "NO_SHOW" || old.absenceKind === "GROUP_LEAVE_FORFEITED";
            const willDebit = update.status === "ATTENDED" || update.status === "NO_SHOW" || update.absenceKind === "GROUP_LEAVE_FORFEITED";
            deltas.set(old.cardId, (deltas.get(old.cardId) ?? 0) + (Number(wasDebited) - Number(willDebit)) * old.pointCost);
          }
          return rows.map(row => {
            const change = changes.get(row.id);
            const balanced = row.cardRemaining != null && row.cardId ? {...row, cardRemaining: row.cardRemaining + (deltas.get(row.cardId) ?? 0)} : row;
            return change ? {
              ...balanced,
              status: change.status,
              ...(change.status === "RESERVED"
                ? { absenceKind: null, checkedInAt: null }
                : change.absenceKind !== undefined ? { absenceKind: change.absenceKind } : {}),
            } : balanced;
          });
        });
        updates.forEach(item => onAttendanceOptimistic?.(item.bookingId, item.status, Boolean(item.absenceKind)));
      }
      if (teacherStatus) {
        setSession(old => old ? { ...old, teacherAttendance: teacherStatus } : old);
        onTeacherAttendanceOptimistic?.(teacherStatus);
      }
    };

    const perform = async () => {
      let outcome: "saved" | "error" | "unknown" = "unknown";
      let teacherReconciled = false;
      let projectionApplied = false;
      try {
        let result: { success: boolean; error?: string;rosterSnapshot?:import('@/lib/course-purchase-roster').CoursePurchaseRosterSnapshot };
        try {
          result = await action();
          if (typeof result?.success !== "boolean") throw new Error("Unconfirmed result");
        } catch {
          if (isCurrent()) {
            scope.uncertain = true;
            const message = "結果待確認，請重新開啟名單核對後再操作。";
            feedback({ phase: "unknown", message });
            setMessage(message);
          }
          return;
        }
        if (!isCurrent()) return;
        if (!result.success) {
          outcome = "error";
          const message = result.error ?? "操作失敗";
          feedback({ phase: "error", message });
          if (sequence === scope.sequence && !scope.uncertain) setMessage(message);
          return;
        }
        outcome = "saved";
        if(sessionCancelled){cancelledSession.current=sessionId;setRoster([]);setMessage(successMessage);feedback({phase:"saved",message:successMessage});notifyRosterChanged();onSessionCancelled?.();return;}
        notifyRosterChanged();
        if (teacherStatus) {
          // A teacher change also refunds/restores every booking. Read those
          // committed rows before publishing the new class state or success.
          const refreshed = await load(false);
          if (!isCurrent()) return;
          teacherReconciled = true;
          if (refreshed !== "loaded") {
            scope.uncertain = true;
            const message = "出勤已儲存，名單尚未核對完成，請重新開啟核對。";
            feedback({ phase: "saved", message });
            setMessage(message);
            return;
          }
        }
        applyConfirmed();
        if(!source&&!teacherStatus&&sequence===scope.sequence&&(bookingId?scope.inFlight.size===1:scope.locked)&&result.rosterSnapshot?.sessionId===sessionId){
          ++readVersion.current;
          const current=result.rosterSnapshot.data;
          setRoster(current.roster);setWaitlist(current.waitlist??[]);setSharedCardState(current.sharedCardState??'ENABLED');
          setSession(old=>old?{...old,teacherNote:current.teacherNote,teacherAttendance:current.teacherAttendance,teacherAttendanceReason:current.teacherAttendanceReason,waitlistStopMinutes:current.waitlistStopMinutes}:old);
          setLoaded(true);projectionApplied=true;
        }
        feedback({ phase: "saved", message: "" });
        if (sequence === scope.sequence && !scope.uncertain) setMessage(successMessage);
        if (!bookingId) {
          setSelected([]);
          setRequestKey(crypto.randomUUID());
        }
      } finally {
        if (bookingId) scope.inFlight.delete(bookingId);
        if (isCurrent()) {
          // Reconcile once the last individual write finishes. Read failures
          // must never turn a rejected or unknown write into a success message.
          if (cancelledSession.current !== sessionId && !teacherReconciled && !projectionApplied && (!bookingId || scope.inFlight.size === 0)) {
            const refreshed = await load(false);
            if (isCurrent() && refreshed === "failed" && outcome === "saved") {
              const message = "已儲存，名單更新失敗，請重新開啟核對";
              feedback({ phase: "saved", message });
              if (sequence === scope.sequence && !scope.uncertain) setMessage(message);
            }
          }
          if (!bookingId && isCurrent()) {
            if(!sportsNative&&!projectionApplied&&!onCommitted)router.refresh();
            if (outcome === "saved" && !scope.uncertain && view !== "roster") onDone?.();
          }
        }
        if (!bookingId) scope.locked = false;
      }
    };
    if (bookingId) void perform();
    else start(perform);
  }

  function rowPending(bookingId: string) {
    return pending || savingBookingIds.includes(bookingId) || (!musicLayout && savingBookingIds.length > 0);
  }

  function rowFeedback(bookingId: string) {
    const state = rowStates[bookingId];
    if (!state?.message) return null;
    const error = state.phase === "error" || state.phase === "unknown";
    const booking=roster.find(row=>row.id===bookingId);
    return <div className="min-w-0 space-y-1"><p data-roster-action-feedback role={error ? "alert" : "status"} className={`min-w-0 break-words text-sm ${error ? "text-red-700" : state.phase === "saved" ? "text-amber-800" : "text-primary-700"}`}>{state.message}</p>{!source&&state.phase==='error'&&canPurchase&&booking?.customerId&&booking.bookingKind==='UNPAID'&&<button type="button" className={reminderButton} disabled={purchasePending} onClick={()=>void openStudentPurchase(bookingId)}>繳費／購買方案</button>}</div>;
  }

  async function openFutureStop(bookingId?: string, name = "整班", effectiveDate = "") {
    const version = ++futurePreviewVersion.current;
    setFutureEffectiveDate(effectiveDate);
    setFutureStopTarget({ bookingId, name });
    setFutureStopPreview(null);
    setFutureStopError("");
    setFutureStopPending(true);
    const result = await previewFutureCourseStop({ sessionId, bookingId, effectiveDate: effectiveDate || undefined });
    if (currentSession.current !== sessionId || version !== futurePreviewVersion.current) return;
    if (result.success) setFutureStopPreview(result.data);
    else setFutureStopError(result.error);
    setFutureStopPending(false);
  }

  function toggleRosterMenu(target: HTMLElement, bookingId?: string, mode:"status"|"more"|boolean="more") {
    const kind=typeof mode==="string"?mode:"more", attendance=typeof mode==="boolean"?mode:false;
    const key = bookingId ?? "course";
    if ((openActionMenu?.bookingId ?? "course") === key && openActionMenu && openActionMenu.kind===kind && !!openActionMenu.attendance===attendance) {
      setOpenActionMenu(null);
      return;
    }
    setExpandedLessonIds([]);
    requestAnimationFrame(() => {
      if (!target.isConnected) return;
      const rect = target.getBoundingClientRect();
      const sourceRow=bookingId?roster.find(row=>row.id===bookingId):undefined;
      const menuHeight = bookingId ? source&&sourceRow?Math.min(window.innerHeight-16,16+((kind==="status"&&source.statusActions?source.statusActions(sourceRow):source.actions(sourceRow)).length+(source.hideDetailAction?0:1))*48):musicLayout?(attendance?164:208):280 : 112;
      setOpenActionMenu({
        bookingId,kind,attendance,
        top: rect.bottom + menuHeight + 8 <= window.innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - menuHeight - 4),
        left: Math.max(8, Math.min(rect.right - 192, window.innerWidth - 200)),
      });
    });
  }

  useEffect(() => {
    if (!openActionMenu) return;
    const close = () => setOpenActionMenu(null);
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); event.stopImmediatePropagation(); close(); } };
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && (target.closest("[data-roster-action-menu]") || target.closest("[data-roster-action-trigger]"))) return;
      close();
    };
    document.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("keydown", escape, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [openActionMenu]);

  const purchaseRead=useRef(0),purchaseLock=useRef(false);
  async function openStudentPurchase(bookingId: string) {
    if (purchasePending) return;
    const generation=++purchaseRead.current;
    const purchaseScope=operationScope.current;
    setPurchaseFor(bookingId);
    setPurchaseOptions(null);
    setPurchaseError("");
    setPurchaseRevenueStaffId("");
    let result:Awaited<ReturnType<typeof loadCourseStudentPurchase>>;
    try{result=await (sportsNative||musicLayout?purchaseOptionsReader.read(bookingId):loadCourseStudentPurchase(bookingId));}catch{if(generation===purchaseRead.current&&purchaseScope===operationScope.current&&rosterMounted.current)setPurchaseError("方案讀取失敗，請關閉後重試");return;}
    if(generation!==purchaseRead.current||purchaseScope!==operationScope.current||!rosterMounted.current)return;
    if (result.success) {
      setPurchaseOptions(result.data);
      setPurchaseRevenueStaffId(result.data.defaultRevenueStaffId??"");
      setPurchasePlanId(result.data.plans[0]?.id ?? "");
      setPurchaseKey(crypto.randomUUID());
      setPurchaseSummary({paid:null,valid:false});
    } else setPurchaseError(result.error??"購課未完成");
  }

  const actionBooking = roster.find((booking) => booking.id === openActionMenu?.bookingId);
  const payBooking = roster.find((booking) => booking.id === paymentBooking);
  const receipt = payBooking?.trialPayments.find(
    (payment) => payment.status === "SUCCESS",
  );
  const paymentSettings = trial
    ? {
        allowEdit: trial.settings.trialAllowPriceEdit,
        defaultPrice: trial.settings.trialDefaultPrice,
        minPrice: trial.settings.trialMinPrice,
        maxPrice: trial.settings.trialMaxPrice,
      }
    : null;
  const compactSingle=!!source?.compactSingle&&roster.length===1;
  const activeRows = roster.filter((booking) => booking.status !== "CANCELLED" || (["STUDENT_LEAVE","GROUP_LEAVE_FORFEITED","TEACHER_ABSENT"].includes(booking.absenceKind ?? "")));
  const cancelledRows = roster.filter(
    (booking) => booking.status === "CANCELLED" && (!["STUDENT_LEAVE","GROUP_LEAVE_FORFEITED","TEACHER_ABSENT"].includes(booking.absenceKind ?? "")),
  );
  const rows = showCancelled ? cancelledRows : activeRows;
  const normalizedRosterQuery = memberQuery.trim().toLocaleLowerCase();
  const coachOptions = [...new Map(activeRows.filter(row => row.assignedCoachId).map(row => [row.assignedCoachId!, row.assignedCoachName])).entries()];
  const matchesStatus = (booking: typeof roster[number], value: string) => value === "all" ||
    value === "pending" && booking.status === "RESERVED" || value === "attended" && booking.status === "ATTENDED" ||
    value === "deducted" && (booking.status === "NO_SHOW" || booking.absenceKind === "GROUP_LEAVE_FORFEITED" || (booking.absenceKind === "STUDENT_LEAVE" && booking.leaveDeductsWithMakeup)) ||
    value === "leave" && booking.absenceKind === "STUDENT_LEAVE" && !booking.leaveDeductsWithMakeup;
  const matchesPayment = (booking: typeof roster[number]) => paymentFilter === "all" || booking.bookingKind === "TRIAL" && (paymentFilter === "paid" ? booking.trialPayments.some(payment => payment.status === "SUCCESS") : !booking.trialPayments.some(payment => payment.status === "SUCCESS"));
  const scopedRows = rows.filter(booking =>
    (!normalizedRosterQuery || booking.customerName.toLocaleLowerCase().includes(normalizedRosterQuery) || booking.customerPhone.includes(normalizedRosterQuery)||!!booking.service&&[booking.service.serviceName,booking.service.technicianName,booking.service.locationName].some(v=>v.toLocaleLowerCase().includes(normalizedRosterQuery))) &&
    (kindFilter === "all" || booking.bookingKind === kindFilter) && matchesPayment(booking) &&
    (musicLayout || assignedFilter === "all" || (assignedFilter === "none" ? !booking.assignedCoachId : booking.assignedCoachId === assignedFilter)));
  const searchedRows = compactSingle?roster:scopedRows.filter(booking => matchesStatus(booking, statusFilter) || retainedRows.includes(booking.id));
  const rosterFiltered = !compactSingle&&(!!normalizedRosterQuery || statusFilter !== "all" || paymentFilter !== "all" || kindFilter !== "all" || !musicLayout && assignedFilter !== "all");
  const clearRosterFilters = () => {setMemberQuery("");setStatusFilter("all");setPaymentFilter("all");setKindFilter("all");setAssignedFilter("all");resetFilterSelection();};
  const rosterFilterClass = (value: string) => `${button} mt-1 block min-h-11 bg-white ${value !== "all" ? "border-primary-500 bg-primary-50 font-semibold text-primary-800" : ""}`;
  const activeFilterLabels = [normalizedRosterQuery && `搜尋：${memberQuery.trim()}`, statusFilter !== "all" && `點名：${({pending:"待點名",attended:"已出席",deducted:"缺席・扣堂",leave:"缺席・不扣堂"} as Record<string,string>)[statusFilter]}`, paymentFilter !== "all" && `收款：${paymentFilter === "unpaid" ? "體驗未收款" : "體驗已收款"}`, kindFilter !== "all" && `類型：${({CARD:"一般",TRIAL:"體驗",TEACHER_MAKEUP:"免費券"} as Record<string,string>)[kindFilter]}`, !musicLayout && assignedFilter !== "all" && `所屬店長：${assignedFilter === "none" ? "未指定" : coachOptions.find(([id]) => id === assignedFilter)?.[1] ?? "所選店長"}`].filter((label): label is string => Boolean(label));
  const trialBadge = (booking: typeof roster[number]) => {
    if (booking.bookingKind !== "TRIAL") return null;
    if (booking.trialPrice === 0 && !booking.trialPayments.some(payment=>payment.status==="SUCCESS")) return <span data-course-trial-badge className="whitespace-nowrap text-sm text-earth-600">免費體驗</span>;
    const paid = booking.trialPayments.find(payment => payment.status === "SUCCESS");
    return <span data-course-trial-badge className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-normal"><span className="text-amber-700">體驗 ·</span>{paid ? <><span>已收 ${paid.amount}</span>{allowTrialActions && trial?.canCorrect && <button type="button" className="min-h-11 min-w-11 rounded text-earth-600" aria-label={`更正 ${booking.customerName} 收款`} onClick={() => setPaymentMenu(booking.id)}>✎</button>}</> : allowTrialActions && trial?.canCollect && booking.status !== "CANCELLED" ? <button type="button" className="min-h-11 rounded px-1 font-medium text-amber-800" disabled={pending} onClick={() => {setRequestKey(crypto.randomUUID());setCorrectPayment(false);setPaymentBooking(booking.id);}}>待收 ${booking.trialPrice}</button> : <span className="text-amber-800">待收 ${booking.trialPrice}</span>}</span>;
  };
  const selectableRows = searchedRows.filter((booking) => {
    if(source)return source.batchAction?.selectable(booking)??false;
    if (booking.status === "CANCELLED") return false;
    if (batchTarget === "ATTENDED") return booking.status === "RESERVED";
    if (batchTarget === "RESERVED") return booking.status === "ATTENDED" || booking.status === "NO_SHOW";
    if (batchTarget === "NO_SHOW") return booking.status === "RESERVED" || booking.status === "ATTENDED";
    return booking.status === "RESERVED";
  });
  const chosen = selectableRows.filter((booking) =>
    selected.includes(booking.id),
  );
  useEffect(()=>{
    if(view!=="member-booking" || !customerId)return;
    let current=true;
    setEnrollmentLoading(true);setEnrollmentSessions([]);setEnrollmentScope("SINGLE");
    previewCourseEnrollment({sessionId,customerId}).then(result=>{
      if(!current)return;
      if(result.success && "sessions" in result)setEnrollmentSessions(result.sessions);else if(!result.success)setMessage(result.error ?? "後續課程讀取失敗");
    }).catch(()=>{if(current)setMessage("後續課程讀取失敗，仍可加入本堂");}).finally(()=>{if(current)setEnrollmentLoading(false);});
    return()=>{current=false;};
  },[view,sessionId,customerId]);
  const count = activeRows.length;
  const seatLimited=courseHasSeatLimit(session??{});
  const occupiedCount=activeRows.filter(row=>row.status!=="CANCELLED").length;
  const oneToOneMusic = musicLayout && capacity === 1 && occupiedCount <= 1;
  const groupCohortProgress = classType === "GROUP" ? activeRows[0]?.groupCohortProgress : null;
  const teacherAbsent = (session?.teacherAttendance === "LEAVE" || session?.teacherAttendance === "NO_SHOW");
  const waitingCount = activeRows.filter(
    (booking) => booking.status === "RESERVED",
  ).length;
  const unpaidTrialCount = activeRows.filter(
    (booking) =>
      booking.bookingKind === "TRIAL" &&
      booking.trialPrice !== 0 &&
      !booking.trialPayments.some((payment) => payment.status === "SUCCESS"),
  ).length;

  const learners = useMemo(
    () =>
      Array.from(
        new Map(
          [...cards.flatMap((item) => item.members),...learnerCustomers]
            .map((member) => [member.id, member] as const),
        ).values(),
      ),
    [cards,learnerCustomers],
  );
  const normalizedMemberQuery = memberQuery.trim().toLocaleLowerCase();
  const normalizedMemberPhoneQuery = memberQuery.replace(/\D/g, "");
  const filteredLearners = normalizedMemberQuery
    ? learners.filter(
        (member) =>
          member.name.toLocaleLowerCase().includes(normalizedMemberQuery) ||
          (normalizedMemberPhoneQuery &&
            member.phone.replace(/\D/g, "").includes(normalizedMemberPhoneQuery)),
      )
    : [];
  const matchesItem = (item: CourseCardView) => !session?.compatibleTemplateIds || !item.templateIds.length || item.templateIds.some(id=>session.compatibleTemplateIds?.includes(id));
  const noCardReason = (memberId:string) => cards.some(item=>item.members.some(m=>m.id===memberId)&&matchesItem(item)) ? "對應方案已用完或不在有效期" : "無對應方案";
  const eligibleCardsFor = (memberId: string) =>
    cards
      .filter(
        (item) =>
          item.members.some((member) => member.id === memberId) &&
          matchesItem(item) &&
          !item.expired &&
          !item.closed &&
          (!item.openingImported || item.openingReservable === true) &&
          item.expiresAt !== null &&
          item.available >=
            ((item.sportsMode==="ASSIGNED"||item.sportsMode==="SUBJECTS")?item.sportsCost??1:item.unit === "SESSION" ? 1 : session?.pointCost ?? 1) &&
          (!session || item.expiresAt >= session.startsAt),
      )
      .sort((a, b) => (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999"));
  const eligibleCards = eligibleCardsFor(customerId);
  const autoItemCard = (sportsNative || musicLayout) && !makeupForBookingId && !cards.find(card=>card.id===cardId)?.openingImported;
  const memberBookingReady = Boolean(
    customerId && (sportsNative || musicLayout || cardId && eligibleCards.some((item) => item.id === cardId)),
  );

  useEffect(() => {
    if (view !== "member-booking") return;
    onMemberBookingReadyChange?.(memberBookingReady);
    return () => onMemberBookingReadyChange?.(false);
  }, [memberBookingReady, onMemberBookingReadyChange, view]);

  const normalizedTrialQuery = trialQuery.trim().toLocaleLowerCase();
  const normalizedTrialPhoneQuery = trialQuery.replace(/\D/g, "");
  const filteredTrialCustomers =
    normalizedTrialQuery && trial
      ? trial.customers.filter(
          (customer) =>
            customer.name.toLocaleLowerCase().includes(normalizedTrialQuery) ||
            (normalizedTrialPhoneQuery &&
              customer.phone.replace(/\D/g, "").includes(normalizedTrialPhoneQuery)),
        )
      : [];

  async function retryRosterRead(){
    const scope=operationScope.current;
    if(bulkPending||retryLock.current===scope)return;
    retryLock.current=scope;
    setReadStatus(previous=>previous?.sessionId===sessionId?{...previous,retrying:true}:previous);
    try{await retryFullRead.current();}
    finally{
      if(retryLock.current===scope)retryLock.current=null;
      if(rosterMounted.current&&operationScope.current===scope)setReadStatus(previous=>previous?.sessionId===sessionId?{...previous,retrying:false}:previous);
    }
  }
  const readNotice=readFailure&&<div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900"><span>{readFailure.error}</span><button type="button" className={button} disabled={readFailure.retrying||bulkPending} onClick={()=>void retryRosterRead()}>{readFailure.retrying?"重新讀取中…":"重新讀取名單"}</button></div>;

  if (!loaded) {
    if(view==="roster"&&previewBookings)return <section aria-busy="true" className="space-y-2">
      {readNotice||<p role="status" className="text-sm text-earth-600">{message||"正在核對最新名單…"}</p>}
      <ul className="divide-y divide-earth-100 rounded-xl border border-earth-200 bg-white">
        {previewBookings.filter(b=>b.status!=="CANCELLED").map(b=><li key={b.id} className="min-h-14 px-4 py-3 text-sm font-semibold text-earth-800">{b.customerName}</li>)}
      </ul>
    </section>;
    return (
      <div className="flex min-h-40 items-center justify-center text-earth-600">
        {readNotice || message || "讀取中…"}
      </div>
    );
  }

  // Refresh the scope whenever the chosen student changes; ignore stale responses.
  if (view === "member-booking") {
    return (
      <form
        id="course-member-booking-form"
        className={sportsNative?bookingLayout.member:"space-y-3"}
        onSubmit={(event) => {
          event.preventDefault();
          if (!customerId || !sportsNative && !musicLayout && !cardId) {
            setMessage("請先選擇學員與有效方案");
            return;
          }
          const chosenCard=cards.find(card=>card.id===cardId);
          if(musicLayout&&chosenCard?.openingImported&&!chosenCard.openingReservable){setMessage("請先核對可用方案與來源堂次");return;}
          const totalCost=enrollmentSessions.reduce((total,item)=>total+((chosenCard?.sportsMode==="ASSIGNED"||chosenCard?.sportsMode==="SUBJECTS")?chosenCard.sportsCost??1:chosenCard?.unit==="SESSION"?1:item.pointCost),0);
          if(enrollmentScope==="FUTURE" && !sportsNative && !musicLayout && (enrollmentLoading || !enrollmentSessions.length || !chosenCard || chosenCard.available<totalCost || enrollmentSessions.some(item=>!chosenCard.expiresAt||item.startsAt>chosenCard.expiresAt))){setMessage("請確認後續日期與方案額度、有效期限");return;}
          const allowOverCapacity = enrollmentScope==="FUTURE" ? enrollmentSessions.some(item=>item.full) : seatLimited && occupiedCount >= capacity;
          if(allowOverCapacity && !window.confirm(`所選課程已滿班（本堂 ${occupiedCount}/${capacity} 人）${waitlist.length ? `，另有 ${waitlist.length} 位候補` : ""}。確認超額加入這位學員？`)) return;
          const data = new FormData(event.currentTarget);
          if(enrollmentScope==="FUTURE") {
            run(()=>enrollCourseSeries({allowOverCapacity,sessionId,cardId:autoItemCard?undefined:cardId,autoCard:autoItemCard||undefined,customerId,requestKey,notes:data.get("notes"),sessionIds:enrollmentSessions.map(item=>item.id)}),`已加入 ${enrollmentSessions.length} 堂課程`);
            return;
          }
          run(() =>
            createCourseBooking({
              allowOverCapacity,
              sessionId,
              cardId:autoItemCard?undefined:cardId,
              autoCard:autoItemCard||undefined,
              customerId,
              requestKey,
              notes: data.get("notes"),
              makeupForBookingId: makeupForBookingId || null,
            }),
          );
        }}
      >
        {message && <p role="status" className="text-sm text-primary-700">{message}</p>}
        {musicLayout ? <div className="space-y-2">
          <p className="font-medium">學員</p>
          <CourseOptionSelect label="搜尋學員" placeholder="輸入姓名或手機末幾碼" searchable value={customerId}
            options={learners.map(member=>{const count=eligibleCardsFor(member.id).length;const joined=roster.some(row=>row.customerId===member.id&&(row.status!=="CANCELLED"||["STUDENT_LEAVE","GROUP_LEAVE_FORFEITED","TEACHER_ABSENT"].includes(row.absenceKind??"")));return {id:member.id,label:`${member.name} · ${member.phone} · ${joined?"已加入本堂":count?`${count} 個可用方案`:noCardReason(member.id)}`,disabled:joined};})}
            onSearchChange={()=>{setCustomerId("");setCardId("");setMakeupForBookingId("");}}
            onChange={id=>{setCustomerId(id);const memberCards=eligibleCardsFor(id);const makeup=pendingMakeups.find(item=>item.customerId===id&&memberCards.some(card=>card.id===item.cardId));setMakeupForBookingId(makeup?.id??"");setCardId(makeup?.cardId??memberCards[0]?.id??"");setRequestKey(crypto.randomUUID());}}/>
          {allowTrialActions&&onCreateCustomer&&<button type="button" className={button} onClick={onCreateCustomer}>＋ 直接建立新顧客</button>}
        </div> : <>        <div>
          <label htmlFor="course-member-search" className="mb-1 block text-sm font-medium">
            先找學員
          </label>
          <input
            id="course-member-search"
            className={field}
            value={memberQuery}
            onChange={(event) => {
              setMemberQuery(event.target.value);
              setCustomerId("");
              setCardId("");
            }}
            placeholder="輸入部分姓名或手機末幾碼"
            autoFocus
          />
          {!normalizedMemberQuery && (
            <p className="mt-2 text-sm text-earth-500">輸入關鍵字後才會顯示符合的學員。</p>
          )}
          {normalizedMemberQuery && (
            <div data-search-results className="mt-2 max-h-52 divide-y overflow-y-auto rounded-lg border border-earth-200 bg-white">
              {filteredLearners.length ? (
                filteredLearners.map((member) => {
                  const memberCards = eligibleCardsFor(member.id);
                  const available = memberCards.length;
                  const alreadyJoined=roster.some(row=>row.customerId===member.id && (row.status!=="CANCELLED" || ["STUDENT_LEAVE","GROUP_LEAVE_FORFEITED","TEACHER_ABSENT"].includes(row.absenceKind ?? "")));
                  return (
                    <button
                      type="button"
                      key={member.id}
                      disabled={alreadyJoined}
                      className={`flex w-full items-center justify-between px-3 py-3 text-left hover:bg-primary-50 ${customerId === member.id ? "bg-primary-50" : ""}`}
                      onClick={() => {
                        setCustomerId(member.id);
                        const makeup = pendingMakeups.find(item => item.customerId === member.id && memberCards.some(card=>card.id===item.cardId));
                        setMakeupForBookingId(makeup?.id ?? "");
                        setCardId(makeup?.cardId ?? memberCards[0]?.id ?? "");
                        setRequestKey(crypto.randomUUID());
                      }}
                    >
                      <span>
                        <strong className="block">{member.name}</strong>
                        <span className="text-xs text-earth-500">{member.phone || "未填電話"}</span>
                      </span>
                      <span className="text-xs text-earth-500">
                        {alreadyJoined ? "已加入本堂" : available ? `${available} 個可用方案` : noCardReason(member.id)}
                      </span>
                    </button>
                  );
                })
              ) : (
                <div className="space-y-2 p-4">
                  <p className="text-sm text-earth-500">找不到符合的學員。</p>
                  {allowTrialActions && onCreateCustomer && (
                    <button
                      type="button"
                      className={button}
                      onClick={onCreateCustomer}
                    >
                      ＋ 直接建立新顧客
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {allowTrialActions && onCreateCustomer && !normalizedMemberQuery && (
            <button
              type="button"
              className={`${button} mt-2`}
              onClick={onCreateCustomer}
            >
              ＋ 直接建立新顧客
            </button>
          )}
          {!sportsNative&&allowTrialActions && onCreateCustomer && (
            <p className="mt-2 text-xs text-earth-500">
              新顧客可直接建檔並以體驗預約加入本堂，不必先前往顧客管理。
            </p>
          )}
        </div></>}

        {customerId && cardId && seatLimited && occupiedCount>=capacity && <div className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 p-3 text-sm">
          <span>全班 {occupiedCount}/{capacity} 人{waitlist.length?` · 候補 ${waitlist.length} 人`:""}</span>
          {session?.waitlistEnabled && <button type="button" className={button} disabled={pending} onClick={()=>run(()=>joinManagerCourseWaitlist({sessionId,cardId,customerIds:[customerId],requestKey}),"已加入本堂候補")}>加入候補</button>}
          <span className="text-xs text-earth-600">直接預約會再次確認超額加入。</span>
        </div>}
        {customerId && !makeupForBookingId && enrollmentSessions.length>1 && <fieldset className="rounded-lg border border-earth-200 p-3 text-sm">
          <legend>加入範圍</legend>
          <div className="flex flex-wrap gap-2"><button type="button" aria-pressed={enrollmentScope==="SINGLE"} className={button} onClick={()=>setEnrollmentScope("SINGLE")}>僅本堂</button><button type="button" aria-pressed={enrollmentScope==="FUTURE"} className={button} onClick={()=>setEnrollmentScope("FUTURE")}>本堂及後續 · {enrollmentSessions.length} 堂</button></div>
          {enrollmentScope==="FUTURE" && <><p className="mt-2">已排定 {enrollmentSessions.length} 堂，已加入、已停課或已取消的堂次不重複加入。</p><ul className="mt-1 max-h-28 overflow-auto text-xs text-earth-600">{enrollmentSessions.map(item=><li key={item.id}>{formatTWDateTime(new Date(item.startsAt))}{item.full?" · 已滿班":""}</li>)}</ul>{sportsNative?<p className="mt-2">系統核對整批課程的適用權益、額度與效期後才加入，不會拆卡。</p>:<p className="mt-2">需要 {enrollmentSessions.reduce((sum,item)=>sum+(["ASSIGNED","SUBJECTS"].includes(cards.find(card=>card.id===cardId)?.sportsMode??"")?cards.find(card=>card.id===cardId)?.sportsCost??1:cards.find(card=>card.id===cardId)?.unit==="SESSION"?1:item.pointCost),0)} {cards.find(card=>card.id===cardId)?.unit==="SESSION"?"堂":"點"} · 可用 {cards.find(card=>card.id===cardId)?.available ?? "—"}</p>}</>}
        </fieldset>}
        {enrollmentLoading && <p role="status" className="text-xs text-earth-500">確認後續堂次中…</p>}
        {customerId && (
          <div data-member-selected className="space-y-3 rounded-xl border border-earth-200 bg-earth-50 p-3">
            {!sportsNative&&<p className="text-sm text-earth-600">已選學員</p>}
            <p className="font-medium">
              {learners.find((member) => member.id === customerId)?.name}
            </p>
            {musicLayout && pendingMakeups.some(item=>item.customerId===customerId) && <label className="block text-sm font-medium">
              待補課 {pendingMakeups.filter(item=>item.customerId===customerId).length} 堂
              <select aria-label="補課紀錄" className={`${field} mt-1`} value={makeupForBookingId} onChange={event=>{
                const value=event.target.value; setMakeupForBookingId(value);
                const source=pendingMakeups.find(item=>item.id===value);
                if(source)setCardId(source.cardId);
                setRequestKey(crypto.randomUUID());
              }}>
                <option value="">不安排補課</option>
                {pendingMakeups.filter(item=>item.customerId===customerId).map(item=><option key={item.id} value={item.id} disabled={!eligibleCards.some(card=>card.id===item.cardId)}>{toLocalDateStr(new Date(item.date))} 請假{!eligibleCards.some(card=>card.id===item.cardId) ? "（原方案無可用堂數或已到期）" : ""}</option>)}
              </select>
            </label>}
            {autoItemCard?<p className="text-sm text-earth-600">可先安排；點名時依同項目有效方案先買先扣。</p>:<label className="block text-sm font-medium">
              有效方案
              {eligibleCards.length > 1 && !makeupForBookingId && (
                <span className="ml-2 font-normal text-earth-500">
                  已優先帶入最快到期方案
                </span>
              )}
              {musicLayout && eligibleCards.length===1 ? <p className="mt-1 rounded-lg bg-white p-3">{eligibleCards[0].name} · 可用 {eligibleCards[0].available} 堂<br/><span className="text-earth-600">{eligibleCards[0].openingImported?"音教雲匯入":eligibleCards[0].createdAt?`購買 ${toLocalDateStr(new Date(eligibleCards[0].createdAt))}`:""} · {eligibleCards[0].expiryKind==="NO_EXPIRY"?"無期限":!eligibleCards[0].openingImported&&eligibleCards[0].musicValidityDays&&!eligibleCards[0].musicActivatedAt?`首次上課起 ${eligibleCards[0].musicValidityDays} 天`:eligibleCards[0].expiresAt?`到期 ${toLocalDateStr(new Date(eligibleCards[0].expiresAt!))}`:"期初效期待核對"}</span></p> : <select
                className={`${field} mt-1`}
                value={cardId}
                required
                onChange={(event) => {
                  setCardId(event.target.value);
                  setMakeupForBookingId("");
                  setRequestKey(crypto.randomUUID());
                }}
              >
                <option value="">請選擇</option>
                {eligibleCards.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}{musicLayout?(item.openingImported?" · 音教雲匯入":item.createdAt?` · 購買 ${toLocalDateStr(new Date(item.createdAt))}`:""):""} · 可用 {item.available} {item.unit === "SESSION" ? "堂" : "點"} · {item.expiryKind === "NO_EXPIRY" ? "無期限" : !item.openingImported && item.musicValidityDays && !item.musicActivatedAt ? `首次上課起 ${item.musicValidityDays} 天` : item.expiresAt ? `到期 ${formatTWDateTime(new Date(item.expiresAt)).slice(0, 10)}` : "期初效期待核對"}
                  </option>
                ))}
              </select>}
            </label>}
            {!eligibleCards.length && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-3"><p role="status" className="font-medium text-amber-900">沒有可用方案，仍可先加入；請在名單內繳費後再點名。</p><p className="mt-1 text-sm text-earth-600">
                {cards.some(item=>item.openingImported && item.members.some(member=>member.id===customerId)) ? "期初方案須先連結來源堂次，暫不能在此新增預約。" : `${noCardReason(customerId)}，請先核對學員方案。`}
              </p></div>
            )}
            <label className="block text-sm font-medium">
              本次備註
              <textarea rows={sportsNative?1:undefined} className={`${field} mt-1 ${sportsNative?"min-h-11":"min-h-20"}`} name="notes" maxLength={1000} />
            </label>
          </div>
        )}
      </form>
    );
  }

  if (view === "trial-booking") {
    if (!allowTrialActions || !trial?.canCreate || !trial.settings.trialEnabled) {
      return <p className="text-sm text-earth-600">目前未開放建立體驗預約。</p>;
    }
    const priceField = (
      <label className="block text-sm font-medium">
        體驗金額
        <input
          name="price"
          type="number"
          required
          readOnly={!trial.settings.trialAllowPriceEdit}
          min={trial.settings.trialMinPrice}
          max={trial.settings.trialMaxPrice}
          defaultValue={trial.settings.trialDefaultPrice}
          className={`${field} mt-1`}
        />
      </label>
    );
    const noteField = (
      <label data-booking-notes className="block text-sm font-medium">
        本次備註
        <textarea
          name="notes"
          rows={sportsNative?1:undefined}
          maxLength={1000}
          className={`${field} mt-1 min-h-20`}
        />
      </label>
    );
    return (
      <section className={sportsNative?"space-y-2":"space-y-4"}>

      {message && (
          <p role="status" className="text-sm text-primary-700">
            {message}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            className={`${button} ${trialMode === "new" ? "border-primary-500 bg-primary-50 text-primary-800" : ""}`}
            onClick={() => setTrialMode("new")}
          >
            ＋ 新增體驗客
          </button>
          <button
            type="button"
            className={`${button} ${trialMode === "existing" ? "border-primary-500 bg-primary-50 text-primary-800" : ""}`}
            onClick={() => setTrialMode("existing")}
          >
            已有顧客資料
          </button>
        </div>

        {trialMode === "existing" ? (
          <form
            id="course-trial-booking-form"
            className={sportsNative?bookingLayout.trial:"space-y-4"}
            onSubmit={(event) => {
              event.preventDefault();
              const allowOverCapacity = seatLimited && occupiedCount >= capacity;
              if(allowOverCapacity && !window.confirm(`所選課程已滿班（本堂 ${occupiedCount}/${capacity} 人）${waitlist.length ? `，另有 ${waitlist.length} 位候補` : ""}。確認超額加入這位學員？`)) return;
              const data = new FormData(event.currentTarget);
              run(() =>
                createCourseTrial({
                  allowOverCapacity,
                  sessionId,
                  customerId: data.get("trial-customer-choice"),
                  price: Number(data.get("price")),
                  notes: data.get("notes"),
                  requestKey,
                }),
              );
            }}
          >
            <div data-trial-search>
              <label
                htmlFor="course-trial-search"
                className="mb-1 block text-sm font-medium"
              >
                找到既有顧客就直接加入
              </label>
              <input
                id="course-trial-search"
                className={field}
                value={trialQuery}
                onChange={(event) => setTrialQuery(event.target.value)}
                placeholder="輸入部分姓名或手機末幾碼"
                autoFocus
              />
              {!normalizedTrialQuery && (
                <p className="mt-2 text-sm text-earth-500">
                  輸入關鍵字後才會顯示符合的顧客。
                </p>
              )}
            </div>
            {normalizedTrialQuery && (
              <div data-trial-results className="max-h-52 divide-y overflow-y-auto rounded-lg border border-earth-200">
                {filteredTrialCustomers.length ? (
                  filteredTrialCustomers.map((customer) => (
                    <label
                      key={customer.id}
                      className="flex min-h-12 cursor-pointer items-center gap-3 px-3 hover:bg-primary-50"
                    >
                      <input
                        type="radio"
                        name="trial-customer-choice"
                        value={customer.id}
                        required
                      />
                      <span>
                        <strong className="block">{customer.name}</strong>
                        <span className="text-xs text-earth-500">{customer.phone || "未填電話"}</span>
                      </span>
                    </label>
                  ))
                ) : (
                  <p className="p-4 text-sm text-earth-500">
                    找不到既有顧客，可切換「建立新體驗客」快速建檔。
                  </p>
                )}
              </div>
            )}
            {priceField}
            {noteField}
            {!sportsNative&&<p className="text-sm text-earth-600">
              先建立未收款預約並保留名額；收款與出席分開，不占用其他方案。
            </p>}
          </form>
        ) : (
          <form
            id="course-trial-booking-form"
            className={sportsNative?bookingLayout.trial:"space-y-4"}
            onSubmit={(event) => {
              event.preventDefault();
              const allowOverCapacity = seatLimited && occupiedCount >= capacity;
              if(allowOverCapacity && !window.confirm(`所選課程已滿班（本堂 ${occupiedCount}/${capacity} 人）${waitlist.length ? `，另有 ${waitlist.length} 位候補` : ""}。確認超額加入這位學員？`)) return;
              const data = new FormData(event.currentTarget);
              run(async () => {
                const saved = await saveCourseCustomer({
                  name: data.get("name"),
                  phone: data.get("phone"),
                  requestKey,
                });
                if (!saved.success) return saved;
                return createCourseTrial({
                  allowOverCapacity,
                  sessionId,
                  customerId: saved.data.id,
                  price: Number(data.get("price")),
                  notes: data.get("notes"),
                  requestKey,
                });
              });
            }}
          >
            <div data-trial-identity className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-sm font-medium">
                姓名
                <input
                  name="name"
                  required
                  maxLength={80}
                  className={`${field} mt-1`}
                  autoFocus
                />
              </label>
              <label className="block text-sm font-medium">
                手機
                <input
                  name="phone"
                  required
                  maxLength={30}
                  inputMode="tel"
                  placeholder="09xxxxxxxx"
                  className={`${field} mt-1`}
                />
              </label>
            </div>
            {!sportsNative&&<p className="text-sm text-earth-500">
              同一位學員請使用既有顧客；不同孩子可使用相同聯絡電話。
            </p>}
            {priceField}
            {noteField}
            {!sportsNative&&<p className="text-sm text-earth-600">
              建立顧客後會直接加入本堂，並先保留一位名額。
            </p>}
          </form>
        )}
      </section>
    );
  }

  return (

    <section data-roster-ready="true" data-live-music-roster={musicLayout?'true':undefined} className={`flex min-h-0 w-full flex-col gap-2 ${!musicLayout ? sportsRoster.root : ""} ${musicLayout ? "" : "flex-1 overflow-hidden"}`}>
      {studentPanel&&<RosterCustomerPanel revision={rosterCustomerRevision} key={`${sessionId}:${studentPanel.id}`} customer={studentPanel} sessionId={sessionId} storeId={storeId} dataScope={rosterParams.get("dataScope")==="legacy"?"legacy":undefined} onClose={()=>setStudentPanel(null)}/>}
      {readNotice}
      {source?.header?.(roster)}
      {!source&&<aside className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-1 text-sm" aria-label={`教師資訊：${teacherName}、${courseName}、${roomName}`}>
        <span className="text-xs text-earth-500">{musicLayout ? personnelText("教師") : personnelText("授課教練")}</span><strong>{teacherName}</strong>
        {teacherPhone && <a className="inline-flex min-h-11 items-center text-primary-700" href={`tel:${teacherPhone}`}>{teacherPhone}</a>}
        {canEdit ? <button className="min-h-11 max-w-64 truncate text-xs text-earth-600" title={session?.teacherNote || personnelText("教師備註")} onClick={() => {setNoteError("");setEditingNote({name:teacherName,value:session?.teacherNote??""});setNoteDraft(session?.teacherNote??"");}}>{session?.teacherNote || "備註 ✎"}</button> : session?.teacherNote && <span className="max-w-64 truncate text-xs">{session.teacherNote}</span>}
        {canEdit && <select aria-label={personnelText("教師出勤狀態")} className={`${button} ml-auto bg-white`} disabled={pending || savingBookingIds.length > 0} value={session?.teacherAttendance ?? "SCHEDULED"} onChange={event => {setTeacherDialog(event.target.value as "SCHEDULED" | "LEAVE" | "NO_SHOW");setTeacherReason("");}}><option value="SCHEDULED">正常授課</option><option value="LEAVE">{musicLayout ? personnelText("教師") : personnelText("教練")}請假</option><option value="NO_SHOW">{musicLayout ? personnelText("教師") : personnelText("教練")}曠課</option></select>}
        {musicLayout && canEdit && session?.teacherAttendance === "NO_SHOW" && <button className={button} disabled={pending} onClick={() => {setMakeupDate("");setMakeupDialog(true);}}>安排免費補課</button>}
        {session?.teacherAttendanceReason && <span className="w-full text-xs text-earth-600">{session.teacherAttendanceReason}</span>}
      </aside>}
      {teacherAbsent && <p className="rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-900">{personnelText(musicLayout ? "教師" : "教練")}{session?.teacherAttendance === "LEAVE" ? "請假" : "曠課"} · 本堂免點名，已扣額度已返還，預留已釋放。</p>}

      {waitlist.length > 0 && (
        <details name="course-roster-details" className="rounded-lg border border-amber-200 bg-amber-50/60">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm font-semibold text-amber-900">
            <span>候補名單 · {waitlist.length} 人</span>
            <span className="text-xs font-normal">依加入順序</span>
          </summary>
          <div className="border-t border-amber-100 px-3 py-2">
            <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-amber-900">
              <span>目前空位 {seatLimited ? Math.max(0, capacity - occupiedCount) : "不限"}</span>
              <span>開課前 {Math.round((session?.waitlistStopMinutes ?? 240) / 60)} 小時停止自動遞補</span>
            </div>
            <ol className="space-y-1 text-sm text-earth-800">
              {waitlist.map((entry) => (
                <li key={entry.id} className="flex items-center gap-2 rounded-md bg-white/80 px-2 py-1.5">
                  <span className="w-10 shrink-0 font-semibold text-amber-900">#{entry.position}</span>
                  <span className="min-w-0 flex-1 truncate">{entry.customerName}</span>
                  {waitlist.filter(item => item.groupKey === entry.groupKey).length > 1 && (
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] text-amber-900">同行</span>
                  )}
                </li>
              ))}
            </ol>
            {canEdit && session?.waitlistEnabled!==false && (
              seatLimited && occupiedCount >= capacity ? (
                <p className="mt-3 rounded-lg bg-white/80 px-3 py-2 text-sm font-medium text-amber-900">目前滿班，暫無可遞補名額</p>
              ) : (
                <button
                  type="button"
                  className="mt-3 min-h-10 rounded-lg border border-amber-300 bg-white px-3 text-sm font-semibold text-amber-900 disabled:opacity-50"
                  disabled={pending}
                  onClick={() => run(
                    () => promoteCourseWaitlistManually({ sessionId }),
                    "已依順位處理候補",
                  )}
                >
                  依順位立即遞補
                </button>
              )
            )}
          </div>
        </details>
      )}

      {!compactSingle&&<RosterToolbar label="上課統計">
        <button
          className={`${button} ${!showCancelled && !rosterFiltered ? "border-primary-500 bg-primary-50 text-primary-800" : ""}`}
          aria-pressed={!showCancelled && !rosterFiltered}
          onClick={() => {setShowCancelled(false);clearRosterFilters();}}
        >
          {source?.labels.list??"上課名單"} {activeRows.length}
        </button>
        {!teacherAbsent && waitingCount > 0 && <button type="button" aria-pressed={statusFilter === "pending"} className={`${button} min-h-11 ${statusFilter === "pending" ? "border-primary-500 bg-primary-50 font-semibold text-primary-800" : ""}`} onClick={() => {setShowCancelled(false);setStatusFilter(statusFilter === "pending" ? "all" : "pending");resetFilterSelection();}}>{source?.labels.pending??"待點名"} <strong>{waitingCount}</strong></button>}
        {!source&&unpaidTrialCount > 0 && <button type="button" aria-pressed={paymentFilter === "unpaid"} className={`${button} min-h-11 text-amber-800 ${paymentFilter === "unpaid" ? "border-primary-500 bg-primary-50 font-semibold" : ""}`} onClick={() => {setShowCancelled(false);setPaymentFilter(paymentFilter === "unpaid" ? "all" : "unpaid");resetFilterSelection();}}>未收款 {unpaidTrialCount}</button>}
        {musicLayout && groupCohortProgress && <span className="text-xs text-primary-800">整班第 {groupCohortProgress.index}/{groupCohortProgress.count} 堂</span>}
        {(showCancelled || cancelledRows.length > 0) && <button
          className={`${button} ${showCancelled ? "border-primary-500 bg-primary-50 text-primary-800" : ""}`}
          onClick={() => {setShowCancelled(true);setStatusFilter("all");resetFilterSelection();}}
        >
          已取消（{cancelledRows.length}）
        </button>}
        {<input
          className="min-h-11 min-w-48 flex-1 rounded-lg border border-earth-200 px-3 py-1.5 text-sm sm:max-w-[14rem]"
          value={memberQuery}
          onChange={(event) => { setMemberQuery(event.target.value); resetFilterSelection(); }}
          placeholder="搜尋姓名或手機"
          aria-label={source?"搜尋顧客或手機":"搜尋上課學員"}
        />}
        <button type="button" className={`${button} ${rosterFiltered ? "border-primary-500 bg-primary-50 text-primary-800" : ""}`} aria-expanded={filtersOpen} aria-controls="roster-filters" onClick={() => setFiltersOpen(value => !value)}>篩選{activeFilterLabels.length > 0 ? ` ${activeFilterLabels.length}` : ""}</button>
        <div id="roster-filters" hidden={!filtersOpen} className={`${filtersOpen ? "flex" : "hidden"} order-last w-full flex-wrap items-end gap-2 rounded-lg border border-primary-200 bg-primary-50/50 px-2 py-1.5`} aria-label="名單篩選條件">
          {!musicLayout && <label className="text-xs font-medium text-earth-700">學員所屬店長<select aria-label="所屬店長篩選" className={rosterFilterClass(assignedFilter)} value={assignedFilter} onChange={event => {setAssignedFilter(event.target.value);resetFilterSelection();}}><option value="all">全部</option>{coachOptions.map(([id,name]) => <option key={id} value={id}>{name}（{activeRows.filter(row => row.assignedCoachId === id).length}）</option>)}<option value="none">未指定（{activeRows.filter(row => !row.assignedCoachId).length}）</option></select></label>}
          <label className="text-xs font-medium text-earth-700">{source?"服務狀態":"點名狀態"}<select aria-label={source?"服務狀態篩選":"點名狀態篩選"} className={rosterFilterClass(statusFilter)} value={statusFilter} onChange={event => {setStatusFilter(event.target.value);resetFilterSelection();}}>{(source?[["all","全部"],["pending","待服務"],["attended","已完成"],["deducted","未到"]]:[["all","全部"],["pending","待點名"],["attended","已出席"],["deducted","缺席・扣堂"],["leave","缺席・不扣堂"]]).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
          {!source&&<label className="text-xs font-medium text-earth-700">收款狀態<select aria-label="收款狀態篩選" className={rosterFilterClass(paymentFilter)} value={paymentFilter} onChange={event => {setPaymentFilter(event.target.value);resetFilterSelection();}}><option value="all">全部</option><option value="unpaid">體驗未收款</option><option value="paid">體驗已收款</option></select></label>}
          <label className="text-xs font-medium text-earth-700">預約類型<select aria-label="預約類型篩選" className={rosterFilterClass(kindFilter)} value={kindFilter} onChange={event => {setKindFilter(event.target.value);resetFilterSelection();}}><option value="all">全部</option><option value="CARD">一般</option><option value="TRIAL">體驗</option>{source?<option value="SINGLE">單次</option>:<option value="TEACHER_MAKEUP">免費券</option>}</select></label>
        </div>
        {(source?!!source.batchAction:canEdit) && !oneToOneMusic && !showCancelled && !teacherAbsent && activeRows.length > 1 && <button type="button" className={`${button} self-start`} onClick={() => { setBatchMode(!batchMode); setSelected([]); }}>{batchMode ? "結束批次" : source?source.batchAction?.label:"批次點名"}</button>}
        {canEdit && !sportsNative && <button type="button" aria-label="課程更多操作" className={`${button} min-w-11`} aria-expanded={!!openActionMenu && !openActionMenu.bookingId} data-roster-action-trigger onClick={event=>toggleRosterMenu(event.currentTarget)}>⋯</button>}
      </RosterToolbar>}

      {rosterFiltered && <div className="flex flex-wrap items-center gap-2 text-xs text-earth-700" role="status"><strong>符合 {scopedRows.filter(row => matchesStatus(row,statusFilter)).length}／全班 {activeRows.length} 位</strong>{activeFilterLabels.map(label => <button type="button" key={label} aria-label={`移除${label}`} className="min-h-11 rounded px-2 text-primary-800" onClick={() => {if(label.startsWith("搜尋：")) setMemberQuery(""); else if(label.startsWith("點名：")) setStatusFilter("all"); else if(label.startsWith("收款：")) setPaymentFilter("all"); else if(label.startsWith("類型：")) setKindFilter("all"); else setAssignedFilter("all"); resetFilterSelection();}}>{label} ×</button>)}<button type="button" className="min-h-11 rounded px-2 font-medium text-primary-800 underline" onClick={clearRosterFilters}>清除篩選</button>{searchedRows.some(row => !matchesStatus(row,statusFilter)) && <span>已操作學員暫留，方便更正</span>}</div>}

      {message && (
        <p
          role="status"
          className="rounded-lg bg-primary-50 px-3 py-2 text-sm text-primary-800"
        >
          {message}
        </p>
      )}

      {(source?!!source.batchAction:canEdit) && batchMode && !oneToOneMusic && !showCancelled && !teacherAbsent && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-earth-200 bg-earth-50/60 px-3 py-2">
          <label className="flex min-h-10 items-center gap-2">
            <input
              type="checkbox"
              aria-label="全選搜尋結果中可操作的學員"
              checked={selectableRows.length > 0 && chosen.length === selectableRows.length}
              disabled={bulkPending || !selectableRows.length}
              onChange={(event) =>
                setSelected(
                  event.target.checked
                    ? selectableRows.map((booking) => booking.id)
                    : [],
                )
              }
            />
            全選目前可操作的 {selectableRows.length} 人
          </label>
          <span className="text-sm text-earth-600">已選 {chosen.length} 人</span>
          {source?.batchAction?<button type="button" className={button} disabled={bulkPending||!chosen.length} onClick={()=>source.batchAction?.onSubmit(chosen)}>{source.batchAction.label}（{chosen.length}）</button>:<><select
            aria-label="批次點名狀態"
            className={button}
            value={batchTarget}
            disabled={bulkPending}
            onChange={(event) => {
              setSelected([]);
              setBatchTarget(event.target.value as typeof batchTarget);
            }}
          >
            <option value="ATTENDED">簽到即出席</option>
            <option value="RESERVED">批次恢復待點名</option>
            {musicLayout && <option value="NO_SHOW">批次曠課扣堂</option>}
          </select>
          <button
            type="button"
            className={`${button} border-primary-300 bg-white text-primary-800`}
            disabled={
              bulkPending ||
              !chosen.length
            }
            onClick={() =>
              run(
                () =>
                  updateCourseRosterBatch({returnRoster:!source,
                    sessionId,
                    target: batchTarget,
                    ...(batchTarget === "NO_SHOW" ? { noShowChoice: "DEDUCTED" as const } : {}),
                    bookings: chosen.map((booking) => ({
                      id: booking.id,
                      status: booking.status,
                    })),
                  }),
                `已更新 ${chosen.length} 位學員`,
                batchTarget === "ATTENDED" || batchTarget === "RESERVED" || batchTarget === "NO_SHOW" ? chosen.map(booking=>({bookingId:booking.id,status:batchTarget})) : undefined,
              )
            }
          >
            {bulkPending ? "處理中…" : `${batchTarget === "ATTENDED" ? "點名" : batchTarget === "RESERVED" ? "恢復待點名" : "曠課扣堂"}這 ${chosen.length} 人`}
          </button>
          </>}<span className="ml-auto text-xs text-earth-500">每 60 秒自動更新</span>
        </div>
      )}

      {musicLayout ? (
        <div ref={node=>{if(node && node.scrollTop===0)node.scrollTop=rosterScroll;}} onScroll={event=>setRosterScroll(Math.round(event.currentTarget.scrollTop))} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3 [overflow-anchor:none]">
          <section className="overflow-x-auto rounded-xl border border-earth-200 bg-white" aria-label="學員">
            <div className={`${musicRoster.header} sticky top-0 z-10 border-b border-earth-200 bg-earth-50 text-sm font-medium text-earth-600`}><span aria-hidden="true"/><span>姓名</span><span>電話</span><span>本期剩餘／課程進度</span><span>標籤／備註</span><span>更多</span></div>
            <ul className="divide-y divide-earth-100">
              {searchedRows.map((booking) => <li key={booking.id} className={`${musicRoster.row} ${rosterRowClassName} ${booking.status === "ATTENDED" ? "border-l-emerald-500" : booking.status === "NO_SHOW" ? "border-l-rose-500" : "border-l-slate-200"}`}>
                <div className="flex min-w-0 items-center gap-1">
                  {canEdit && batchMode && !oneToOneMusic && !teacherAbsent && booking.status !== "CANCELLED" && <input type="checkbox" aria-label={`選取 ${booking.customerName}`} checked={selected.includes(booking.id)} disabled={bulkPending || !selectableRows.some((row) => row.id === booking.id)} onChange={(event) => setSelected((old) => event.target.checked ? [...old, booking.id] : old.filter((id) => id !== booking.id))} />}
                  <button type="button" className={rosterStatusButtonClassName} aria-label={`${booking.customerName}：${booking.status === "ATTENDED" ? "已出席" : "點名"}`} aria-haspopup={booking.status === "RESERVED" ? undefined : "menu"} aria-expanded={booking.status === "RESERVED" ? undefined : openActionMenu?.bookingId === booking.id && !!openActionMenu.attendance} disabled={!canEdit || rowPending(booking.id) || teacherAbsent || (booking.status === "CANCELLED" && !["STUDENT_LEAVE","GROUP_LEAVE_FORFEITED"].includes(booking.absenceKind ?? ""))} data-roster-action-trigger onClick={event => booking.status === "RESERVED" ? run(() => updateCourseBookingStatus({returnRoster:!source,bookingId:booking.id,status:"ATTENDED"}),`已記錄 ${booking.customerName} 出席`,{bookingId:booking.id,status:"ATTENDED"}) : toggleRosterMenu(event.currentTarget,booking.id,true)}><span aria-hidden="true" className={`inline-flex h-6 w-6 items-center justify-center rounded-full border-2 ${booking.status === "ATTENDED" ? "border-primary-700 bg-primary-700 text-white" : "border-earth-400"}`}>{booking.status === "ATTENDED" ? "✓" : booking.status === "NO_SHOW" || booking.status === "CANCELLED" ? "−" : ""}</span></button>
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2"><span className="inline-flex flex-wrap items-center gap-1 font-medium">{booking.customerName}{trialBadge(booking)}</span>
                  {booking.customerId && <StudentMakeupStatus compact onPendingChange={setMakeupPending} customerId={booking.customerId} revision={`${booking.status}:${booking.absenceKind??""}`} onUpdated={()=>void load()}/>}
                </div>
                <div className="min-w-0">{booking.customerPhone ? <a className="inline-flex min-h-11 items-center whitespace-nowrap" href={`tel:${booking.customerPhone}`}>{booking.customerPhone}</a> : "—"}</div>
                <div className="min-w-0 text-primary-800">
                  <button type="button" className="min-h-11 text-left" aria-controls={`lesson-history-${booking.id}`} aria-label={booking.termCount > 0 ? `${booking.openingImported ? `原第 ${booking.termNumber} 期第` : "本期第"} ${booking.termIndex}/${booking.termCount} 堂` : undefined} aria-expanded={expandedLessonIds.includes(booking.id)} onClick={()=>setExpandedLessonIds(ids=>ids.includes(booking.id)?[]:[booking.id])}>{booking.bookingKind === "TRIAL" ? "體驗" : booking.termIndex !== null && booking.termCount > 0 ? `${booking.bonusPeriod ? "贈課 " : ""}${booking.termIndex} / ${booking.termCount} 堂` : "—"}</button>
                  {!booking.openingImported&&booking.bookingKind!=="TRIAL"&&<strong className="block">本期剩餘 {booking.sportsBalance?.remaining??0} 堂{!booking.sportsBalance&&" · 需繳費"}</strong>}
                  {booking.status !== "RESERVED" && <span className="block text-earth-600">{booking.status === "ATTENDED" ? "已出席" : booking.status === "NO_SHOW" ? "曠課・扣堂" : booking.absenceKind === "TEACHER_ABSENT" ? "本堂免扣" : booking.absenceKind === "STUDENT_LEAVE" ? (booking.leaveDeductsWithMakeup ? "請假・扣堂另補" : "請假・不扣堂") : booking.absenceKind === "GROUP_LEAVE_FORFEITED" ? "請假・扣堂" : "已取消"}</span>}
                </div>
                <div aria-label={`${booking.customerName} 標籤與備註`} className="flex min-w-0 flex-col">
                <div className="min-w-0">{booking.customerId ? <button type="button" className="min-h-8 max-w-full text-left" aria-label={`${booking.customerName} 標籤`} onClick={()=>setInfoBookingId(booking.id)}><CustomerLabels customerId={booking.customerId} readOnly={!canEdit} variant="summary" maxVisible={1} /></button> : "—"}</div>
                <button type="button" className="min-h-8 min-w-0 truncate text-left" aria-label={`${booking.customerName} 備註`} onClick={()=>setInfoBookingId(booking.id)}><span className="text-earth-500">備註：</span>{booking.serviceNote?.trim() || "—"}</button>
                <button type="button" className="min-h-8 min-w-0 truncate text-left text-primary-700" aria-label={`${booking.customerName} 本次備註`} onClick={()=>{if(canEdit && booking.status !== "CANCELLED"){setEditingNote({bookingId:booking.id,name:booking.customerName,value:booking.notes});setNoteDraft(booking.notes);}else setInfoBookingId(booking.id);}}><span className="text-earth-500">本次：</span>{booking.notes?.trim() || (canEdit && booking.status !== "CANCELLED" ? "＋新增" : "—")}</button>
                </div>
                <div>{rowPending(booking.id) ? <span role="status">儲存中…</span> : canEdit && <button type="button" className="min-h-11 min-w-11 text-earth-600" aria-expanded={openActionMenu?.bookingId === booking.id && !openActionMenu.attendance} data-roster-action-trigger onClick={event=>toggleRosterMenu(event.currentTarget,booking.id)} aria-label={`${booking.customerName} 更多操作`}>⋯</button>}</div>
                {rowStates[booking.id]?.message && <div className="col-span-full">{rowFeedback(booking.id)}</div>}
                {booking.openingIssue && <p className="col-span-full text-sm text-amber-800">{booking.openingIssue}</p>}
                {booking.termClosedBeforeCutoff > 0 && <p className="col-span-full text-sm text-earth-600">切點前已處理 {booking.termClosedBeforeCutoff} 堂，僅保留期初進度</p>}
                {booking.bookingKind !== "TRIAL" && (booking.termLessons.length > 0 || booking.termPrivateLeaves.length > 0) && (<>
                  {expandedLessonIds.includes(booking.id) && <div id={`lesson-history-${booking.id}`} className="col-span-full text-sm text-earth-700">
                  {!!(booking.termLeaveCount || booking.termNoShowCount) && <p>此方案請假 {booking.termLeaveCount ?? 0}・曠課 {booking.termNoShowCount ?? 0}</p>}
                  {booking.openingImported && <p>原第 {booking.termNumber} 期第 {booking.termIndex}/{booking.termCount} 堂</p>}
                  {booking.openingTuition && <p>期初已收 NT$ {booking.openingTuition.paid.toLocaleString()}・非本期收款</p>}
                  {booking.unit === "SESSION" && booking.expiresAt && <p className="mb-2 text-earth-600">方案：{booking.planName} · 尚未安排 {booking.available} 堂 · 期限 {booking.activationExpiryLabel ?? toLocalDateStr(new Date(booking.expiresAt))}</p>}
                  <div className="flex flex-wrap gap-1.5 pb-2">
                    {booking.termLessons.map((lesson, index) => <span key={index} className="rounded-md bg-earth-50 px-2 py-1">{lesson.ordinal ?? (booking.openingImported ? "待核對" : index+1)}. {toLocalDateStr(new Date(lesson.date))} {lesson.status === "待上課" && toLocalDateStr(new Date(lesson.date)) === toLocalDateStr() ? "今天" : lesson.status}</span>)}
                     {remainingTermOrdinals(booking).map(ordinal => <span key={`upcoming-${ordinal}`} className="rounded-md bg-earth-50 px-2 py-1 text-earth-500">{ordinal}. 尚未排課</span>)}
                    {booking.termPrivateLeaves.map((date, index) => <span key={`leave-${index}`} className="rounded-md bg-violet-50 px-2 py-1 text-violet-800">{toLocalDateStr(new Date(date))} 請假・不扣堂</span>)}
                    {booking.termMakeups?.map((item,index)=><span key={`makeup-${index}`} className="rounded-md bg-primary-50 px-2 py-1 text-primary-800">{toLocalDateStr(new Date(item.originalDate))} 請假 → {toLocalDateStr(new Date(item.date))} {item.status}</span>)}
                  </div>
                  {booking.nextPaidLessons !== null && <p>下期已繳 {booking.nextPaidLessons} 堂</p>}
                  <TermPaymentHistory booking={booking} />
                  </div>}
                </>)}
              </li>)}
              {!searchedRows.length && <li className="p-8 text-center text-sm text-earth-500">{rosterFiltered ? "目前條件沒有符合的學員" : "尚未加入學員"}</li>}
            </ul>
          </section>

        </div>
      ) : <CourseRosterList showPlanDetails={sportsNative&&!source} separateIdentity={compactSingle} disabled={sourceReadFailed} labels={source?{identity:"顧客／電話",owner:source.labels.owner??"技師／位置",cost:"本次使用",balance:"可用次數",balanceDescription:"方案剩餘次數扣除所有已預約保留次數",scroll:"預約名單捲動區"}:sportsNative?{cost:"本次",balance:"方案／剩餘",balanceDescription:"目前方案未扣用的餘額；可用額度另扣除已預約保留，點名時重新核對。"}:{balanceDescription:postClassBalanceDescription}} empty={rosterFiltered ? "目前條件沒有符合的學員" : "尚未加入學員"} footer={!sportsNative&&activeRows.length>0?<p className="px-3 py-1 text-sm text-earth-500">○ 待點名　✓ 出席　課後剩餘＝本方案本堂扣點後餘額；標示「目前」者尚未扣本堂</p>:undefined} rows={searchedRows.map((booking):CourseRosterDisplayRow=>{
        const leave=["STUDENT_LEAVE","GROUP_LEAVE_FORFEITED"].includes(booking.absenceKind??"");
        const deducted=(booking.absenceKind==="GROUP_LEAVE_FORFEITED"||booking.leaveDeductsWithMakeup)||booking.status==="NO_SHOW";
        const label=booking.absenceKind==="TEACHER_ABSENT"?"本堂免扣":booking.status==="ATTENDED"?"已出席":leave?((booking.absenceKind==="GROUP_LEAVE_FORFEITED"||booking.leaveDeductsWithMakeup)?"缺席・扣堂":"缺席・不扣堂"):booking.status==="NO_SHOW"?(booking.bookingKind==="TRIAL"?"缺席":"缺席・扣堂"):booking.status==="CANCELLED"?"已取消":"待點名";
        const classCost=roster.filter(row=>row.cardId&&row.cardId===booking.cardId&&row.status==="RESERVED").reduce((sum,row)=>sum+row.pointCost,0);
        const after=booking.cardRemaining==null?null:booking.cardRemaining-classCost;
        return {id:booking.id,name:booking.customerName,phone:booking.customerPhone,owner:booking.assignedCoachName||"",status:label,mark:booking.status==="ATTENDED"?'attended':deducted?'deducted':leave?'leave':booking.status==="CANCELLED"?'cancelled':'pending',statusTitle:booking.status==="RESERVED"?"標記出席":"更正點名",statusDisabled:!canEdit||rowPending(booking.id)||teacherAbsent||(booking.status==="CANCELLED"&&!leave),onStatus:event=>booking.status==="RESERVED"?run(()=>updateCourseBookingStatus({returnRoster:!source,bookingId:booking.id,status:"ATTENDED"}),`已將 ${booking.customerName} 標記出席`,{bookingId:booking.id,status:"ATTENDED"}):toggleRosterMenu(event.currentTarget,booking.id,sportsNative?"status":"more"),onPreload:()=>source?.onPreload?.(booking),onOpen:()=>source?.onOpen?source.onOpen(booking):setInfoBookingId(booking.id),
          ...(batchMode&&(source?!!source.batchAction:canEdit)&&booking.status!=="CANCELLED"?{selected:selected.includes(booking.id),selectionDisabled:bulkPending||!selectableRows.some(row=>row.id===booking.id),onSelect:(checked:boolean)=>setSelected(old=>checked?[...old,booking.id]:old.filter(id=>id!==booking.id))}:{}),
          context:<CourseBookingContextIndicator name={booking.customerName} shared={sharedCardState!=="HIDDEN"&&booking.sharedCard} proxy={!!booking.operatorCustomerId&&booking.operatorCustomerId!==booking.customerId&&!booking.companionIndex} onOpen={()=>setInfoBookingId(booking.id)}/>,badge:trialBadge(booking),feedback:rowFeedback(booking.id),cost:<span title={booking.bookingKind==="UNPAID"&&rosterLessonCost(booking)==="—"?"點名時依實際使用方案計算":undefined}>{rosterLessonCost(booking)}</span>,
          balance:sportsNative&&!source?<RosterPlanSummary booking={booking} onPreload={()=>{if(booking.customerId)rosterCustomerReader.prefetch(JSON.stringify([booking.customerId,booking.cardId]));}} onOpen={()=>{if(booking.customerId)setStudentPanel({id:booking.customerId,name:booking.customerName,phone:booking.customerPhone,...(booking.cardId?{cardId:booking.cardId}:{})});}}/>:(sportsNative||!!booking.sportsBalance)&&booking.bookingKind!=="TRIAL"&&booking.bookingKind!=="TEACHER_MAKEUP"?<ItemBalanceSummary current={!source&&!sportsNative&&booking.status==="RESERVED"} balance={booking.sportsBalance}/>:after==null?"":after<0?"不足":after,
          balanceWarning:sportsNative?!(booking.sportsBalance?.byUnit??(booking.sportsBalance?[booking.sportsBalance]:[])).some(balance=>balance.available>=balance.cost):after!=null&&after<=0,
          reminders:<SportsRosterReminders quietEmpty={!source&&sportsNative} customerId={booking.customerId??undefined} name={booking.customerName} serviceNote={booking.serviceNote} notes={booking.notes} canEdit={canEdit} canEditNote={canEdit&&booking.status!=="CANCELLED"} onOpen={()=>setInfoBookingId(booking.id)} inlineNote={inlineBookingNote(booking.id)}/>,...((source?source.actions(booking).length>0:canEdit)?{onMore:(event)=>toggleRosterMenu(event.currentTarget,booking.id),moreOpen:openActionMenu?.bookingId===booking.id}:{}),...(source?.row?.(booking)??{}),...(source?{statusDisabled:!canEdit||rowPending(booking.id)||source.row?.(booking).statusDisabled||(!source.statusMenu&&booking.status!=="RESERVED"),...(source.statusMenu?{onStatus:(event)=>source.statusActions&&booking.status==="RESERVED"?source.row?.(booking).onStatus?.(event):toggleRosterMenu(event.currentTarget,booking.id,"status")}:{})}: {})};
      })}/>}




      {infoBookingId && (()=>{const booking=roster.find(row=>row.id===infoBookingId);if(!booking)return null;
        if(infoView === "history") return <ModalPanel open onClose={()=>setInfoBookingId(null)} labelledById="course-roster-history-title" width={512}>
          <header className="flex items-center justify-between gap-3 border-b border-earth-100 px-4 py-2">
            <h3 id="course-roster-history-title" className="min-w-0 break-words font-semibold">{booking.customerName} · 預約紀錄</h3>
            <div className="flex gap-2"><button type="button" className={reminderButton} onClick={()=>setInfoView("notes")}>返回詳情</button><button type="button" className={reminderButton} onClick={()=>setInfoBookingId(null)}>關閉</button></div>
          </header>
          <div className="min-h-0 space-y-4 overflow-y-auto p-4 text-sm">
            <section><h4 className="text-earth-500">本次預約</h4><p>{session && formatTWDateTime(new Date(session.startsAt))} · {courseName}</p><p>{booking.bookingSource}{booking.operatorName && ` · ${booking.operatorName}`}</p>{booking.createdAt && <p>建立：{formatTWDateTime(new Date(booking.createdAt))}</p>}<p>{booking.status === "ATTENDED" ? "已出席" : booking.status === "NO_SHOW" ? "曠課" : booking.absenceKind === "STUDENT_LEAVE" ? "請假・不扣堂" : booking.absenceKind === "GROUP_LEAVE_FORFEITED" ? "請假・扣堂" : booking.status === "CANCELLED" ? "已取消" : "待上課"}</p></section>
            <section><h4 className="text-earth-500">使用方案</h4><p className="break-words">{booking.planName}</p>{booking.termCount > 0 && <p>{booking.bonusPeriod ? "贈課第" : "本期第"} {booking.termIndex}/{booking.termCount} 堂</p>}{booking.expiresAt && <p>期限：{toLocalDateStr(new Date(booking.expiresAt))}</p>}</section>
            <section><h4 className="text-earth-500">本期上課紀錄</h4>
              {booking.termLessons.length ? <ol className="space-y-1">{booking.termLessons.map((lesson,index)=><li key={`${lesson.date}-${index}`}>{index+1}. {toLocalDateStr(new Date(lesson.date))} · {lesson.status}</li>)}</ol> : <p>尚無本期上課日期</p>}
              {booking.termPrivateLeaves.map((date,index)=><p key={`leave-${index}`}>{toLocalDateStr(new Date(date))} · 請假・不扣堂</p>)}
              {booking.termMakeups?.map((item,index)=><p key={`makeup-${index}`}>{toLocalDateStr(new Date(item.originalDate))} 請假 → {toLocalDateStr(new Date(item.date))} · {item.status}</p>)}
            </section>
            <section><h4 className="text-earth-500">付款與下期紀錄</h4>{booking.termPayment || booking.nextTerm ? <TermPaymentHistory booking={booking}/> : <p>尚無本期／下期付款紀錄</p>}</section>
          </div>
        </ModalPanel>;
        const payment = booking.trialPayments.find(item => item.status === "SUCCESS");
        const note = inlineBookingNote(booking.id);
        return <SettingsPanelContext.Provider value={infoGuard.context}><ModalPanel open onClose={() => { if (infoGuard.allowLeave()) { setPaymentBooking(null); setInfoBookingId(null); } }} labelledById="course-roster-info-title" width={640}>
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-earth-100 px-4 py-2"><h3 id="course-roster-info-title" className="min-w-0 break-words font-semibold">{booking.customerName} · 預約詳情</h3><button type="button" className={reminderButton} onClick={() => { if (infoGuard.allowLeave()) { setPaymentBooking(null); setInfoBookingId(null); } }}>關閉</button></header>
          {payBooking?.id === booking.id && paymentSettings && !correctPayment ? <CollectTrialModal embedded key={booking.id} open onClose={() => setPaymentBooking(null)} bookingId={booking.id} customerName={booking.customerName} dateLabel={session ? formatTWDateTime(new Date(session.startsAt)) : ""} expectedAmount={booking.trialPrice} people={1} attendedPeople={null} settings={paymentSettings} courseMode saveAction={data => collectCourseTrial({ ...data, requestKey })} onCollected={() => { setPaymentBooking(null); void load(); router.refresh(); }}/> : <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><CustomerPhoneLink phone={booking.customerPhone}/><span>{booking.service?`${formatTWDateTime(new Date(booking.service.startsAt))}–${formatTWDateTime(new Date(booking.service.endsAt)).split(" ").at(-1)} · ${booking.service.serviceName}`:<>{session && formatTWDateTime(new Date(session.startsAt))}{courseName && ` · ${courseName}`}</>}</span></div>
            {booking.customerId && <CustomerLabels customerId={booking.customerId} readOnly={!canEdit}/>}
            {booking.serviceNote?.trim() && <section className="border-t border-earth-100 py-2"><h4 className="font-semibold">店內備註</h4><p className="whitespace-pre-wrap break-words">{booking.serviceNote}</p></section>}
            <section className="border-t border-earth-100 py-2"><h4 className="font-semibold">本次使用</h4><p className="break-words">{source?booking.planName:booking.bookingKind === "TRIAL" ? "體驗" : booking.planName}</p>
              {booking.termCount > 0 && <p>{booking.bonusPeriod ? "贈課第" : "本期第"} {booking.termIndex}/{booking.termCount} 堂{(booking.nextPaidLessons ?? 0) > 0 && ` · 下期已繳 ${booking.nextPaidLessons} 堂`}</p>}
              {booking.expiresAt && <p className="text-earth-600">期限：{toLocalDateStr(new Date(booking.expiresAt))}</p>}
              {booking.sharedCard && <p className="text-earth-600">共卡：與授權成員共用餘額</p>}
              {!source&&booking.bookingKind === "TRIAL" && <div className="flex min-h-11 flex-wrap items-center justify-between gap-2"><span>{payment ? `已收 NT$ ${payment.amount.toLocaleString("zh-TW")}` : booking.trialPrice == null ? "待收款" : `待收 NT$ ${booking.trialPrice.toLocaleString("zh-TW")}`}</span>{!payment && trial?.canCollect && booking.status !== "CANCELLED" && <button type="button" className={primaryButton} onClick={() => { if (infoGuard.allowLeave()) { setRequestKey(crypto.randomUUID()); setCorrectPayment(false); setPaymentBooking(booking.id); } }}>收款</button>}</div>}
            </section>
            {!source&&session?.addOns&&<CourseBookingAddOns key={session.addOns.storeId+":"+session.addOns.module+":"+sessionId+":"+booking.id} {...session.addOns} bookingId={sessionId} participantId={booking.id} blocked={pending||savingBookingIds.length>0} onBusy={setAddOnsBusy} onUpdated={()=>{}}/>}
            <RetainedNoteEditor confirmDiscard={source?.confirmDiscard} quiet stateKey={`inline-roster-note:${note.scopeKey}`} title="本次備註" hint="" placeholder={source?"記錄本次服務需要留意的事項":"記錄本次上課需要留意的事項"} maxLength={note.maxLength} value={booking.notes || null} canEdit={canEdit && booking.status !== "CANCELLED"} save={note.save} onSaved={note.onSaved}/>
            <div className="flex flex-wrap gap-2 border-t border-earth-100 pt-2">{source?source.actions(booking).map(action=><button key={action.label} type="button" className={reminderButton} onClick={()=>{if(infoGuard.allowLeave()){setInfoBookingId(null);action.onSelect();}}}>{action.label}</button>):<><button type="button" className={reminderButton} onClick={() => { if (infoGuard.allowLeave()) setInfoView("history"); }}>預約紀錄</button>{payment && trial?.canCorrect && <button type="button" className={reminderButton} onClick={() => { if (infoGuard.allowLeave()) { setInfoBookingId(null); setPaymentMenu(booking.id); } }}>收款更正</button>}{canPurchase && booking.customerId && <button type="button" className={reminderButton} onClick={() => { if (infoGuard.allowLeave()) void openStudentPurchase(booking.id); }}>學員繳費</button>}</>}</div>
            {!source&&<details className="border-t border-earth-100"><summary className="min-h-11 cursor-pointer py-3 text-earth-600">預約來源</summary><p>{booking.bookingSource}{booking.operatorName && ` · ${booking.operatorName}`}</p>{booking.createdAt && <p>{formatTWDateTime(new Date(booking.createdAt))}</p>}{!!booking.operatorCustomerId && booking.operatorCustomerId !== booking.customerId && !booking.companionIndex && <p>代約：{booking.operatorName || "已授權成員"} 替 {booking.customerName} 預約</p>}</details>}
          </div>}
        </ModalPanel></SettingsPanelContext.Provider>;})()}


      {paymentMenu && (() => {
        const booking = roster.find(row => row.id === paymentMenu);
        const payment = booking?.trialPayments.find(item => item.status === "SUCCESS");
        if (!booking || !payment) return null;
        return <RightSheetLayer><div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-labelledby="roster-payment-title"><div className="w-full max-w-sm rounded-xl bg-white p-4 shadow-xl"><h3 id="roster-payment-title" className="font-semibold">{booking.customerName} 收款</h3><p className="my-3">已收 ${payment.amount}</p><div className="flex flex-wrap gap-2">{booking.status === "RESERVED" && trial?.canCorrect && <button className={button} disabled={pending} onClick={() => {setPaymentMenu(null);setRequestKey(crypto.randomUUID());setCorrectPayment(true);setPaymentBooking(booking.id);}}>更正收款</button>}{trial?.canCorrect && <button className={`${button} text-red-700`} disabled={pending} onClick={() => {const reason=window.prompt("請輸入作廢原因");if(reason?.trim()){setPaymentMenu(null);run(() => voidCourseTrialPayment({paymentId:payment.id,reason:reason.trim()}));}}}>作廢收款</button>}<button className={button} onClick={() => setPaymentMenu(null)}>關閉</button></div></div></div></RightSheetLayer>;
      })()}

      {noShowBooking && !musicLayout && (
        <RightSheetLayer><div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="course-no-show-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 id="course-no-show-title" className="text-lg font-semibold">
                  {noShowBooking.name} 未到處理
                </h3>
                <p className="mt-1 text-sm text-earth-600">
                  {noShowBooking.trial
                    ? "體驗客沒有方案額度，將只記錄未到。"
                    : "請選擇本次未到的扣堂方式。"}
                </p>
              </div>
              <button
                type="button"
                className={button}
                disabled={pending}
                onClick={() => setNoShowBooking(null)}
              >
                關閉
              </button>
            </div>
            <div className="mt-5 grid gap-3">
              {!noShowBooking.fixed&&<button
                type="button"
                className={`${button} w-full text-left`}
                disabled={pending}
                onClick={() => {
                  const booking = noShowBooking;
                  setNoShowBooking(null);
                  run(
                    () =>
                      updateCourseBookingStatus({returnRoster:!source,
                        bookingId: booking.id,
                        status: "NO_SHOW",
                        noShowChoice: "DEDUCTED",
                      }),
                    booking.trial
                      ? `已將 ${booking.name} 標記未到`
                      : `已將 ${booking.name} 標記未到並扣除本次額度`,
                    {bookingId:booking.id,status:"NO_SHOW"},
                  );
                }}
              >
                <strong className="block">
                  {noShowBooking.trial ? "標記體驗客未到" : "未到扣堂"}
                </strong>
                <span className="text-xs text-earth-600">
                  {noShowBooking.trial
                    ? "只記錄未到，不扣方案，也不發補課券。"
                    : "扣除本次方案額度，不發補課券。"}
                </span>
              </button>
              }
              {!noShowBooking.trial && !noShowBooking.term && (
                <button
                  type="button"
                  className={`${button} w-full border-primary-500 text-left`}
                  disabled={pending}
                  onClick={() => {
                    const booking = noShowBooking;
                    setNoShowBooking(null);
                    run(
                      () =>
                        updateCourseBookingStatus({returnRoster:!source,
                          bookingId: booking.id,
                          status: "NO_SHOW",
                          noShowChoice: "DEDUCTED_WITH_MAKEUP",
                        }),
                      booking.fixed?`已將 ${booking.name} 標記未到，並保留待補課`:`已將 ${booking.name} 標記未到，並發放 7 日補課券`,
                      {bookingId:booking.id,status:"NO_SHOW"},
                    );
                  }}
                >
                  <strong className="block">{noShowBooking.fixed?"未到扣堂＋保留待補課":"未到扣堂＋發補課券"}</strong>
                  <span className="text-xs text-earth-600">
                    {noShowBooking.fixed?"完成本次扣抵，缺課紀錄與補課資格於停課後仍保留。":"扣除本次方案額度，補課券 7 日內有效。"}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div></RightSheetLayer>
      )}

      {studentLeave && <RightSheetLayer><div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-label="學員請假">
        <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"><h3 className="text-lg font-semibold">記錄 {studentLeave.name} {musicLayout ? "請假" : "缺席・不扣堂"}？</h3><p className="mt-2 text-sm text-earth-600">{studentLeave.deductSeparate ? "本堂扣除一堂普通課，另給一堂補課；補課沿用原方案期限，請從有效方案選擇「補課」。" : musicLayout && classType === "GROUP" ? personnelText("團體課請假會扣一堂且不補課；保留請假日期、累計缺課，老師照原課計費。") : "保留本堂請假日期與紀錄；未扣堂，可在方案期限內另約補課，並計入累計缺課次數。"}</p><div className="mt-5 flex justify-end gap-2"><button className={button} onClick={()=>setStudentLeave(null)}>返回</button><button className={primaryButton} disabled={pending} onClick={()=>{const booking=studentLeave;setStudentLeave(null);run(()=>updateCourseBookingStatus({returnRoster:!source,bookingId:booking.id,status:"STUDENT_LEAVE"}),`已記錄 ${booking.name} 請假`,{bookingId:booking.id,status:"CANCELLED",absenceKind:!booking.deductSeparate && musicLayout && classType==="GROUP"?"GROUP_LEAVE_FORFEITED":"STUDENT_LEAVE"});}}>確認請假</button></div></div>
      </div></RightSheetLayer>}
      {teacherDialog && <RightSheetLayer><div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-label={personnelText("老師出勤紀錄")}>
        <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"><h3 className="text-lg font-semibold">{teacherDialog === "SCHEDULED" ? "恢復授課" : `記錄${personnelText(musicLayout ? personnelText("教師") : personnelText("教練"))}${teacherDialog === "NO_SHOW" ? "曠課" : "請假"}`}</h3><p className="mt-2 text-sm text-earth-600">{teacherDialog === "SCHEDULED" ? `恢復全班 ${count} 位學員為待點名，不自動重扣額度；原始操作紀錄保留。` : `影響全班 ${count} 位學員：返還本堂已扣額度、釋放預留，不計學員缺席；體驗收款保留。`}</p>{teacherDialog !== "SCHEDULED" && <textarea className={`${field} mt-3 min-h-20`} placeholder="原因（選填）" value={teacherReason} maxLength={500} onChange={event=>setTeacherReason(event.target.value)} />}<div className="mt-5 flex justify-end gap-2"><button className={button} onClick={()=>setTeacherDialog(null)}>返回</button><button className={primaryButton} disabled={pending} onClick={()=>{const status=teacherDialog;setTeacherDialog(null);run(()=>markCourseTeacherAttendance({sessionId,status,reason:teacherReason,expectedStatus:session?.teacherAttendance ?? "SCHEDULED"}),musicLayout?personnelText("教師出勤紀錄已更新"):personnelText("教練出勤紀錄已更新"),undefined,status);}}>儲存</button></div></div>
      </div></RightSheetLayer>}
      {makeupDialog && <RightSheetLayer><div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-label="安排免費補課">
        <form className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl" onSubmit={event=>{event.preventDefault();setMakeupDialog(false);run(()=>scheduleTeacherMakeup({sourceSessionId:sessionId,date:makeupDate,time:makeupTime,coachId,roomId}),"免費補課已加入課表，不計入原課程期數");}}><h3 className="text-lg font-semibold">{personnelText("老師曠課 · 安排免費補課")}</h3><p className="mt-2 text-sm text-earth-600">{personnelText("為本堂學員排一堂免費課；原課期數不會增加。預設沿用原老師與教室。")}</p><label className="mt-4 block text-sm">補課日期<input className={`${field} mt-1`} type="date" required value={makeupDate} onChange={event=>setMakeupDate(event.target.value)} /></label><label className="mt-3 block text-sm">開始時間<input className={`${field} mt-1`} type="time" required step="1800" value={makeupTime} onChange={event=>setMakeupTime(event.target.value)} /></label><div className="mt-5 flex justify-end gap-2"><button type="button" className={button} onClick={()=>setMakeupDialog(false)}>取消</button><button type="submit" className={primaryButton} disabled={pending || !makeupDate || !coachId || !roomId}>加入課表</button></div></form>
      </div></RightSheetLayer>}
      {cancelBooking && (
        <RightSheetLayer><div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="course-cancel-booking-title"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
            <h3 id="course-cancel-booking-title" className="text-lg font-semibold">
              取消 {cancelBooking.name} 的預約？
            </h3>
            <p className="mt-2 text-sm text-earth-600">
              僅取消本堂預約。{cancelBooking.status === "CANCELLED" ? "清除本堂請假紀錄。" : "釋放本堂名額。"}返還或釋放 {cancelBooking.refund} {cancelBooking.unit}，體驗收款保持原紀錄。
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                className={button}
                disabled={pending}
                onClick={() => setCancelBooking(null)}
              >
                返回
              </button>
              <button
                type="button"
                className={primaryButton}
                disabled={pending}
                onClick={() => {
                  const booking = cancelBooking;
                  setCancelBooking(null);
                  run(
                    () =>
                      updateCourseBookingStatus({returnRoster:!source,
                        bookingId: booking.id,
                        status: "CANCELLED",
                        expectedStatus: booking.status,
                      }),
                    `已取消 ${booking.name} 的預約，並釋放名額與方案額度`,
                    {bookingId:booking.id,status:"CANCELLED"},
                  );
                }}
              >
                確認取消並退還名額
              </button>
            </div>
          </div>
        </div></RightSheetLayer>
      )}

      {editingNote && <ModalPanel open onClose={() => {if(!noteCloseBlocked)setEditingNote(null);}} labelledById={noteEditorTitleId} width={512}>
        <form className="min-h-0 w-full overflow-y-auto p-5" onSubmit={(event)=>{event.preventDefault();const target=editingNote;
          if(musicLayout&&target.bookingId){
            if(noteWritePending.current)return;
            noteWritePending.current=true;
            setNoteError("");
            const note=inlineBookingNote(target.bookingId);
            start(async()=>{
              try{
                const result=await note.save(noteDraft,target.value);
                if(activeNoteEditor.current!==target)return;
                if(!result.success){setNoteError(result.error??"備註尚未儲存");return;}
                setEditingNote(null);setMessage("備註已儲存");
              }catch{if(activeNoteEditor.current===target)setNoteError("連線失敗，輸入已保留");}
              finally{noteWritePending.current=false;}
            });
            return;
          }
          if(sportsNative){setNoteError("");start(async()=>{++readVersion.current;setMessage("儲存中…");try{const result=await (source?.note??saveCourseRosterNote)({sessionId,bookingId:target.bookingId,note:noteDraft,expectedNote:target.value});if(!result.success){setNoteError(result.error??"備註尚未儲存");setMessage(result.error??"備註尚未儲存");return;}onSnapshotInvalidated?.();if(target.bookingId)setRoster(rows=>rows.map(row=>row.id===target.bookingId?{...row,notes:noteDraft}:row));else setSession(old=>old?{...old,teacherNote:noteDraft}:old);setEditingNote(null);setMessage("備註已儲存，課表同步中…");try{const synced=await onCommitted?.();setMessage(synced===false||synced===null?"備註已儲存，課表同步未完成，請重新讀取":"備註已儲存");}catch{setMessage("備註已儲存，課表同步未完成，請重新讀取");}}catch{setNoteError("連線失敗，輸入已保留");setMessage("連線失敗，輸入已保留");}});return;}
          if(musicLayout&&!source&&view==="roster"&&!target.bookingId){
            const lease=beginTeacherNoteSnapshot?.(sessionId);
            if(lease){saveMusicTeacherNote(noteDraft,target.value,lease);return;}
          }
          run(()=>{
          if(target.bookingId) {
            // A newer save through the existing details editor also supersedes
            // delayed inline responses for this booking; teacher notes are separate.
            const generations=noteScope.current.saveGenerations;
            generations.set(target.bookingId,(generations.get(target.bookingId)??0)+1);
          }
          return saveCourseRosterNote({sessionId,bookingId:target.bookingId,note:noteDraft,expectedNote:target.value});
        },"備註已儲存");setEditingNote(null);}}>
          {noteError&&<p role="alert" className="mb-2 text-red-700">{noteError}</p>}
          <h3 id={noteEditorTitleId} className="text-lg font-semibold">{editingNote.name} · {editingNote.bookingId ? "本次備註" : personnelText("教師備註")}</h3>
          <textarea className={`${field} mt-3 min-h-28`} value={noteDraft} maxLength={1000} onChange={(event)=>setNoteDraft(event.target.value)} placeholder="記錄本次上課需要留意的事項" />
          <div className="mt-4 flex justify-end gap-2"><button type="button" disabled={!!noteCloseBlocked} className={reminderButton} onClick={()=>setEditingNote(null)}>取消</button><button type="submit" className={primaryButton.replace("min-h-10", "min-h-11")} disabled={pending}>儲存</button></div>
        </form>
      </ModalPanel>}
      {purchaseFor && <ModalPanel open pending={purchasePending} width={1100} labelledById="course-roster-purchase-title" onClose={()=>{++purchaseRead.current;setPurchaseFor(null);setPurchaseOptions(null);setPurchaseError("");}}>
        <div className="@container/member flex max-h-[calc(100dvh-3rem)] min-h-0 w-full flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-earth-200 p-3"><div><h3 id="course-roster-purchase-title" className="font-semibold">學員繳費 · {purchaseOptions?.customerName ?? roster.find((row) => row.id === purchaseFor)?.customerName}</h3></div><button type="button" className={button} disabled={purchasePending} onClick={() => {++purchaseRead.current;setPurchaseFor(null);setPurchaseOptions(null);setPurchaseError("");}}>關閉</button></div>
          <div className="min-h-0 overflow-y-auto p-4">
            {purchaseError && <p role="alert" className="mb-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{purchaseError}</p>}
            <CoursePurchaseRecoveryNotice recovery={purchaseRecovery} disabled={purchasePending} onCommitted={()=>{onSnapshotInvalidated?.();onCommitted?.();setPurchasePlanId("");setPurchaseSummary({paid:null,valid:false});setPurchaseKey(crypto.randomUUID());setMessage("購買已完成，正在更新名單");void load(false).then(status=>{if(status==="loaded")setMessage("購買已完成，名單已更新");else if(status==="failed")setMessage("購買已完成，名單同步失敗；請重新讀取名單，勿再次付款。");});}}/>
            {!purchaseOptions && !purchaseError && <p role="status">讀取購買方案中…</p>}
            {purchaseOptions && <form id="course-roster-purchase-form" className="grid min-w-0 grid-cols-1 items-start gap-3 @min-[40rem]/member:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]" onSubmit={(event) => {
              event.preventDefault();
              if (!purchaseSummary.valid || !purchasePlanId || purchasePending||purchaseLock.current||purchaseRecovery.blocked) return;
              purchaseLock.current=true;
              const purchaseScope=operationScope.current;
              const fields = new FormData(event.currentTarget);
              setPurchasePending(true);
              setPurchaseError("");
              void purchaseRecovery.submit({
                planId: purchasePlanId,
                customerId: purchaseOptions.customerId ?? "",
                expiresDate: purchaseOptions.music?"2099-12-31":String(fields.get("expiresDate")),
                musicPurchaseTerms:purchaseOptions.music?Number(fields.get("musicPurchaseTerms")??1):undefined,
                      musicReceived:fields.get("musicReceivedResolved")!==null?Number(fields.get("musicReceivedResolved")):undefined,
                      musicPaymentDate:fields.get("musicPaymentDate")?String(fields.get("musicPaymentDate")):undefined,
                      musicDiscountTeacherFee:fields.get("musicDiscountTeacherFee")!==null?fields.get("musicDiscountTeacherFee")==="true":undefined,
                      musicValidityDays:fields.get("musicValidityDays")?Number(fields.get("musicValidityDays")):undefined,
                      musicManualBonus:purchaseOptions.music?Number(fields.get("musicManualBonus")??0):undefined,
                musicJoinSessionId:String(fields.get("musicJoinSessionId")??"")||undefined,
                expectedListPrice: Number(fields.get("expectedListPrice")),
                expectedStoreCost: Number(fields.get("expectedStoreCost")),
                revenueStaffId: purchaseOptions.music?"":purchaseRevenueStaffId,
                discountKind: fields.get("discountKind"),
                discountValue: Number(fields.get("discountValue")),
                paymentMethod: fields.get("paymentMethod"),
                transferLastFour: String(fields.get("transferLastFour") ?? ""),
                requestKey: purchaseKey,
                bookingId:purchaseFor,
              }, prepared => musicCheckoutTransport("purchase", prepared, assignCoursePointCard)).then(async (result) => {
                if(result.discarded||purchaseScope!==operationScope.current||!rosterMounted.current)return;
                if (!result.success) { setPurchaseError(result.error??"購課未完成"); return; }
                if(!purchaseRecovery.enabled){setPurchaseFor(null);setPurchaseOptions(null);}
                setMessage(`${purchaseOptions.customerName} 的購買及收款已登記`);
                if(result.rosterSnapshot?.sessionId===sessionId){
                  ++readVersion.current;
                  const current=result.rosterSnapshot.data;
                  setRoster(current.roster);setWaitlist(current.waitlist??[]);
                  setSharedCardState(current.sharedCardState??"ENABLED");setLoaded(true);
                  setSession(old=>old?{...old,teacherNote:current.teacherNote,teacherAttendance:current.teacherAttendance,teacherAttendanceReason:current.teacherAttendanceReason,waitlistStopMinutes:current.waitlistStopMinutes}:old);
                  return;
                }
                const refreshed=await load(false);
                if(refreshed==="failed")setMessage("購買及收款已完成，名單同步失敗；請重新讀取名單，勿再次付款。");
              }).catch(() => {if(purchaseScope===operationScope.current&&rosterMounted.current)setPurchaseError(CHECKOUT_OUTCOME_UNCONFIRMED);}).finally(() => {purchaseLock.current=false;if(purchaseScope===operationScope.current&&rosterMounted.current)setPurchasePending(false);});
            }}>
              {purchaseOptions.plans.length ? <>
              <label className="block text-sm font-medium">課程方案<select className={field} value={purchasePlanId} onChange={event=>{setPurchasePlanId(event.target.value);setPurchaseSummary({paid:null,valid:false});}}>{purchaseOptions.plans.map(option=><option key={option.id} value={option.id}>{option.name} · {option.points} {option.unit==="POINT"?"點":"堂"}</option>)}</select></label>
              {purchaseOptions.profitEnabled&&!purchaseOptions.music&&<label className="block text-sm font-medium">所屬店長<CourseOptionSelect label="所屬店長" name="revenueStaffId" required={purchaseSummary.paid!==null&&purchaseSummary.paid>(purchaseOptions.plans.find(plan=>plan.id===purchasePlanId)?.storeCost??0)} placeholder="請選擇所屬店長" value={purchaseRevenueStaffId} onChange={setPurchaseRevenueStaffId} options={(purchaseOptions.revenueStaffOptions??[]).map(staff=>({id:staff.id,label:staff.displayName}))}/></label>}
              {purchaseOptions.plans.filter(plan=>plan.id===purchasePlanId).map(plan=>purchaseOptions.music?<MusicAssignmentPayment key={plan.id} plan={plan} canDiscount={purchaseOptions.canDiscount} onSummary={setPurchaseSummary}/>:<div key={plan.id} className="min-w-0 space-y-3"><label>有效期限<input name="expiresDate" required type="date" className={field} defaultValue={addTaiwanDuration(toLocalDateStr(),plan.validDays,"DAY")}/></label><CourseAssignmentPayment price={plan.price} storeCost={plan.storeCost??0} profitEnabled={purchaseOptions.profitEnabled??false} showAllocation={purchaseOptions.profitEnabled} canDiscount={purchaseOptions.canDiscount} onSummary={setPurchaseSummary}/></div>)}
              </>:<p className="text-sm text-earth-600">此項目尚未建立可購買方案。</p>}
            </form>}
          </div>
          {purchaseOptions?.plans.length ? <div className="flex justify-end border-t border-earth-200 p-4"><button className={primaryButton} type="submit" form="course-roster-purchase-form" disabled={purchasePending || purchaseRecovery.blocked || !purchasePlanId || !purchaseSummary.valid}>{purchasePending ? "處理中…" : "確認購課與本次收款"}</button></div> : null}
        </div>
      </ModalPanel>}
      {payBooking && payBooking.id !== infoBookingId && paymentSettings && !correctPayment && (
        <CollectTrialModal
          key={payBooking.id}
          open
          onClose={() => setPaymentBooking(null)}
          bookingId={payBooking.id}
          customerName={payBooking.customerName}
          dateLabel={session ? formatTWDateTime(new Date(session.startsAt)) : ""}
          expectedAmount={payBooking.trialPrice}
          people={1}
          attendedPeople={null}
          settings={paymentSettings}
          courseMode
          saveAction={(data) => collectCourseTrial({ ...data, requestKey })}
          onCollected={() => {
            notifyRosterChanged();
            setPaymentBooking(null);
            void load();
            if(!isMusicPreviewPage())router.refresh();
          }}
        />
      )}
      {payBooking && paymentSettings && correctPayment && receipt && (
        <CorrectTrialCollectionModal
          key={receipt.id}
          open
          onClose={() => setPaymentBooking(null)}
          bookingId={payBooking.id}
          originalTransactionId={receipt.id}
          customerName={payBooking.customerName}
          dateLabel={session ? formatTWDateTime(new Date(session.startsAt)) : ""}
          originalAmount={receipt.amount}
          originalMethod={receipt.paymentMethod}
          originalDate={formatTWDateTime(new Date(receipt.createdAt))}
          people={1}
          attendedPeople={null}
          settings={paymentSettings}
          saveAction={(data) =>
            collectCourseTrial({
              ...data,
              originalPaymentId: data.originalTransactionId,
              requestKey,
            })
          }
          onCorrected={() => {
            notifyRosterChanged();
            setPaymentBooking(null);
            void load();
            if(!isMusicPreviewPage())router.refresh();
          }}
        />
      )}

      {companionEditor && (!companionEditor.add || sharedCardState === "ENABLED") && <CourseCompanionEditor {...companionEditor} onClose={() => setCompanionEditor(null)} onSaved={() => {notifyRosterChanged();void load(); router.refresh();}} />}
      {openActionMenu && typeof document !== "undefined" && createPortal(<>
        <div data-roster-action-menu className="fixed z-[141] flex max-h-[calc(100dvh-1rem)] w-48 flex-col gap-1 overflow-y-auto overscroll-contain rounded-lg border border-earth-200 bg-white p-2 text-sm shadow-xl" role="menu" style={{ top: openActionMenu.top, left: openActionMenu.left }}>
          {actionBooking && source ? <>{!source.hideDetailAction&&<button type="button" role="menuitem" className={button} onClick={()=>{setOpenActionMenu(null);setInfoBookingId(actionBooking.id);}}>預約詳情</button>}{(openActionMenu.kind==="status"&&source.statusActions?source.statusActions(actionBooking):source.actions(actionBooking)).map(action=><button key={action.label} type="button" role="menuitem" className={`${button} ${action.danger?"text-red-700":""}`} disabled={sourceReadFailed||rowPending(actionBooking.id)} onClick={()=>{setOpenActionMenu(null);action.onSelect();}}>{action.label}</button>)}</> : actionBooking && sportsNative ? <>
            {openActionMenu.kind==="status" ? <>
              <button type="button" role="menuitem" className={button} disabled={!canEdit||teacherAbsent||rowPending(actionBooking.id)||actionBooking.status==="RESERVED"} onClick={()=>{setOpenActionMenu(null);run(()=>updateCourseRosterBatch({returnRoster:!source,sessionId,target:"RESERVED",bookings:[{id:actionBooking.id,status:actionBooking.status}]}),`已恢復 ${actionBooking.customerName} 待點名`,{bookingId:actionBooking.id,status:"RESERVED"});}}>恢復狀態</button>
              <button type="button" role="menuitem" className={button} disabled={!canEdit||teacherAbsent||rowPending(actionBooking.id)||actionBooking.status==="CANCELLED"} onClick={()=>{setOpenActionMenu(null);run(()=>updateCourseBookingStatus({returnRoster:!source,bookingId:actionBooking.id,status:"STUDENT_LEAVE",expectedStatus:actionBooking.status}),`已更正 ${actionBooking.customerName} 未出席不扣堂`,{bookingId:actionBooking.id,status:"CANCELLED",absenceKind:"STUDENT_LEAVE"});}}>未出席不扣堂</button>
              <button type="button" role="menuitem" className={button} disabled={!canEdit||teacherAbsent||rowPending(actionBooking.id)||actionBooking.status==="CANCELLED"||actionBooking.status==="NO_SHOW"} onClick={()=>{setOpenActionMenu(null);run(()=>updateCourseBookingStatus({returnRoster:!source,bookingId:actionBooking.id,status:"NO_SHOW",expectedStatus:actionBooking.status}),`已更正 ${actionBooking.customerName} 未出席扣堂`,{bookingId:actionBooking.id,status:"NO_SHOW"});}}>未出席扣堂</button>
            </> : <>
              {actionBooking.customerId&&<button type="button" onPointerEnter={()=>actionBooking.customerId&&prefetchRosterCustomer(actionBooking.customerId)} onFocus={()=>actionBooking.customerId&&prefetchRosterCustomer(actionBooking.customerId)} onTouchStart={()=>actionBooking.customerId&&prefetchRosterCustomer(actionBooking.customerId)} role="menuitem" className={`${button} flex items-center justify-center`} onClick={()=>{setOpenActionMenu(null);setStudentPanel({id:actionBooking.customerId!,name:actionBooking.customerName,phone:actionBooking.customerPhone});}}>學員資料</button>}
              {canPurchase&&actionBooking.customerId&&<button type="button" role="menuitem" className={`${button} flex items-center justify-center`} disabled={purchasePending||rowPending(actionBooking.id)} onClick={()=>{setOpenActionMenu(null);if(actionBooking.bookingKind==="TRIAL")setPaymentBooking(actionBooking.id);else void openStudentPurchase(actionBooking.id);}}>學員繳費</button>}
              {canEdit&&!teacherAbsent&&<button type="button" role="menuitem" className={`${button} text-red-700`} disabled={rowPending(actionBooking.id)} onClick={()=>{setOpenActionMenu(null);setCancelBooking({id:actionBooking.id,name:actionBooking.customerName,status:actionBooking.status as "RESERVED"|"ATTENDED"|"NO_SHOW"|"CANCELLED",refund:actionBooking.pointCost,unit:actionBooking.unit==="SESSION"?"堂":"點"});}}>取消本堂</button>}
              {canEdit&&actionBooking.customerId&&!actionBooking.companionIndex&&actionBooking.bookingKind!=="TRIAL"&&<button type="button" role="menuitem" className={`${button} text-red-700`} disabled={rowPending(actionBooking.id)} onClick={()=>{setOpenActionMenu(null);void openFutureStop(actionBooking.id,actionBooking.customerName);}}>取消後續課程</button>}
            </>}
          </> : actionBooking && musicLayout ? <>
            {openActionMenu.attendance ? <>
              {([ ["RESERVED", "恢復原狀態"], ["WAIVED", "請假"], ["NO_SHOW", "曠課"] ] as const).map(([target,label])=><button key={target} type="button" role="menuitem" className={button} disabled={!canEdit || teacherAbsent || rowPending(actionBooking.id)} onClick={()=>{setOpenActionMenu(null);run(()=>correctMusicRosterAttendance({returnRoster:!source,bookingId:actionBooking.id,expectedStatus:actionBooking.status,target}),`已更新 ${actionBooking.customerName}：${label}`,{bookingId:actionBooking.id,status:target==="WAIVED"?"CANCELLED":target,absenceKind:target==="WAIVED"?"STUDENT_LEAVE":null});}}>{label}</button>)}
            </> : <>
              {actionBooking.customerId && <button type="button" onPointerEnter={()=>actionBooking.customerId&&prefetchRosterCustomer(actionBooking.customerId)} onFocus={()=>actionBooking.customerId&&prefetchRosterCustomer(actionBooking.customerId)} onTouchStart={()=>actionBooking.customerId&&prefetchRosterCustomer(actionBooking.customerId)} role="menuitem" className={`${button} flex items-center`} onClick={()=>{setOpenActionMenu(null);setStudentPanel({id:actionBooking.customerId!,name:actionBooking.customerName,phone:actionBooking.customerPhone});}}>學員資料</button>}
              {canPurchase && actionBooking.customerId && actionBooking.bookingKind!=="TRIAL" && <button type="button" role="menuitem" className={button} disabled={purchasePending} onClick={()=>{setOpenActionMenu(null);void openStudentPurchase(actionBooking.id);}}>學員繳費</button>}
              {canEdit && !teacherAbsent && <button type="button" role="menuitem" className={`${button} text-red-700`} disabled={rowPending(actionBooking.id)} onClick={()=>{setOpenActionMenu(null);setCancelBooking({id:actionBooking.id,name:actionBooking.customerName,status:actionBooking.status as "RESERVED"|"ATTENDED"|"NO_SHOW"|"CANCELLED",refund:actionBooking.pointCost,unit:actionBooking.unit==="SESSION"?"堂":"點"});}}>取消本堂</button>}
              {canEdit && actionBooking.customerId && !actionBooking.companionIndex && actionBooking.bookingKind!=="TRIAL" && <button type="button" role="menuitem" className={`${button} text-red-700`} disabled={rowPending(actionBooking.id)} onClick={()=>{setOpenActionMenu(null);void openFutureStop(actionBooking.id,actionBooking.customerName);}}>取消後續課程</button>}
            </>}
          </> : actionBooking ? <>
            {canEdit && !musicLayout && actionBooking.status !== "CANCELLED" && (actionBooking.companionIndex || (canCreate && sharedCardState === "ENABLED" && actionBooking.canAddCompanion)) && <button type="button" role="menuitem" className={button} disabled={rowPending(actionBooking.id)} onClick={() => {setOpenActionMenu(null); setCompanionEditor({bookingId: actionBooking.id, add: !actionBooking.companionIndex});}}>{actionBooking.companionIndex ? "變更使用方式" : "新增同行"}</button>}
            {canEdit && !musicLayout && !teacherAbsent && actionBooking.status === "RESERVED" && <><button type="button" role="menuitem" className={button} disabled={rowPending(actionBooking.id)} onClick={() => {setOpenActionMenu(null);setNoShowBooking({id:actionBooking.id,name:actionBooking.customerName,trial:actionBooking.bookingKind === "TRIAL",term:actionBooking.termCount > 0,fixed:actionBooking.sportsFixed});}}>缺席・扣堂</button><button type="button" role="menuitem" className={button} disabled={rowPending(actionBooking.id)} onClick={() => {setOpenActionMenu(null);setStudentLeave({id:actionBooking.id,name:actionBooking.customerName,deductSeparate:actionBooking.leaveDeductsWithMakeup});}}>缺席・不扣堂</button></>}
            {canEdit && !musicLayout && !teacherAbsent && (actionBooking.status === "ATTENDED" || actionBooking.status === "NO_SHOW" || ["STUDENT_LEAVE","GROUP_LEAVE_FORFEITED"].includes(actionBooking.absenceKind ?? "")) && <button type="button" role="menuitem" className={button} disabled={rowPending(actionBooking.id)} onClick={() => {setOpenActionMenu(null);run(() => (source?.batch??updateCourseRosterBatch)({sessionId,target:"RESERVED",bookings:[{id:actionBooking.id,status:actionBooking.status}]}),`已恢復 ${actionBooking.customerName} 待點名`,{bookingId:actionBooking.id,status:"RESERVED"});}}>恢復待點名</button>}
            <button type="button" role="menuitem" className={button} onClick={()=>{setOpenActionMenu(null);setInfoBookingId(actionBooking.id);}}>標籤與備註</button>
            {actionBooking.customerId && <button type="button" onPointerEnter={()=>actionBooking.customerId&&prefetchRosterCustomer(actionBooking.customerId)} onFocus={()=>actionBooking.customerId&&prefetchRosterCustomer(actionBooking.customerId)} onTouchStart={()=>actionBooking.customerId&&prefetchRosterCustomer(actionBooking.customerId)} role="menuitem" className={`${button} flex items-center`} onClick={()=>{setOpenActionMenu(null);setStudentPanel({id:actionBooking.customerId!,name:actionBooking.customerName,phone:actionBooking.customerPhone});}}>學員資料</button>}{canEdit && <OperationHistoryButton targetType="CourseBooking" targetId={actionBooking.id} />}

            {canPurchase && actionBooking.customerId && (!musicLayout||actionBooking.bookingKind!=="TRIAL") && <button type="button" role="menuitem" className="min-h-10 rounded px-2 text-left text-primary-800 hover:bg-primary-50 disabled:opacity-50" disabled={purchasePending} onClick={() => { setOpenActionMenu(null); void openStudentPurchase(actionBooking.id); }}>學員繳費</button>}
            {canEdit && !teacherAbsent && <button type="button" role="menuitem" className="min-h-10 rounded px-2 text-left text-red-700 hover:bg-red-50" disabled={rowPending(actionBooking.id)} onClick={() => { setOpenActionMenu(null); setCancelBooking({ id: actionBooking.id, name: actionBooking.customerName, status: actionBooking.status as "RESERVED" | "ATTENDED" | "NO_SHOW" | "CANCELLED", refund: actionBooking.pointCost, unit: actionBooking.unit === "SESSION" ? "堂" : "點" }); }}>取消本堂</button>}
            {canEdit && actionBooking.customerId && !actionBooking.companionIndex && actionBooking.bookingKind !== "TRIAL" && <button type="button" role="menuitem" className="min-h-10 rounded px-2 text-left text-red-700 hover:bg-red-50" disabled={rowPending(actionBooking.id)} onClick={() => { setOpenActionMenu(null); void openFutureStop(actionBooking.id, actionBooking.customerName); }}>退出後續課程</button>}
          </> : !openActionMenu.bookingId ? <>
            <button type="button" role="menuitem" className="min-h-10 rounded px-2 text-left text-red-700 hover:bg-red-50" disabled={pending} onClick={() => { setOpenActionMenu(null); setConfirmCancel(true); }}>取消本堂</button>
            <button type="button" role="menuitem" className="min-h-10 rounded px-2 text-left text-red-700 hover:bg-red-50" disabled={pending} onClick={() => { setOpenActionMenu(null); void openFutureStop(undefined, "整班"); }}>停止後續排課</button>
          </> : null}
        </div>
      </>, document.body)}
      {canEdit && futureStopTarget && <RightSheetLayer><div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="course-future-stop-title">
        <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
          <h3 id="course-future-stop-title" className="text-lg font-semibold">{futureStopTarget.bookingId ? `${futureStopTarget.name} 停課？` : "整班停課？"}</h3>
          <label className="mt-3 block text-sm">生效日期<input type="date" aria-label="停課生效日期" className={`${field} mt-1`} value={futureEffectiveDate} onChange={event => {void openFutureStop(futureStopTarget.bookingId, futureStopTarget.name, event.target.value);}} /></label><p className="mt-1 text-xs text-earth-500">留空則停止本堂之後的已排課。</p>
          {futureStopPending && <p role="status" className="mt-3 text-sm text-earth-600">正在核對後續已排課…</p>}
          {futureStopError && <p role="alert" className="mt-3 text-sm text-red-700">{futureStopError}</p>}
          {futureStopPreview && <p className="mt-3 text-sm text-earth-700">
            {futureStopTarget.bookingId
              ? `將移除 ${futureStopTarget.name} 在此班後續 ${futureStopPreview.bookingIds.length} 堂的預約；其他學員照常上課。`
              : `將取消此班後續 ${futureStopPreview.sessionIds.length} 堂課，影響 ${futureStopPreview.bookingIds.length} 筆學員預約。`}
            已上課與本堂紀錄保留，未使用堂數保留在原方案；退款另行處理。
          </p>}
          {futureStopPreview && !(futureStopTarget.bookingId ? futureStopPreview.bookingIds.length : futureStopPreview.sessionIds.length) && <p className="mt-2 text-sm text-earth-600">目前沒有後續已排課可停止。</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className={button} disabled={pending} onClick={() => setFutureStopTarget(null)}>返回</button>
            {futureStopPreview && !!(futureStopTarget.bookingId ? futureStopPreview.bookingIds.length : futureStopPreview.sessionIds.length) && <button type="button" className={`${button} border-red-300 text-red-700`} disabled={pending} onClick={() => {
              const target = futureStopTarget;
              const preview = futureStopPreview;
              setFutureStopTarget(null);
              run(() => stopFutureCourseLessons({
                sessionId, bookingId: target.bookingId, effectiveDate: futureEffectiveDate || undefined,
                expectedSessionIds: preview.sessionIds,
                expectedBookingIds: preview.bookingIds,
              }), target.bookingId ? `已停止 ${target.name} 的後續預約` : "已停止整班後續排課");
            }}>確認停課</button>}
          </div>
        </div>
      </div></RightSheetLayer>}
      {canEdit && confirmCancel && <RightSheetLayer><div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" aria-labelledby="course-stop-title">
        <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
          <h3 id="course-stop-title" className="text-lg font-semibold">取消本堂課？</h3><p className="mt-2 text-sm text-red-700">影響全班 {activeRows.length} 人，與目前篩選條件無關。</p>
          <p className="mt-2 text-sm text-earth-600">將取消這一堂課，影響 {count} 位學員；未完成預約會釋放額度，紀錄保留。後續堂數不受影響。</p>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className={button} disabled={pending} onClick={() => setConfirmCancel(false)}>返回</button>
            <button type="button" className={`${button} border-red-300 text-red-700`} disabled={pending} onClick={() => { setConfirmCancel(false); run(() => cancelCourseSession({ sessionId, expectedBookings: roster.filter(booking => booking.status !== "CANCELLED").length }), "已取消本堂課", undefined, undefined, true); }}>確認取消本堂課</button>
          </div>
        </div>
      </div></RightSheetLayer>}

    </section>
  );
}

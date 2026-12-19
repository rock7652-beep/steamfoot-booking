import { CARE_REASON_LABELS, type CareReason } from "@/lib/customer-care-lifecycle";
import { toLocalDateStr } from "@/lib/date-utils";
import type { IndustryModuleId } from "@/lib/industry-modules";
import { getCustomerCareActivity, getCareItemState } from "@/server/queries/customer-care-activity";
import { CareWorkspace, type AiCareSummary, type CareSectionData } from "./care-workspace";
import type { CareItem } from "./care-section";

export async function CareWorkspaceServer({ dataScope, storeId, module, month, staffScope = null, sections, readOnly = false, canFollowUp = true, canBook = true, selected, careOffers, aiCare }: {
  dataScope?:string; storeId: string; module: IndustryModuleId; month: string; staffScope?: string | null; sections: CareSectionData[];
  readOnly?: boolean; canFollowUp?: boolean; canBook?: boolean; selected?: CareReason | null;
  /** E6-AI 自動關懷送出後的狀況（customerId → 狀況，只讀）。 */
  careOffers?: Record<string, NonNullable<CareItem["autoCare"]>>;
  /** 蒸足 AI 自主關懷摘要；提供時顯示三個工作區（需要處理／AI 關懷／顧客名單）。 */
  aiCare?: AiCareSummary;
}) {
  const year = Number(month.slice(0, 4));
  const { customers, latest, nextBookings, notices } = await getCustomerCareActivity(storeId, module, staffScope, year, new Date(), dataScope);
  const signalKeys = new Set<string>();
  const assignedNames = new Map(customers.map(customer => [customer.id, customer.assignedStaff?.storeId === storeId ? customer.assignedStaff.displayName : null]));
  const staffLabel = sections.flatMap(section => section.items).find(item => item.staffLabel)?.staffLabel;
  const enriched = sections.map(section => ({ ...section, items: section.items.map(item => {
    signalKeys.add(`${item.customerId}:${section.reason}`);
    const activity = latest.get(`${item.customerId}:${section.reason}`) ?? null;
    const nextBooking = nextBookings.get(item.customerId) ?? null;
    return { ...item, dataScope, staffLabel: item.staffLabel ?? staffLabel, staffName: assignedNames.get(item.customerId) ?? null, readOnly, canFollowUp, canBook, module, courseMode: module === "course", careReason: section.reason, careYear: year,
      activity, nextBooking, notices: notices.get(item.customerId) ?? null, ...getCareItemState(section.reason, year, activity, nextBooking),
      // 附在這位顧客的每一列：同一位顧客只列在第一個符合的分區（listOncePerCustomer），狀況要跟著留下的那一列。
      autoCare: careOffers?.[item.customerId] ?? null };
  }) }));
  // AI 關懷追蹤中、但已不在任何提醒分區的顧客（例如已購新方案）仍要列出，店長才找得到「需要你處理」的人。
  // 只取本頁可見的顧客（沿用 getCustomerCareActivity 的資料範圍）；目前自動關懷只做回店關懷。
  const shownCustomers = new Set([...signalKeys].map(key => key.split(":")[0]));
  const tracked: CareItem[] = [];
  const trackedIds = new Set<string>();
  if (careOffers && (!selected || selected === "inactive")) for (const c of customers) {
    const autoCare = careOffers[c.id];
    if (!autoCare || shownCustomers.has(c.id)) continue;
    trackedIds.add(c.id);
    const activity = latest.get(`${c.id}:inactive`) ?? null;
    const needsYou = autoCare.status === "needs_you";
    tracked.push({ dataScope, customerId: c.id, name: c.name, phoneLabel: c.phone || "未提供電話", staffLabel, staffName: assignedNames.get(c.id) ?? null,
      reason: `${CARE_REASON_LABELS.inactive}・提醒條件已解除`, meta: null, lastFollowUpText: null, script: "", activity, state: needsYou ? "pending" : "handled", label: "",
      careReason: "inactive", careYear: year, readOnly, canFollowUp, canBook, module, courseMode: module === "course", nextBooking: nextBookings.get(c.id) ?? null, notices: notices.get(c.id) ?? null, autoCare });
  }
  const history: CareItem[] = [];
  for (const c of customers) for (const [key, activity] of latest) {
    if (key !== `${c.id}:${activity.reason}` || signalKeys.has(key) || (selected && selected !== activity.reason)) continue;
    if (activity.reason === "inactive" && trackedIds.has(c.id)) continue; // 已併入上方 AI 追蹤列
    history.push({ dataScope, customerId: c.id, name: c.name, phoneLabel: c.phone || "未提供電話", staffLabel, staffName: assignedNames.get(c.id) ?? null,
      reason: `${CARE_REASON_LABELS[activity.reason]}・提醒條件已解除`, meta: null, lastFollowUpText: null, script: "", activity, state: "handled", label: "已解除", careReason: activity.reason, careYear: year,
      readOnly, canFollowUp, canBook, module, courseMode: module === "course", nextBooking: nextBookings.get(c.id) ?? null, notices: notices.get(c.id) ?? null });
  }
  return <CareWorkspace sections={enriched} history={history} tracked={tracked} today={toLocalDateStr()} selected={selected} aiCare={aiCare}/>;
}

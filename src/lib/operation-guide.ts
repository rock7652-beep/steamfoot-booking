import { dailyOperationGuides20261229 } from "./operation-guide-daily-20261229";
import { dailyOperationGuides20261212 } from "./operation-guide-daily-20261212";
import { dailyOperationGuides20261211 } from "./operation-guide-daily-20261211";
import {dailyOperationGuides20261203} from "./operation-guide-daily-20261203";
import {dailyOperationGuides20261202} from "./operation-guide-daily-20261202";
import {dailyOperationGuides20261201} from "./operation-guide-daily-20261201";
import { steamfootNoticeGuides } from "./operation-guide-steamfoot-notices";
import { imageAnnouncementGuides } from "./operation-guide-image-announcements";
/** First batch: time-slot booking module only. Source reviewed at 44c1f1f0.
 * The guide is released; article interaction verification remains separate.
 */
export const bookingGuides = [
  {
    id: "A01", "publicHelp": true,
    title: "顧客想改時間，怎麼處理？",
    summary: "調整原預約的日期與時段，不必重新新增。",
    important: "已完成或已取消的預約不能直接改時間。改好後，請另與顧客確認新時間。",
    keywords: "改期 改時間 換時間 更改日期 逐位選用方案 改期有效期限 預留堂數",
    path: "預約管理 → 點選預約 → 改時間",
    steps: [
      "在預約管理選日期，點開要調整的預約，核對顧客與原時間。",
      "點「改時間」，選新的日期與可用時段。",
      "核對新的日期與時段，點「確認」。",
    ],
    details: [
      "新時段必須開放、尚未過時，而且剩餘容量足夠容納這筆預約的人數。公休或尚未設定營業時間的日期不能改入。",
      "已完成或已取消的預約不能直接改時間。跨店查看模式不能操作，請由該店處理；修改也受帳號權限與訂閱狀態限制。",
      "這個操作調整原預約，不必另外新增一筆。成功後舊時段釋出容量，新時段占用容量。",
      "已逐位選用方案的預約，改期保留各自的方案及預留堂數；新日期必須在每個方案的有效期間內，且尚未有到店或收款紀錄。",
      "目前這個後台改時間流程沒有直接發送改期通知，請另與顧客確認新時間。",
    ],
    success: "出現「已改期」，原預約顯示新的日期與時段。",
  },
  {
    id: "A02", "publicHelp": false,
    title: "顧客不來了，怎麼取消預約？",
    summary: "確認取消方式，以及堂數與款項如何處理。",
    important: "取消預約不等於退費，已收款項需要另外核對處理。",
    keywords: "取消 刪除 退堂 退費 補課",
    path: "預約管理 → 點選預約 → 取消預約",
    steps: [
      "點開預約，核對顧客、日期、時間與目前狀態。",
      "點「取消預約」，再次確認要取消的是這筆預約。",
      "在確認視窗確認取消。",
    ],
    details: [
      "已完成的預約不能直接取消；已取消的預約不用再取消。畫面上的操作會依預約狀態顯示。",
      "取消會釋放該筆預約保留的堂數；補課預約會退回使用的補課券。這不表示延長原方案或補課券的效期。",
      "顧客自行取消受開課前 12 小時限制；此題說明的是店家後台操作。跨店查看模式請由該店處理。",
      "目前這個後台取消流程沒有直接發送取消通知，請另與顧客確認。",
    ],
    success: "出現「已取消預約」，該筆預約狀態為已取消。",
  },
  {
    id: "A03", "publicHelp": true,
    title: "這次預約有事情要交代，怎麼記錄？",
    summary: "新增或修改本次備註，保留這次服務的提醒。",
    important: "本次備註最多 500 字，只用於這筆預約；需完成儲存並核對文字，草稿不算完成。",
    keywords: "備註 本次備註 註記 晚到 修改 留言 原列編輯 全文 標籤 草稿 待儲存預覽 取消 資料已有更新",
    path: "預約管理 → 當日清單 → 該列本次備註鉛筆；預約明細 → 本次備註",
    steps: ["在當日清單核對顧客與預約，點該列本次備註鉛筆，原地展開編輯；也可從原預約明細編輯。", "輸入本次提醒後點「儲存」；有未儲存內容時，取消或 Escape 會先詢問是否捨棄。", "成功後核對原列文字；摘要截斷時點標籤與備註區查看全文，完成後關閉返回原清單。"],
    details: ["本次備註最多 500 字，僅適用這次預約；長期提醒請在顧客資料維護。原列鉛筆不會開啟整筆預約明細。", "輸入期間原列與顧客摘要可先顯示待儲存預覽，方便核對長文字；這仍是草稿。清空並儲存可移除備註，Enter 只換行。", "送出後原列會立即顯示儲存中並暫停重複編輯、取消與關閉；成功後先顯示新摘要，再背景重讀其他預約資料。長文字會換行，不會擠走修改入口。", "蒸足完成後仍可修正備註；需預約編輯權限並受門市及訂閱狀態限制。", "失敗時保留內容並核對錯誤；遇資料已更新時先看目前備註，確認需保留自己的輸入後再儲存，不直接覆蓋。"],
    success: "原列編輯成功後收合並顯示新文字；預約明細流程會出現「已儲存本次備註」提示。",
  },
] as const;

export type GuideContext = "booking-list" | "booking-detail" | "general";

export function searchBookingGuides(query: string, bookingStatus?: string) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const guides = bookingStatus === "COMPLETED" || bookingStatus === "CANCELLED"
    ? [bookingGuides[2], bookingGuides[0], bookingGuides[1]]
    : bookingGuides;
  return guides.filter((guide) => {
    const text = `${guide.title} ${guide.summary} ${guide.keywords} ${guide.path}`.toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

import { additionalGuides, guideCategories } from "./operation-guide-catalog";
import { beautyOperationGuides } from "./beauty-operation-guides";
import { courseOperationGuides } from "./course-operation-guides";
import { courseBasicOperationGuides } from "./course-basic-operation-guides";
import { dailyOperationGuides20260925 } from "./operation-guide-daily-20260925";
import { dailyOperationGuides20260926 } from "./operation-guide-daily-20260926";
import { dailyOperationGuides20260927 } from "./operation-guide-daily-20260927";
import { dailyOperationGuides20260928 } from "./operation-guide-daily-20260928";
import { dailyOperationGuides20260929 } from "./operation-guide-daily-20260929";
import { dailyOperationGuides20260930 } from "./operation-guide-daily-20260930";
import { dailyOperationGuides20261001 } from "./operation-guide-daily-20261001";
import { dailyOperationGuides20261003 } from "./operation-guide-daily-20261003";
import { dailyOperationGuides20261004 } from "./operation-guide-daily-20261004";
import { dailyOperationGuides20261006 } from "./operation-guide-daily-20261006";
import { dailyOperationGuides20261007 } from "./operation-guide-daily-20261007";
import { dailyOperationGuides20261009 } from "./operation-guide-daily-20261009";
import { dailyOperationGuides20261010 } from "./operation-guide-daily-20261010";
import { dailyOperationGuides20261011 } from "./operation-guide-daily-20261011";
import { dailyOperationGuides20261012 } from "./operation-guide-daily-20261012";
import { dailyOperationGuides20261013 } from "./operation-guide-daily-20261013";
import { dailyOperationGuides20261014 } from "./operation-guide-daily-20261014";
import { dailyOperationGuides20261019 } from "./operation-guide-daily-20261019";
import { dailyOperationGuides20261020 } from "./operation-guide-daily-20261020";
import { dailyOperationGuides20261023 } from "./operation-guide-daily-20261023";
import { dailyOperationGuides20261025 } from "./operation-guide-daily-20261025";
import { dailyOperationGuides20261028 } from "./operation-guide-daily-20261028";
import { dailyOperationGuides20261027 } from "./operation-guide-daily-20261027";
import { dailyOperationGuides20261026 } from "./operation-guide-daily-20261026";
import { dailyOperationGuides20261030 } from "./operation-guide-daily-20261030";
import { dailyOperationGuides20261031 } from "./operation-guide-daily-20261031";
import { dailyOperationGuides20261130 } from "./operation-guide-daily-20261130";
import { customerConsumptionGuides } from "./operation-guide-customer-consumption";
import type { GuideAccess, OperationGuide } from "./operation-guide-types";
export { guideCategories };
const catalogGuides: OperationGuide[] = [
  ...steamfootNoticeGuides,
  ...imageAnnouncementGuides,
  ...beautyOperationGuides,
  ...bookingGuides.map((guide): OperationGuide => ({ ...guide, kind: "howto", answer: guide.summary, category: "booking", modules: ["steamfoot"], permission: "booking.update", feature: null, sources: guide.id === "A03" ? ["src/app/(dashboard)/dashboard/bookings/day-detail-panel.tsx", "src/app/(dashboard)/dashboard/bookings/booking-detail-drawer.tsx", "src/components/admin/inline-roster-note.tsx", "src/server/actions/booking-note.ts"] : ["src/app/(dashboard)/dashboard/bookings/booking-detail-drawer.tsx", "src/server/actions/booking.ts"], verification: "source-reviewed" })),
  ...additionalGuides,
  ...courseOperationGuides,
  ...courseBasicOperationGuides,
  ...dailyOperationGuides20260925,
  ...dailyOperationGuides20260926,
  ...dailyOperationGuides20260927,
  ...dailyOperationGuides20260928,
  ...dailyOperationGuides20260929,
  ...dailyOperationGuides20260930,
  ...dailyOperationGuides20261001,
  ...dailyOperationGuides20261003,
  ...dailyOperationGuides20261004,
  ...dailyOperationGuides20261006,
  ...dailyOperationGuides20261007,
  ...dailyOperationGuides20261009,
  ...dailyOperationGuides20261010,
  ...dailyOperationGuides20261011,
  ...dailyOperationGuides20261012,
  ...dailyOperationGuides20261013,
  ...dailyOperationGuides20261014,
  ...dailyOperationGuides20261019,
  ...dailyOperationGuides20261020,
  ...dailyOperationGuides20261023,
  ...dailyOperationGuides20261025,
  ...dailyOperationGuides20261026,
  ...dailyOperationGuides20261027,
  ...dailyOperationGuides20261028,
  ...dailyOperationGuides20261030,
  ...dailyOperationGuides20261031,
  ...customerConsumptionGuides,
  ...dailyOperationGuides20261130,
  ...dailyOperationGuides20261201,
  ...dailyOperationGuides20261202,
 ...dailyOperationGuides20261211,
 ...dailyOperationGuides20261212,
 ...dailyOperationGuides20261203,
  ...dailyOperationGuides20261229,
];

/** Historical frontend articles remain archived; backend search never returns them. */
export const retiredFrontendGuideIds = ["C09", "J17", "J19", "J20", "J21", "C101", "C125", "C136"] as const;
export const retiredFrontendOperationGuides = catalogGuides.filter(g => retiredFrontendGuideIds.some(id => id === g.id));
/** SPA articles are retained verbatim as history after the module's retirement. */
export const retiredSpaOperationGuides = catalogGuides.filter(g =>
  !retiredFrontendGuideIds.some(id => id === g.id) && g.modules.every(module => module === "spa"));
export const operationGuides: OperationGuide[] = catalogGuides
  .filter(g => !retiredFrontendGuideIds.some(id => id === g.id) && !g.modules.every(module => module === "spa"))
  .map(g => ({ ...g, modules: g.modules.filter(module => module !== "spa") }));
import { courseDisplayText } from "./course-display-text";
export const hqOperationGuideIds = ["I11", "I12", "I14", "I17", "I18", "I19", "REF02", "AI-HQ01", "OPS-HQ01"] as const;
// Only dedicated articles are scoped. Shared course articles may mention both modules.
const musicOnly = new Set([
  "C143", "C144", "C145", "C146", "C147", "C148", "C149", "C150",
  "C151", "C152", "C153", "C154", "C155", "C157", "C169",
]);
const fitnessOnly = new Set(["C128", "C166", "C171", "C172", "C173", "C174", "C175", "C176"]);

export function matchesCourseScope(id: string, access: Pick<GuideAccess, "module" | "music" | "fitness">) {
  if (access.module !== "course" || access.fitness === undefined) return true;
  if (musicOnly.has(id)) return access.music === true;
  if (fitnessOnly.has(id)) return access.fitness;
  return true;
}

export function availableGuides(access: GuideAccess) {
  if (access.module === "spa") return [];
  if (access.hqScope && !access.permissions.includes("audit.read")) return [];
  const sharingRestricted = access.module === "course" && access.sharedCardState !== undefined && access.sharedCardState !== "ENABLED";
  return operationGuides.filter(g => (!["REF02", "AI-HQ01", "OPS-HQ01"].includes(g.id) || access.hqScope === true) && (!access.hqScope || hqOperationGuideIds.some(id => id === g.id)) && g.modules.includes(access.module) &&
    matchesCourseScope(g.id, access) &&
    (!g.permission || access.permissions.includes(g.permission)) &&
    (!g.additionalPermissions || g.additionalPermissions.every(p => access.permissions.includes(p))) &&
    (!g.feature || access.features[g.feature] === true) &&
    !(sharingRestricted && ["C101", "C118"].includes(g.id)))
    .map(g => sharingRestricted && g.id === "C111" ? {...g,
      keywords: g.keywords.replace(" 允許共卡", ""),
      steps: [g.steps[0], "選適用課程及「顧客可購買／僅後台指派」；固定期課需連結與堂數相同的未開始課次。", g.steps[2]],
      details: [g.details[0], "堂數卡不使用課程點數，固定期課另受指定課次限制；修改其他欄位會保留既有使用授權。"],
    } : g).map(g => access.module === "course" && access.music ? {...g,
      title: courseDisplayText(g.title, true), summary: courseDisplayText(g.summary, true),
      answer: courseDisplayText(g.answer, true), path: courseDisplayText(g.path, true),
      keywords: courseDisplayText(g.keywords, true), important: courseDisplayText(g.important, true),
      success: courseDisplayText(g.success, true), steps: g.steps.map(s => courseDisplayText(s, true)),
      details: g.details.map(s => courseDisplayText(s, true)),
    } : g);
}
export function guideCategoryForPath(pathname: string) {
  const [path, query = ""] = pathname.replace(/^\/s\/[^/]+\/admin(?=\/dashboard)/, "").split("?");
  if (path === "/dashboard/courses/hours") return "hours";
  if (path === "/dashboard/courses/reminders") return "care";
  if (path === "/dashboard/courses") {
    const categories: Record<string, string> = {schedule:"booking",catalog:"booking",rooms:"booking",customers:"customers",plans:"plans",analytics:"analysis",settings:"settings"};
    return categories[new URLSearchParams(query).get("view") ?? "schedule"] ?? null;
  }
  if (path === "/dashboard/guide") return null;
  if (/^\/dashboard\/customers\/[^/]+\/health(?:\/|$)/.test(path)) return "health";
  if (path.startsWith("/dashboard/growth")) return "customers";
  return guideCategories.flatMap(c => c.routes.map(route => ({ category: c.id, route })))
    .filter(({route}) => path === route || (route !== "/dashboard" && path.startsWith(route + "/")))
    .sort((a,b) => b.route.length - a.route.length)[0]?.category ?? null;
}
export function findOperationGuides(query: string, access: GuideAccess) {
  const terms = query.trim().toLocaleLowerCase().split(/[\s、，,]+/).filter(Boolean);
  return availableGuides(access).filter(g => {
    const text = [g.id, g.title, g.summary, g.answer, g.keywords, g.path, ...g.steps, g.important, ...g.details].join(" ").toLocaleLowerCase();
    return terms.every(term => text.includes(term));
  });
}

/** Settings is an overview of several functions, so recommend across categories. */
export function relatedOperationGuides(pathname: string, access: GuideAccess) {
  const path = pathname.replace(/^\/s\/[^/]+\/admin(?=\/dashboard)/, "").replace(/\/$/, "");
  const guides = availableGuides(access);
  if (access.hqScope) return guides;
  if (access.module === "course" && guideCategoryForPath(path) === "settings") {
    return guides.filter(g => ["hours", "care", "money"].includes(g.category));
  }
  if (path === "/dashboard/settings") {
    const ids = ["B01", "F01", "I02", "I03", "N01", "I09"];
    return ids.flatMap(id => guides.filter(g => g.id === id));
  }
  const category = guideCategoryForPath(path);
  return guides.filter(g => g.category === category);
}

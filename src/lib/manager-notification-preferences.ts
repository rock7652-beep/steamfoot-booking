export const MANAGER_NOTIFICATION_OPTIONS = [
  {
    key: "sameDay",
    label: "當日新預約",
    group: "預約通知",
    description: "顧客自行預約今天的服務時通知。",
  },
  {
    key: "trial",
    label: "新體驗預約",
    group: "預約通知",
    description: "公開體驗表單預約成功時通知；當日預約合併成一則。",
  },
  {
    key: "vip",
    label: "VIP 續購需求",
    group: "顧客需求",
    description: "顧客點選了解 VIP 方案時通知。",
  },
  {
    key: "lead",
    label: "LINE 自動回覆新名單",
    group: "顧客需求",
    description: "顧客留下聯絡資料時通知。",
  },
  {
    key: "support",
    label: "真人客服與顧客需求",
    group: "顧客需求",
    description: "顧客要求真人接手，或 AI 數位管家轉達需要門市處理的需求（預約調整、活動報名、特殊需求等）時通知；真人客服超過 30 分鐘未接手再提醒一次。",
  },
  {
    key: "payment",
    label: "待確認付款",
    group: "店務提醒",
    description: "方案交易進入待確認付款時通知。",
  },
  {
    key: "incomplete",
    label: "服務未完成",
    group: "店務提醒",
    description: "預約開始兩小時後仍未完成，由排程檢查通知。",
  },
  {
    key: "digest",
    label: "每日待辦摘要",
    group: "店務提醒",
    description: "每天上午 9 點，有待處理事項才通知。",
  },
  {
    key: "managerReport",
    label: "AI 數位店長日報",
    group: "店務提醒",
    description: "每天晚上 10 點，彙整今日營運（截至 22:00）、明日預約、顧客需求、方案到期與 AI 今日成果；內容依開啟者的後台權限顯示，與每日待辦分開。",
  },
] as const;
/** Preferences that start off until the recipient turns them on. */
const OFF_BY_DEFAULT: readonly string[] = ["incomplete", "managerReport"];
export type ManagerPreferenceKey =
  (typeof MANAGER_NOTIFICATION_OPTIONS)[number]["key"];
export type ManagerPreferences = Record<ManagerPreferenceKey, boolean>;
/** Only expose events whose course data adapters are connected. */
/** managerReport: the store's AI 數位店長日報 is available (蒸足 or 課程 store whose store AI is live); hidden otherwise. */
/** storeAi: 美業 stores with the store AI (P4-1) also get human-support and customer-request notices, which only the
 * store AI creates there. */
export function managerNotificationOptions(course = false, beauty = false, managerReport = false, storeAi = false) {
  return MANAGER_NOTIFICATION_OPTIONS.filter(option => option.key !== "managerReport" || managerReport)
    .filter(option => !beauty || ["sameDay", "trial", "payment", "incomplete", "digest", ...(storeAi ? ["support"] : []), ...(managerReport ? ["managerReport"] : [])].includes(option.key)).filter(option => !course || (option.key !== "trial" && option.key !== "vip")).map(option => {
    if (beauty && option.key === "incomplete") return { ...option, description: "實際服務結束一小時後仍未完成才提醒，不會自動扣次或完成服務。" };
    if (beauty && option.key === "digest") return { ...option, description: "每天上午 9 點，有待核帳方案或昨日未完成服務才通知。" };
    if (!course) return option;
    if (option.key === "sameDay") return { ...option, description: "顧客自行預約今天的課程時通知。" };
    if (option.key === "incomplete") return { ...option, label: "出席待處理", description: "課程結束一小時後仍待處理出席，包含已報到者；不會自動改動出席或額度。" };
    if (option.key === "digest") return { ...option, description: "每天上午 9 點彙整待核帳、昨日待處理出席與待接手客服；有待辦才通知。" };
    return option;
  });
}
export function managerPreferences(
  raw: unknown,
  sameDay = false,
): ManagerPreferences {
  const p =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return Object.fromEntries(
    MANAGER_NOTIFICATION_OPTIONS.map((o) => [
      o.key,
      o.key === "sameDay"
        ? sameDay
        : typeof p[o.key] === "boolean"
          ? p[o.key]
          : !OFF_BY_DEFAULT.includes(o.key),
    ]),
  ) as ManagerPreferences;
}
export const MANAGER_EVENT_PREFERENCE: Record<string, ManagerPreferenceKey> = {
  SAME_DAY_BOOKING_CREATED: "sameDay",
  PUBLIC_TRIAL_BOOKING_CREATED: "trial",
  VIP_INTEREST: "vip",
  DIGITAL_BUTLER_LEAD_CREATED: "lead",
  HUMAN_SUPPORT_REQUESTED: "support",
  HUMAN_SUPPORT_FINAL_REMINDER: "support",
  // Store work by the AI butler follows the same recipients as human-support alerts.
  AI_BUTLER_BOOKING_CHANGE: "support",
  // Customer needs the AI relayed (event sign-up, special requests…) reach the same recipients.
  CUSTOMER_REQUEST: "support",
  TRANSFER_PENDING_CONFIRMATION: "payment",
  INCOMPLETE_SERVICE_REMINDER: "incomplete",
  DAILY_ACTION_DIGEST: "digest",
  STORE_MANAGER_REPORT: "managerReport",
};

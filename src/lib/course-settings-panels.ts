export const COURSE_SETTINGS_PANELS = {
  addons:{title:"附加項目",section:"payment",href:"/dashboard/settings/add-ons",width:880},
  line:{title:"LINE 官方帳號",section:"notifications",href:"/dashboard/settings/line-official-accounts",width:1040},
  payment:{title:"銀行與收款資料",section:"payment",href:"/dashboard/settings/payment",width:880},
  labels: {title:"顧客標籤",section:"notifications",href:"/dashboard/settings/customer-labels",width:880},
  hours: { title: "營業與公休", section: "booking", href: "/dashboard/courses/hours", width: 1040 },
  duty: { title: "值班聯動", section: "booking", href: "/dashboard/settings/duty", width: 760 },
  trial: { title: "體驗設定", section: "payment", href: "/dashboard/settings/trial", width: 880 },
  unassigned: { title: "未指派方案提醒", section: "notifications", href: "/dashboard/courses/unassigned-plans", width: 880 },
  reminders: { title: "提醒管理", section: "notifications", href: "/dashboard/courses/reminders", width: 1040 },
  care: { title: "顧客關懷", section: "notifications", href: "/dashboard/growth", width: 1040 },
  referral: { title: "推薦分享", section: "notifications", href: "/dashboard/settings/referral-share", width: 1040 },
  butler: { title: "LINE 自動回覆", section: "notifications", href: "/dashboard/settings/digital-butler", width: 1040 },
  ai: { title: "AI 數位管家", section: "notifications", href: "/dashboard/settings/ai-butler", width: 1040 },
} as const;
export type CourseSettingsPanel = keyof typeof COURSE_SETTINGS_PANELS;
export function isCourseSettingsPanel(value?: string | null): value is CourseSettingsPanel {
  return !!value && Object.hasOwn(COURSE_SETTINGS_PANELS, value);
}
export function courseSettingsPanelHref(href: string): string {
  const [path, query] = href.split("?");
  const entry = Object.entries(COURSE_SETTINGS_PANELS).find(([, panel]) => panel.href === path);
  if (!entry) return href;
  const params = new URLSearchParams({ view: "settings", section: entry[1].section, panel: entry[0] });
  if (query) params.set("panelQuery", query);
  return `/dashboard/courses?${params}`;
}

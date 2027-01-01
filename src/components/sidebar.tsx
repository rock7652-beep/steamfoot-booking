"use client";
import type {InitialStoreNoticeSummary} from "@/lib/store-notices";
import {useBeautyPersonnelText,useCoursePersonnelText} from "@/components/course-personnel-label";
import {SteamfootStoreNoticeBell} from "./admin/steamfoot-store-notice-bell";
import {CourseStoreNoticeBell} from "./admin/course-store-notice-bell";
import { ImageAnnouncementIcon, LocationIcon, PractitionerIcon, ServiceCatalogIcon } from "./admin/navigation-icons";

import type { FeaturePresentationMap } from "@/components/feature-presentation";

import { PreviewToolsMenu } from "./preview-tools-menu";
import { resolveNavigationAccess } from "@/lib/navigation-access";
import { CashDrawerShortcut } from "./cash-drawer-shortcut";
import { OperationGuideShell, OperationGuideTrigger } from "./operation-guide-shell";
import { RightSheetHost } from "./admin/right-sheet-host";
import { NavigationNotice } from "./navigation-notice";
import { SteamButlerLogo } from "@/components/steam-butler-logo";

import { useState, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
const BeautyStoreNoticeBell=dynamic(()=>import("./admin/beauty-store-notice-bell").then(m=>m.BeautyStoreNoticeBell),{ssr:false});
import { usePathname, useSearchParams } from "next/navigation";
import BuildFooter from "@/components/build-footer";
import { PlanBadge, LockedNavItem, TrialProgressBar } from "@/components/feature-gate";
import { DashboardBreadcrumb } from "@/components/breadcrumb";
import type { TrialStatus } from "@/lib/shop-config";
import { hasFeature, type FeatureKey, FEATURES } from "@/lib/feature-flags";

import { APP_VERSION } from "@/lib/version";
import type { PricingPlan } from "@prisma/client";
import { isHqPlatformPath, isNavigationItemActive } from "@/lib/hq-navigation";
import { ReturnToHqButton } from "@/components/return-to-hq-button";
import StoreSwitcher from "@/components/store-switcher";
import { StoreViewModeSwitcher } from "@/components/store-view-mode-switcher";
import { MVP_HIDDEN_ROUTES } from "@/lib/mvp-hidden-features";
import type { IndustryModuleId } from "@/lib/industry-modules";
import { createDevicePreviewUrl } from "@/lib/device-preview";

// 修改密碼 modal 一年用不到一次，但每次切後台頁都被掛在 sidebar 樹裡 → 浪費 ~20KB JS。
// 改 next/dynamic + 條件 mount，只有 user menu 點擊「修改密碼」才會 fetch chunk + render。
// ssr:false 因為它純 client 互動 + useActionState。

const ChangePasswordModal = dynamic(
  () => import("@/components/change-password-modal"),
  { ssr: false },
);

// ============================================================
// Types
// ============================================================

interface NavItem {
  href: string;
  label: string;
  icon: React.ReactNode;
  ownerOnly?: boolean;
  permission?: string;
  requiredFeature?: FeatureKey;
  alternativeFeatures?: FeatureKey[];
  upgradeTo?: PricingPlan;
  /** Visual emphasis for key features (e.g. 人才管道) */
  highlighted?: boolean;
}

export interface NavGroup {
  id: string;
  label: string;
  icon: React.ReactNode;
  items: NavItem[];
  defaultOpen?: boolean;
  alwaysOpen?: boolean;
}

// ============================================================
// Store Admin Navigation — 店家後台 v1（OWNER / PARTNER / Staff）
// ============================================================
// 店家主要工作入口採一級導覽；人員管理不藏在設定內。
// ADMIN 進入時另以 NAV_GROUPS 呈現完整總部視角。
// 原有獨立路徑（bonus-rules、cashbook、reconciliation、transactions、
// store-revenue、staff、plans、settings/*、reminders、duty）保留，由
// 整併頁 tab 或 URL 直接進入，不在店家 sidebar 頂層顯示。
// ============================================================

export const STORE_ADMIN_NAV: NavItem[] = [
  { href: "/dashboard/work-orders", label: "工單", permission: "work_order.read", requiredFeature: FEATURES.WORK_ORDERS, icon: <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path d="M8 4h8v3H8zM6 5H4v16h16V5h-2M8 12h8M8 16h5" /></svg> },
  { href: "/dashboard/inventory", label: "進銷存", permission: "inventory.read", requiredFeature: FEATURES.INVENTORY,
    icon: <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path d="m3 7 9-4 9 4v10l-9 4-9-4V7Zm0 0 9 4 9-4M12 11v10" /></svg> },
  {
    href: "/dashboard",
    label: "首頁",
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    href: "/dashboard/bookings",
    label: "預約管理",
    permission: "booking.read",
    requiredFeature: FEATURES.BASIC_BOOKING,
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
      </svg>
    ),
  },
  {
    href: "/dashboard/customers",
    label: "顧客管理",
    permission: "customer.read",
    requiredFeature: FEATURES.CUSTOMER_MANAGEMENT,
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
  {
    href: "/dashboard/staff",
    label: "人員管理",
    permission: "staff.view",
    requiredFeature: FEATURES.STAFF_MANAGEMENT,
    upgradeTo: "BASIC",
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
  {
    href: "/dashboard/plans",
    label: "方案管理",
    permission: "wallet.read",
    requiredFeature: FEATURES.PLAN_MANAGEMENT,
    upgradeTo: "BASIC",
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
      </svg>
    ),
  },
  {
    href: "/dashboard/growth",
    label: "顧客經營",
    permission: "customer.read",
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.59 14.37a6 6 0 01-5.84 7.38v-4.8m5.84-2.58a14.98 14.98 0 006.16-12.12A14.98 14.98 0 009.631 8.41m5.96 5.96a14.926 14.926 0 01-5.841 2.58m-.119-8.54a6 6 0 00-7.381 5.84h4.8m2.581-5.84a14.927 14.927 0 00-2.58 5.84m2.699 2.7c-.103.021-.207.041-.311.06a15.09 15.09 0 01-2.448-2.448 14.9 14.9 0 01.06-.312m-2.24 2.39a4.493 4.493 0 00-1.757 4.306 4.493 4.493 0 004.306-1.758M16.5 9a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z" />
      </svg>
    ),
  },
  {
    href: "/dashboard/digital-butler/leads",
    label: "LINE 自動回覆名單",
    permission: "customer.read",
    requiredFeature: FEATURES.DIGITAL_BUTLER,
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.625 9.75a.375.375 0 11-.75 0 .375.375 0 01.75 0zm3.75 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm3.75 0a.375.375 0 11-.75 0 .375.375 0 01.75 0M3 13.5h18M5.25 6.75h13.5A2.25 2.25 0 0121 9v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 15V9a2.25 2.25 0 012.25-2.25z" />
      </svg>
    ),
  },
  {
    href: "/dashboard/revenue",
    label: "營運",
    permission: "transaction.read",
    requiredFeature: FEATURES.TRANSACTION_MANAGEMENT,
    upgradeTo: "BASIC",
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
  {
    href: "/dashboard/reports",
    label: "分析",
    permission: "report.read",
    requiredFeature: FEATURES.BASIC_REPORTS,
    upgradeTo: "BASIC",
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
      </svg>
    ),
  },
  {
    href: "/dashboard/settings",
    label: "設定",
    ownerOnly: true,
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
  {
    href: "/dashboard/frontend-preview",
    requiredFeature: FEATURES.FRONTEND_PREVIEW,
    label: "前台預覽",
    permission: "customer.read",
    icon: <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><rect x="6" y="2" width="12" height="20" rx="2" /><path strokeLinecap="round" d="M10 5h4m-3 14h2" /></svg>,
    },
  {
    href: "/dashboard/device-preview",
    requiredFeature: FEATURES.DEVICE_PREVIEW,
    label: "裝置預覽",
    permission: "booking.read",
    icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 17.25h4.5m-7.5 3h10.5a3 3 0 003-3V6.75a3 3 0 00-3-3H6.75a3 3 0 00-3 3v10.5a3 3 0 003 3z" />
      </svg>
    ),
  },
];

// ============================================================
// Navigation Groups — HQ / ADMIN 完整視角（B7-1）
// ============================================================
// Existing item catalog retains page icons and entitlement rules.
// NAV_GROUPS below reorganizes this catalog for HQ workflows.
// ============================================================

const ORIGINAL_NAV_GROUPS: NavGroup[] = [
  // ── 第一層：主選單（核心功能，永遠展開） ──
  {
    id: "core",
    label: "",
    defaultOpen: true,
    icon: (<></>),
    items: [
      {
        href: "/dashboard",
        label: "首頁",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
          </svg>
        ),
      },
      {
        href: "/dashboard/brand-overview",
        label: "品牌總覽",
        ownerOnly: true,
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 21h16.5M4.5 21V8.25l7.5-4.5 7.5 4.5V21M9 21v-6h6v6M8.25 10.5h.008v.008H8.25V10.5zm3.75 0h.008v.008H12V10.5zm3.75 0h.008v.008h-.008V10.5z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/bookings",
        label: "預約管理",
        permission: "booking.read",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/customers",
        label: "顧客管理",
        permission: "customer.read",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/member-link-reviews",
        label: "會員資料健康檢查",
        ownerOnly: true,
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75l2.25 2.25L15 9.75m6-3.75c-4.5 0-7.5-1.5-9-3-1.5 1.5-4.5 3-9 3v4.5c0 5.25 3.375 8.625 9 10.5 5.625-1.875 9-5.25 9-10.5V6z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/growth",
        label: "顧客經營",
        permission: "customer.read",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.59 14.37a6 6 0 01-5.84 7.38v-4.8m5.84-2.58a14.98 14.98 0 006.16-12.12A14.98 14.98 0 009.631 8.41m5.96 5.96a14.926 14.926 0 01-5.841 2.58m-.119-8.54a6 6 0 00-7.381 5.84h4.8m2.581-5.84a14.927 14.927 0 00-2.58 5.84m2.699 2.7c-.103.021-.207.041-.311.06a15.09 15.09 0 01-2.448-2.448 14.9 14.9 0 01.06-.312m-2.24 2.39a4.493 4.493 0 00-1.757 4.306 4.493 4.493 0 004.306-1.758M16.5 9a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/bonus-rules",
        label: "獎勵項目",
        permission: "talent.read",
        ownerOnly: true,
        requiredFeature: FEATURES.TALENT_PIPELINE,
        upgradeTo: "GROWTH",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 11.25v8.25a1.5 1.5 0 01-1.5 1.5H4.5a1.5 1.5 0 01-1.5-1.5v-8.25M12 4.875A2.625 2.625 0 109.375 7.5H12m0-2.625V7.5m0-2.625A2.625 2.625 0 1114.625 7.5H12m0 0V21m-8.625-9.75h18c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125h-18c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/store-revenue",
        label: "店營收報表",
        permission: "report.read",
        requiredFeature: FEATURES.STORE_REVENUE,
        upgradeTo: "BASIC",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z" />
          </svg>
        ),
      },
    ],
  },
  // ── 第二層：營運工具（預設收起） ──
  {
    id: "operations",
    label: "營運管理",
    icon: (
      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M11.42 15.17l-5.1-3.06a1.5 1.5 0 010-2.58l5.1-3.06a1.5 1.5 0 011.58 0l5.1 3.06a1.5 1.5 0 010 2.58l-5.1 3.06a1.5 1.5 0 01-1.58 0z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 7.5l8.25 4.95 8.25-4.95" />
      </svg>
    ),
    items: [
      {
        href: "/dashboard/duty",
        label: "值班安排",
        permission: "duty.read",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/transactions",
        label: "交易紀錄",
        permission: "transaction.read",
        requiredFeature: FEATURES.TRANSACTION_MANAGEMENT,
        upgradeTo: "BASIC",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
          </svg>
        ),
      },
      {
        href: "/dashboard/cashbook",
        label: "現金帳",
        permission: "cashbook.read",
        requiredFeature: FEATURES.CASHBOOK,
        upgradeTo: "BASIC",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/operation-audits",
        label: "操作與登入紀錄",
        permission: "audit.read",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6M9 8h3m-5 13h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/reconciliation",
        label: "對帳中心",
        ownerOnly: true,
        requiredFeature: FEATURES.RECONCILIATION,
        upgradeTo: "BASIC",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/plans",
        label: "課程方案",
        permission: "wallet.read",
        requiredFeature: FEATURES.PLAN_MANAGEMENT,
        upgradeTo: "BASIC",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
          </svg>
        ),
      },
      {
        href: "/dashboard/reports",
        label: "分析",
        permission: "report.read",
        requiredFeature: FEATURES.BASIC_REPORTS,
        upgradeTo: "BASIC",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/ops",
        label: "營運儀表板",
        ownerOnly: true,
        requiredFeature: FEATURES.OPS_DASHBOARD_BASIC,
        upgradeTo: "BASIC",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3v11.25A2.25 2.25 0 006 16.5h2.25M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0118 16.5h-2.25m-7.5 0h7.5m-7.5 0l-1 3m8.5-3l1 3m0 0l.5 1.5m-.5-1.5h-9.5m0 0l-.5 1.5" />
          </svg>
        ),
      },
    ],
  },
  // ── 第三層：設定（預設收起） ──
  {
    id: "settings",
    label: "設定",
    icon: (
      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
    items: [
      {
        href: "/dashboard/staff",
        label: "人員管理",
        permission: "staff.view",
        requiredFeature: FEATURES.STAFF_MANAGEMENT,
        upgradeTo: "BASIC",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/settings/plans",
        label: "成長方案中心",
        ownerOnly: true,
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/settings/hours",
        label: "預約開放設定",
        permission: "business_hours.view",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/settings/duty",
        label: "值班排班設定",
        ownerOnly: true,
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75" />
          </svg>
        ),
      },
      {
        href: "/dashboard/system-status",
        label: "營運健康中心",
        ownerOnly: true,
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/upgrade-requests",
        label: "升級申請",
        ownerOnly: true,
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3 4.5h14.25M3 9h9.75M3 13.5h9.75m4.5-4.5v12m0 0l-3.75-3.75M17.25 21l3.75-3.75" />
          </svg>
        ),
      },
      {
        href: "/dashboard/stores",
        label: "店舖管理",
        ownerOnly: true,
        permission: "store.manage",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 21v-7.5a.75.75 0 01.75-.75h3a.75.75 0 01.75.75V21m-4.5 0H2.36m11.14 0H18m0 0h3.64m-1.39 0V9.349m-16.5 11.65V9.35m0 0a3.001 3.001 0 003.75-.615A2.993 2.993 0 009.75 9.75c.896 0 1.7-.393 2.25-1.016a2.993 2.993 0 002.25 1.016c.896 0 1.7-.393 2.25-1.016a3.001 3.001 0 003.75.614m-16.5 0a3.004 3.004 0 01-.621-4.72L4.318 3.44A1.5 1.5 0 015.378 3h13.243a1.5 1.5 0 011.06.44l1.19 1.189a3 3 0 01-.621 4.72m-13.5 8.65h3.75a.75.75 0 00.75-.75V13.5a.75.75 0 00-.75-.75H6.75a.75.75 0 00-.75.75v3.75c0 .415.336.75.75.75z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/frontend-preview",
        requiredFeature: FEATURES.FRONTEND_PREVIEW,
        label: "前台預覽",
        permission: "customer.read",
        icon: <svg aria-hidden="true" className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}><rect x="6" y="2" width="12" height="20" rx="2" /><path strokeLinecap="round" d="M10 5h4m-3 14h2" /></svg>,
        },
      {
        href: "/dashboard/device-preview",
    requiredFeature: FEATURES.DEVICE_PREVIEW,
        label: "裝置預覽",
        permission: "booking.read",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M9.75 17.25h4.5m-7.5 3h10.5a3 3 0 003-3V6.75a3 3 0 00-3-3H6.75a3 3 0 00-3 3v10.5a3 3 0 003 3z" />
          </svg>
        ),
      },
    ],
  },
  // ── 第四層：其他（低頻功能，預設收起） ──
  {
    id: "other",
    label: "其他",
    icon: (
      <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0zM12.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0zM18.75 12a.75.75 0 11-1.5 0 .75.75 0 011.5 0z" />
      </svg>
    ),
    items: [
      {
        href: "/dashboard/reminders",
        label: "提醒管理",
        ownerOnly: true,
        requiredFeature: FEATURES.LINE_REMINDER,
        upgradeTo: "BASIC",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
          </svg>
        ),
      },
      {
        href: "/dashboard/training",
        label: "學習中心",
        ownerOnly: true,
        requiredFeature: FEATURES.TRAINING_CONTENT,
        upgradeTo: "GROWTH",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4.26 10.147a60.438 60.438 0 00-.491 6.347A48.62 48.62 0 0112 20.904a48.62 48.62 0 018.232-4.41 60.46 60.46 0 00-.491-6.347m-15.482 0a50.636 50.636 0 00-2.658-.813A59.906 59.906 0 0112 3.493a59.903 59.903 0 0110.399 5.84c-.896.248-1.783.52-2.658.814m-15.482 0A50.717 50.717 0 0112 13.489a50.702 50.702 0 017.74-3.342" />
          </svg>
        ),
      },
      {
        href: "/dashboard/coach-revenue",
        label: "合作店長營收報表",
        permission: "report.read",
        requiredFeature: FEATURES.COACH_REVENUE,
        upgradeTo: "ALLIANCE",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
          </svg>
        ),
      },
      {
        href: "/dashboard/ranking",
        label: "排行榜",
        ownerOnly: true,
        requiredFeature: FEATURES.RANKING,
        upgradeTo: "GROWTH",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 18.75h-9m9 0a3 3 0 013 3h-15a3 3 0 013-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 01-.982-3.172M9.497 14.25a7.454 7.454 0 00.981-3.172M5.25 4.236c-.982.143-1.954.317-2.916.52A6.003 6.003 0 007.73 9.728M5.25 4.236V4.5c0 2.108.966 3.99 2.48 5.228M5.25 4.236V2.721C7.456 2.41 9.71 2.25 12 2.25c2.291 0 4.545.16 6.75.47v1.516M18.75 4.236c.982.143 1.954.317 2.916.52A6.003 6.003 0 0016.27 9.728M18.75 4.236V4.5c0 2.108-.966 3.99-2.48 5.228m0 0a6.003 6.003 0 01-3.77 1.522m0 0a6.003 6.003 0 01-3.77-1.522" />
          </svg>
        ),
      },
      {
        href: "/dashboard/analytics",
        label: "聯盟數據",
        ownerOnly: true,
        requiredFeature: FEATURES.ALLIANCE_ANALYTICS,
        upgradeTo: "ALLIANCE",
        icon: (
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3v11.25A2.25 2.25 0 006 16.5h2.25M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0118 16.5h-2.25m-7.5 0h7.5m-7.5 0l-1 3m8.5-3l1 3m0 0l.5 1.5m-.5-1.5h-9.5m0 0l-.5 1.5" />
          </svg>
        ),
      },
    ],
  },
];

// ============================================================
// Component
// ============================================================

// Group the existing HQ entries without duplicating page or entitlement rules.
const hqItems = ORIGINAL_NAV_GROUPS.flatMap(group => group.items);
const hqItem = (href: string, label?: string): NavItem => {
  const item = hqItems.find(item => item.href === href);
  if (!item) throw new Error(`Missing HQ navigation entry: ${href}`);
  return label ? { ...item, label } : item;
};
const storeIcon = hqItem("/dashboard/stores").icon;
const hqExtra = (href: string, label: string): NavItem => ({ href, label, ownerOnly: true, icon: storeIcon });
export const NAV_GROUPS: NavGroup[] = [
  { id: "core", label: "", icon: <></>, defaultOpen: true, items: [hqItem("/dashboard", "品牌總覽")] },
  { id: "stores", label: "店舖管理", icon: storeIcon, defaultOpen: true, items: [
    hqItem("/dashboard/stores", "店舖清單"),
    hqExtra("/dashboard/trial-applications", "諮詢與體驗申請"),
    hqExtra("/dashboard/stores/subscriptions", "訂閱管理"),
    hqExtra("/dashboard/stores/organization", "店舖組織"),
  ] },
  { id: "settings", label: "系統工具", icon: ORIGINAL_NAV_GROUPS[2].icon, items: [
    hqItem("/dashboard/frontend-preview"), hqItem("/dashboard/device-preview"),
    hqItem("/dashboard/system-status"), hqItem("/dashboard/operation-audits"), hqItem("/dashboard/member-link-reviews"),
    hqItem("/dashboard/settings/plans", "系統方案介紹"), hqItem("/dashboard/upgrade-requests"),
    // HQ platform service: audit.read is ADMIN-only and false in store view (same gate as the page).
    { href: "/dashboard/settings/brand-ai", label: "品牌智能 AI", permission: "audit.read", icon: (
      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M8.625 9.75a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H8.25m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0H12m4.125 0a.375.375 0 11-.75 0 .375.375 0 01.75 0zm0 0h-.375M21 12c0 4.142-4.03 7.5-9 7.5a10.45 10.45 0 01-4.06-.797L3 20.25l1.465-3.665C3.545 15.323 3 13.75 3 12c0-4.142 4.03-7.5 9-7.5s9 3.358 9 7.5z" />
      </svg>
    ) },
  ] },
];

interface StoreOption {
  id: string;
  name: string;
  isDefault: boolean;
  isArchived?: boolean;
}

interface StoreViewOption {
  id: string;
  name: string;
}

interface DashboardShellProps {
  /** Server-resolved store scope for shared course notifications, including store staff. */
  courseNoticeStoreId?: string | null;
  noticeInitiallyEnabled?: boolean;
  initialNoticeSummary?:InitialStoreNoticeSummary|null;
  cashDrawerStoreId?: string;
  musicEnabled?:boolean;
  guideFitnessEnabled?: boolean;
  sportsNative?:boolean;
  initialSidebarCollapsed?: boolean;
  operationGuidePreview?: boolean;
  /** True only for the server-authorized, unselected HQ scope. */
  hqOperationGuide?: boolean;
  industryModule?: IndustryModuleId;
  isOwner: boolean;
  /** Course settings has a stricter role gate than legacy ownerOnly navigation. */
  canOpenCourseSettings?: boolean;
  canViewAudit?: boolean;
  permissions: string[];
  pricingPlan: PricingPlan;
  /** Server-resolved effective entitlements for features migrated off plan-only gating. */
  effectiveFeatures?: Partial<Record<FeatureKey, boolean>>;
  featureStates?: FeaturePresentationMap;
  userName: string;
  roleLabel: string;
  logoutButton: React.ReactNode;
  children?: React.ReactNode;
  /** Layout-level status UI. Kept out of iframe preview mode with the shell chrome. */
  notices?: React.ReactNode;
  trialStatus?: TrialStatus;
  /** OWNER/STAFF 的店名（ADMIN 為 null，由 storeOptions 動態決定） */
  storeName?: string | null;
  /** ADMIN only — store options for switcher */
  storeOptions?: StoreOption[];
  /** Current active store cookie value (null = all stores) */
  activeStoreId?: string | null;
  viewMode?: {
    ownStore: StoreViewOption;
    descendantStores: StoreViewOption[];
    viewedStoreId: string;
    multiStoreEnabled: boolean;
  };
  /** Store-scoped industry UI. Formal stores always remain steamfoot. */
  industryModuleId?: IndustryModuleId;
  steamfootAddOnsEnabled?: boolean;
}

export default function DashboardShell({
  courseNoticeStoreId,
  noticeInitiallyEnabled=false,
  initialNoticeSummary,
  cashDrawerStoreId,
  musicEnabled=false,
  guideFitnessEnabled,
  sportsNative=false,
  initialSidebarCollapsed,
  operationGuidePreview = false,
  hqOperationGuide = false,
  industryModule = "steamfoot",
  isOwner,
  canOpenCourseSettings = isOwner,
  canViewAudit = false,
  permissions,
  pricingPlan,
  effectiveFeatures = {},
  featureStates = {},
  userName,
  roleLabel,
  logoutButton,
  children,
  notices,
  trialStatus,
  storeName,
  storeOptions,
  activeStoreId,
  viewMode,
  industryModuleId = "steamfoot",
  steamfootAddOnsEnabled = false,
}: DashboardShellProps) {
  const personnelText = useCoursePersonnelText();
  const beautyText=useBeautyPersonnelText();
  const rawPathname = usePathname();
  const searchParams = useSearchParams();
  const routeQuery = searchParams.toString();
  const isDevicePreviewMode = searchParams.get("devicePreview") === "1";
  const isEmbeddedPreview = useSyncExternalStore(
    () => () => {},
    () => window.parent !== window,
    () => false,
  );
  const isIframePreview = isDevicePreviewMode || isEmbeddedPreview;
  const [collapsed, setCollapsed] = useState(sportsNative ? initialSidebarCollapsed ?? false : false);
  const [readingPage, setReadingPage] = useState<string | null>(null);
  useEffect(() => {
    const reset = () => setReadingPage(null);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  const showReadFeedback = (event: ReactMouseEvent<HTMLAnchorElement>, label: string) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    setReadingPage(label);
  };
  const [mobileOpen, setMobileOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [pwModalOpen, setPwModalOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  // B7-4: 從 URL 推導 dashboard prefix
  // /s/zhubei/admin/dashboard/bookings → prefix="/s/zhubei/admin", normalizedPathname="/dashboard/bookings"
  // /hq/dashboard/bookings → prefix="/hq", normalizedPathname="/dashboard/bookings"
  // /dashboard/bookings → prefix="", normalizedPathname="/dashboard/bookings" (legacy)
  const dashboardPrefix = useMemo(() => {
    const storeMatch = rawPathname.match(/^(\/s\/[^/]+\/admin)\/dashboard/);
    if (storeMatch) return storeMatch[1];
    const hqMatch = rawPathname.match(/^(\/hq)\/dashboard/);
    if (hqMatch) return hqMatch[1];
    return "";
  }, [rawPathname]);
  const pathname = dashboardPrefix
    ? rawPathname.slice(dashboardPrefix.length)
    : rawPathname;
  const isCourseSchedule = industryModule === "course"
    && pathname.startsWith("/dashboard/courses")
    && !["analytics", "customers", "plans", "settings", "operations", "catalog", "rooms"].includes(searchParams.get("view") ?? "schedule");

  // Give the fitness timetable room on tablet widths; an explicit toggle wins.
  const sidebarPreference = useRef<boolean | null>(sportsNative ? initialSidebarCollapsed ?? null : null);
  const compactCourseTablet = industryModule === "course" && !musicEnabled && isCourseSchedule;
  const compactHqTablet = !!storeOptions?.length;
  // A prefetched route may carry older server props. Restore before paint on remount.
  useLayoutEffect(() => {
    if (!sportsNative) return;
    const saved = document.cookie.split("; ").find(value => value.startsWith("sports-sidebar-collapsed-v1="))?.split("=")[1];
    if (saved !== "0" && saved !== "1") return;
    sidebarPreference.current = saved === "1";
    // Restore external cookie state before paint so cached RSC props cannot flash the sidebar.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsed(saved === "1");
  }, [sportsNative]);
  useEffect(() => {
    const tablet = window.matchMedia("(min-width: 1024px) and (max-width: 1366px)");
    const portrait = window.matchMedia("(min-width: 768px) and (max-width: 1023px)");
    const update = () => setCollapsed(sidebarPreference.current ?? ((compactCourseTablet && tablet.matches) || (compactHqTablet && portrait.matches)));
    update();
    tablet.addEventListener("change", update);
    portrait.addEventListener("change", update);
    return () => { tablet.removeEventListener("change", update); portrait.removeEventListener("change", update); };
  }, [compactCourseTablet, compactHqTablet]);

  // isAdmin: ADMIN 才有 storeOptions（用於 HQ 專屬 UI）
  const isAdmin = !!storeOptions?.length;

  // Header 層級顯示：ADMIN 動態顯示目前檢視店名，OWNER/STAFF 顯示固定店名
  const activeStoreName = (() => {
    if (isAdmin && storeOptions) {
      if (activeStoreId === null || activeStoreId === undefined) return "全部分店";
      const current = storeOptions.find((s) => s.id === activeStoreId);
      return current ? current.name + (current.isArchived ? "（已封存）" : "") : null;
    }
    return storeName ?? null;
  })();
  const headerTitle = "蒸管家";

  // 關閉 user menu on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
    }
    if (userMenuOpen) document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [userMenuOpen]);

  // HQ platform pages use global tools; a selected store uses its industry navigation.
  //   /hq/* without a store or platform pages → HQ NAV_GROUPS
  //   /s/{slug}/admin/*  → 店家後台 STORE_ADMIN_NAV（7 項扁平）
  //   legacy /dashboard/*（未經 proxy 進入）→ 沿用舊邏輯以 isAdmin 判斷，避免破壞既有入口
  const isHqRoute = rawPathname.startsWith("/hq");
  const isHqStoreView = isHqRoute && isAdmin && !!activeStoreId && !isHqPlatformPath(rawPathname);
  const isHqPlatformView = isHqRoute && !isHqStoreView;
  const navStateKey = isHqPlatformView ? "hq-nav-groups-v1" : `store-nav-groups-v1:${industryModuleId}`;
  const isStoreAdminRoute = /^\/s\/[^/]+\/admin(\/|$)/.test(rawPathname);

  const previewItems = STORE_ADMIN_NAV.filter(item => ["/dashboard/frontend-preview", "/dashboard/device-preview"].includes(item.href));
  const navGroupsToRender: NavGroup[] = useMemo(() => {
    if (isHqPlatformView || (isAdmin && !isStoreAdminRoute && !isHqStoreView)) return NAV_GROUPS;
    const entry = (href: string) => STORE_ADMIN_NAV.find(item => item.href === href)!;
    const operationsPermission = permissions.includes("transaction.read") ? "transaction.read" : permissions.includes("report.read") ? "report.read" : permissions.includes("cashbook.read") ? "cashbook.read" : permissions.includes("report.export") ? "report.export" : permissions.includes("customer.export") ? "customer.export" : "transaction.read";
    const operationsItem:NavItem={...entry("/dashboard/revenue"),permission:operationsPermission,href:operationsPermission==="transaction.read"?"/dashboard/revenue":operationsPermission==="cashbook.read"?"/dashboard/revenue?area=cashbook":"/dashboard/revenue?area=exports",requiredFeature:operationsPermission==="transaction.read"?FEATURES.TRANSACTION_MANAGEMENT:undefined};
    if (industryModuleId === "beauty") {
      const icons = {
        "首頁": entry("/dashboard").icon,
        "班表": entry("/dashboard/bookings").icon,
        "顧客管理": entry("/dashboard/customers").icon,
        "顧客經營": entry("/dashboard/growth").icon,
        "營運": entry("/dashboard/revenue").icon,
        "分析": entry("/dashboard/reports").icon,
        "位置管理": <LocationIcon />,
        "服務項目": <ServiceCatalogIcon />,
        "收費方式": entry("/dashboard/plans").icon,
        "技師管理": <PractitionerIcon />,
        "設定": entry("/dashboard/settings").icon,
      };
      const beautyItem = (label:keyof typeof icons, permission:NavItem["permission"], feature?:FeatureKey):NavItem => ({label:beautyText(label),icon:icons[label],href:`/dashboard/beauty?tab=${encodeURIComponent(label)}`,permission,requiredFeature:feature});
      return [
        {id:"store-daily",label:"日常工作",defaultOpen:true,alwaysOpen:true,icon:<></>,items:[beautyItem("首頁","booking.read"),beautyItem("班表","booking.read",FEATURES.BASIC_BOOKING),beautyItem("顧客管理","customer.read",FEATURES.CUSTOMER_MANAGEMENT),beautyItem("顧客經營","customer.read",FEATURES.CUSTOMER_CARE),operationsItem,beautyItem("分析","report.read",FEATURES.BASIC_REPORTS),entry("/dashboard/work-orders"),entry("/dashboard/inventory")]},
        {id:"store-management",label:"店務管理",defaultOpen:true,alwaysOpen:true,icon:<></>,items:[beautyItem("位置管理","business_hours.view"),beautyItem("服務項目","plans.edit",FEATURES.PLAN_MANAGEMENT),beautyItem("收費方式","plans.edit",FEATURES.PLAN_MANAGEMENT),...(steamfootAddOnsEnabled?[{href:"/dashboard/add-ons",label:"加購商品",permission:"add_ons.manage" as const,requiredFeature:FEATURES.ADD_ONS,icon:<ServiceCatalogIcon/>}]:[]),beautyItem("技師管理","staff.view",FEATURES.STAFF_MANAGEMENT),entry("/dashboard/staff"),{...entry("/dashboard/settings"),href:"/dashboard/image-announcements",label:"圖片公告",icon:<ImageAnnouncementIcon />,permission:"business_hours.view",requiredFeature:undefined},beautyItem("設定","business_hours.view")]},
      ];
    }

    const course = industryModuleId === "course";


    const growth = { ...entry("/dashboard/growth"), alternativeFeatures: [FEATURES.CUSTOMER_CARE, FEATURES.DIGITAL_BUTLER] };
    // When only the digital butler is enabled, its list remains directly reachable.
    const growthEntry = effectiveFeatures[FEATURES.CUSTOMER_CARE] === false && effectiveFeatures[FEATURES.DIGITAL_BUTLER] === true
      ? { ...growth, href: "/dashboard/digital-butler/leads" } : growth;
    const daily: NavItem[] = [
      { ...entry("/dashboard"), permission: course ? "booking.read" : undefined },
      { ...entry("/dashboard/bookings"), href: course ? "/dashboard/courses" : "/dashboard/bookings", label: course ? (musicEnabled ? "課表" : "課表排程") : "預約管理" },
      { ...entry("/dashboard/customers"), label: musicEnabled ? "學員管理" : "顧客管理", href: course ? "/dashboard/courses?view=customers" : "/dashboard/customers" },

      growthEntry,
      ...(!course ? [entry("/dashboard/work-orders"), entry("/dashboard/inventory")] : []),
      operationsItem,
      { ...entry("/dashboard/reports"), href: course ? "/dashboard/courses?view=analytics" : "/dashboard/reports" },
      ...(course ? [entry("/dashboard/work-orders"), entry("/dashboard/inventory")] : []),
    ];
    const management: NavItem[] = [
      { ...hqItem("/dashboard/operation-audits"), label: "操作紀錄", permission: "store.audit.read", requiredFeature: FEATURES.STORE_OPERATION_AUDIT },
      { ...entry("/dashboard/plans"), href: course ? "/dashboard/courses?view=plans" : "/dashboard/plans", label: sportsNative ? "收費方式" : course && musicEnabled ? "收費方式" : "方案管理", requiredFeature: FEATURES.PLAN_MANAGEMENT },
      entry("/dashboard/staff"),
    ];
    if (steamfootAddOnsEnabled) management.splice(2,0,{href:"/dashboard/add-ons",label:"附加項目",permission:"add_ons.manage",requiredFeature:FEATURES.ADD_ONS,icon:<ServiceCatalogIcon/>});
    if (course) management.push(
      { ...entry("/dashboard/bookings"), href: "/dashboard/courses?view=catalog", label: (musicEnabled || sportsNative) ? "教學項目" : "課程管理", icon: <ServiceCatalogIcon /> },
      { ...entry("/dashboard/bookings"), href: "/dashboard/courses?view=rooms", label: "空間管理", icon: <LocationIcon /> },
      { ...entry("/dashboard/staff"), href: "/dashboard/teachers", label: musicEnabled ? personnelText("教師管理") : personnelText("教練管理") },
    );
    if (course) {
      // Match the room → course → plan → teacher sequence in first-store setup.
      const setupOrder = [
        "/dashboard/courses?view=rooms",
        "/dashboard/courses?view=catalog",
        "/dashboard/courses?view=plans",
        "/dashboard/teachers",
        "/dashboard/staff",
        "/dashboard/operation-audits",
      ];
      management.sort((a, b) => setupOrder.indexOf(a.href) - setupOrder.indexOf(b.href));
    }
    if (!(course && musicEnabled)) management.push({ ...entry("/dashboard/settings"), href: "/dashboard/image-announcements", label: "圖片公告", permission: "business_hours.view", requiredFeature: undefined });
    if (!course || canOpenCourseSettings) management.push({
      ...entry("/dashboard/settings"),
      href: course ? "/dashboard/courses?view=settings" : "/dashboard/settings",
      permission: course ? "booking.read" : undefined,
    });
    if (course && musicEnabled) {
      management.push({ ...entry("/dashboard/settings"), href:"/dashboard/image-announcements", label: "圖文公告", permission:"business_hours.view", requiredFeature:undefined });
      const order = ["空間管理", "教學項目", "收費方式", personnelText("教師管理"), "人員管理", "圖文公告", "設定"];
      management.sort((a,b) => (order.indexOf(a.label) < 0 ? 99 : order.indexOf(a.label)) - (order.indexOf(b.label) < 0 ? 99 : order.indexOf(b.label)));
    }
    return [
      { id: "store-daily", label: "日常工作", defaultOpen: true, alwaysOpen: true, icon: <></>, items: musicEnabled ? daily.filter(item => !["/dashboard/work-orders", "/dashboard/inventory"].includes(item.href)) : daily },
      { id: "store-management", label: "店務管理", defaultOpen: true, alwaysOpen: true, icon: <></>, items: management },
    ];
  }, [isHqPlatformView, isHqStoreView, isStoreAdminRoute, isAdmin, industryModuleId, musicEnabled, sportsNative, effectiveFeatures, canOpenCourseSettings, personnelText, beautyText, permissions, steamfootAddOnsEnabled]);

  const featureAccess = (item: NavItem) => {
    const features = item.alternativeFeatures ?? (item.requiredFeature ? [item.requiredFeature] : []);
    const enabled = !features.length || features.some(feature => (featureStates[feature] === "ENABLED" || !featureStates[feature]) && (effectiveFeatures[feature] ?? hasFeature(pricingPlan, feature)));
    const state = !features.length ? undefined : enabled ? "ENABLED" as const : features.every(feature => featureStates[feature] === "HIDDEN") ? "HIDDEN" as const : "LOCKED" as const;
    return { enabled, state };
  };
  const accessFor = (item: NavItem) => resolveNavigationAccess({
    hq: isHqPlatformView, owner: isOwner,
    ownerOnly: item.ownerOnly, permission: item.permission, permissions,
    ...featureAccess(item),
  });
  // Determine which groups have visible items and which group contains the active item
  const { visibleGroups, activeGroupId } = (() => {
    const groups = navGroupsToRender.map((group) => {
      const categorizedItems = group.items
        .filter(
          (item) =>
            (item.href !== "/dashboard/operation-audits" || canViewAudit) &&
            !MVP_HIDDEN_ROUTES.includes(item.href) &&
            !previewItems.some(preview => preview.href === item.href) &&
            !(isIframePreview && item.href === "/dashboard/device-preview"),
        )
        .map((item) => ({ item, ...accessFor(item) }));

      const visibleItems = categorizedItems.filter((c) => c.visible);

      // Check if any item in this group is active
      const hasActive = group.items.some(item => isNavigationItemActive(
        item.href, pathname, routeQuery, navGroupsToRender.flatMap(group => group.items.map(item => item.href)),
      ));

      return { group, categorizedItems: visibleItems, hasVisibleItems: visibleItems.length > 0, hasActive };
    }).filter((g) => g.hasVisibleItems);

    const activeGid = groups.find((g) => g.hasActive)?.group.id ?? null;

    return { visibleGroups: groups, activeGroupId: activeGid };
  })();

  // Core stays open; other groups honor defaults, saved choices and the active page.
  const [openGroups, setOpenGroups] = useState<Set<string>>(() => {
    const initial = new Set<string>(navGroupsToRender.filter(group => group.defaultOpen).map(group => group.id));
    if (activeGroupId && activeGroupId !== "core") initial.add(activeGroupId);
    return initial;
  });

  // Restore only explicit choices, then always reveal the active page's group.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(navStateKey);
      if (!saved) return;
      const ids: unknown = JSON.parse(saved);
      if (!Array.isArray(ids) || !ids.every(id => typeof id === "string")) return;
      const next = new Set<string>(ids.filter(id => navGroupsToRender.some(group => group.id === id)));
      if (activeGroupId) next.add(activeGroupId);
      setOpenGroups(next); // eslint-disable-line react-hooks/set-state-in-effect
    } catch { /* Navigation remains usable when storage is unavailable. */ }
  }, [navStateKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-open group when navigating to a page in a collapsed group
  useEffect(() => {
    if (activeGroupId && !openGroups.has(activeGroupId)) {
      setOpenGroups((prev) => new Set(prev).add(activeGroupId)); // eslint-disable-line react-hooks/set-state-in-effect
    }
  }, [activeGroupId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Close mobile sidebar on route change
  useEffect(() => {
    setMobileOpen(false); // eslint-disable-line react-hooks/set-state-in-effect
  }, [rawPathname, routeQuery]);

  // Prevent body scroll when mobile sidebar is open
  useEffect(() => {
    if (mobileOpen) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [mobileOpen]);

  function isActive(href: string) {
    return isNavigationItemActive(href, pathname, routeQuery, navGroupsToRender.flatMap(group => group.items.map(item => item.href)));
  }

  function navHref(href: string) {
    const path = `${dashboardPrefix}${href}`;
    return isIframePreview ? createDevicePreviewUrl(path) : path;
  }

  function toggleGroup(groupId: string) {
    setOpenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
      }
      try { window.localStorage.setItem(navStateKey, JSON.stringify([...next])); } catch { /* Optional preference. */ }
      return next;
    });
  }

  const renderNavItem = (c: { item: NavItem; locked: boolean; status?: string }, options: { indented: boolean }) => {
    const { item, locked, status } = c;

    if (status) return <li key={item.href}><span aria-disabled="true" className="flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-earth-700 opacity-50"><span className="shrink-0">{item.icon}</span><span>{item.label}</span></span></li>;
    if (locked) {
      return (
        <li key={item.href}>
          <LockedNavItem
            label={item.label}
            icon={item.icon}
            collapsed={collapsed}
            targetPlan={item.upgradeTo ?? "BASIC"}
            feature={item.requiredFeature}
          />
        </li>
      );
    }

    const active = isActive(item.href);
    const isHighlighted = item.highlighted && !active;

    return (
      <li key={item.href}>
        <a
          href={navHref(item.href)}
          onClick={(event) => showReadFeedback(event, item.label)}
          // 後台跨頁刻意使用原生導頁。Next 16 的 client navigation 偶發在 RSC
          // 已回 200 後仍不 commit，導致導頁指示永久 pending；完整導頁可確保
          // 每次點擊都由瀏覽器完成並清除舊頁狀態。
          className={`group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
            active
              ? "bg-primary-100 text-primary-800"
              : isHighlighted
                ? "text-amber-700 hover:bg-amber-50 hover:text-amber-900 ring-1 ring-amber-200/60"
                : "text-earth-700 hover:bg-earth-100 hover:text-earth-900"
          } ${options.indented ? "pl-9" : ""}`}
        >
          <span className={`shrink-0 ${
            active ? "text-primary-600"
              : isHighlighted ? "text-amber-500 group-hover:text-amber-700"
              : "text-earth-500 group-hover:text-earth-700"
          }`}>
            {item.icon}
          </span>
          <span>{readingPage === item.label ? "讀取中…" : item.label}</span>
          {isHighlighted && <span className="ml-auto text-xs text-amber-400">&#9733;</span>}
        </a>
      </li>
    );
  };

  const renderNavItemCollapsed = (c: { item: NavItem; locked: boolean; status?: string }) => {
    const { item, locked, status } = c;

    if (status) return <li key={item.href}><span aria-disabled="true" aria-label={item.label} title={item.label} className="flex min-h-11 items-center justify-center rounded-lg px-3 py-2 text-earth-700 opacity-50">{item.icon}</span></li>;
    if (locked) {
      return (
        <li key={item.href}>
          <LockedNavItem
            label={item.label}
            icon={item.icon}
            collapsed={collapsed}
            targetPlan={item.upgradeTo ?? "BASIC"}
            feature={item.requiredFeature}
          />
        </li>
      );
    }

    const active = isActive(item.href);
    return (
      <li key={item.href}>
        <a
          href={navHref(item.href)}
          onClick={(event) => showReadFeedback(event, item.label)}
          className={`group relative flex min-h-11 items-center justify-center rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
            active
              ? "bg-primary-100 text-primary-800"
              : "text-earth-700 hover:bg-earth-100 hover:text-earth-900"
          }`}
          title={item.label}
        >
          <span className={`shrink-0 ${active ? "text-primary-600" : "text-earth-500 group-hover:text-earth-700"}`}>
            {item.icon}
          </span>
        </a>
      </li>
    );
  };

  // The mobile drawer is a navigation overlay, not a compact sidebar. Keep its
  // rendering mode independent from the desktop sidebar's collapse preference.
  const renderNavGroups = (isCollapsed: boolean) => (
    <nav aria-label={isHqPlatformView ? "HQ 功能導覽" : "店舖功能導覽"} className="sidebar-scroll flex flex-1 flex-col overflow-y-auto px-2 py-2">
      {isHqStoreView && <div className="mb-2 border-b border-earth-200 pb-2"><ReturnToHqButton collapsed={isCollapsed} /></div>}
      {readingPage && <NavigationNotice />}
      <div className="space-y-1">
        {visibleGroups.map(({ group, categorizedItems }) => {
          const isCore = group.id === "core" || !!group.alwaysOpen;
          const isOpen = isCore || openGroups.has(group.id);

          return (
            <div key={group.id}>
              {group.alwaysOpen && (isCollapsed ? <div className="mx-3 my-2 border-t border-earth-200" role="separator" aria-label={group.label} /> : <p className="mx-3 mb-1 mt-2 border-t border-earth-100 pt-2 text-sm font-medium text-earth-500">{group.label}</p>)}
              {/* Core group: no header; other groups: collapsible header */}
              {!isCore && (
                <>
                  {isCollapsed ? (
                    <div
                      className="mx-auto my-1 flex h-8 w-8 items-center justify-center rounded-lg text-earth-400 hover:bg-earth-100 hover:text-earth-600 cursor-pointer"
                      title={group.label}
                      aria-label={group.label}
                      aria-expanded={isOpen}
                      onClick={() => toggleGroup(group.id)}
                    >
                      {group.icon}
                    </div>
                  ) : (
                    <>
                      {/* Separator line before collapsible sections */}
                      <div className="mx-3 my-2 border-t border-earth-100" />
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        aria-expanded={isOpen}
                        className="flex w-full items-center gap-2 rounded-lg min-h-11 px-3 py-1.5 text-sm font-semibold text-earth-400 hover:bg-earth-50 hover:text-earth-600 transition-colors"
                      >
                        <span className="shrink-0">{group.icon}</span>
                        <span className="flex-1 text-left">{group.label}</span>
                        <svg
                          className={`h-3 w-3 transition-transform duration-200 ${isOpen ? "rotate-0" : "-rotate-90"}`}
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth={2.5}
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                        </svg>
                      </button>
                    </>
                  )}
                </>
              )}

              {/* Items — core group has no indentation; others are indented */}
              {!isCollapsed && (
                <div className={isCore ? "open" : `nav-group-items ${isOpen ? "open" : ""}`}>
                  <ul className="overflow-hidden space-y-0.5">
                    {categorizedItems.map((c) => renderNavItem(c, { indented: !isCore }))}
                  </ul>
                </div>
              )}

              {/* Collapsed mode: show items as icon-only when group is expanded */}
              {isCollapsed && isOpen && (
                <ul className="space-y-0.5">
                  {categorizedItems.map((c) => renderNavItemCollapsed(c))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );

  const guideEnabled = operationGuidePreview && permissions.length > 0 && (!isHqPlatformView || hqOperationGuide);

  // The studio itself owns the screen. Iframe pages use devicePreview=1 and
  // deliberately retain this shell for real dashboard navigation.
  if (pathname === "/dashboard/device-preview" && !isDevicePreviewMode) {
    return <div className="min-h-dvh bg-earth-50">{children}</div>;
  }

  if (pathname === "/dashboard/cash-drawer" && searchParams.get("cashDrawerPanel") === "1") return <div className="min-h-dvh bg-earth-50">{children}</div>;

  return (
    <OperationGuideShell enabled={guideEnabled} contextPath={`${pathname}${routeQuery ? `?${routeQuery}` : ""}`} access={{ hqScope: hqOperationGuide, fitness: guideFitnessEnabled, music: industryModule === "course" && musicEnabled, module: industryModule, permissions, features: effectiveFeatures, sharedCardState: industryModule === "course" && !musicEnabled ? featureStates.shared_card ?? "HIDDEN" : undefined }}>
    <div data-spa-admin={undefined} className="min-h-dvh bg-earth-50">
      {/* Desktop sidebar — fixed left */}
      <aside
        className={`sidebar-transition ${(industryModule === "spa" || isAdmin) ? "hidden md:flex md:flex-col md:fixed md:inset-y-0 md:z-20" : "hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:z-20"} border-r border-earth-200 bg-white ${
          (industryModule === "spa" || isAdmin) ? (collapsed ? "md:w-(--sidebar-collapsed-width)" : "md:w-(--sidebar-width)") : (collapsed ? "lg:w-(--sidebar-collapsed-width)" : "lg:w-(--sidebar-width)")
        }`}
      >
        <div className="flex h-14 items-center justify-between border-b border-earth-200 px-3">
          {!collapsed && (
            <div className="flex items-center gap-2 min-w-0">
              <Link href={`${dashboardPrefix}/dashboard`} className="text-sm font-bold text-earth-800 truncate" title={headerTitle}>
                {<SteamButlerLogo compact />}
              </Link>
              {industryModule !== "spa" && <PlanBadge plan={pricingPlan} />}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              const next = !collapsed;
              sidebarPreference.current = next;
              setCollapsed(next);
              if (sportsNative) document.cookie = `sports-sidebar-collapsed-v1=${next ? "1" : "0"}; Path=${dashboardPrefix || "/"}; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
            }}
            className={`rounded-lg p-1.5 text-earth-400 hover:bg-earth-100 hover:text-earth-600 shrink-0 ${collapsed ? "mx-auto" : ""}`}
            aria-label={collapsed ? "展開側邊欄" : "收合側邊欄"}
          >
            <svg className={`h-4 w-4 transition-transform ${collapsed ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
            </svg>
          </button>
        </div>
        {!isAdmin && viewMode ? (
          <StoreViewModeSwitcher
            ownStore={viewMode.ownStore}
            descendantStores={viewMode.descendantStores}
            viewedStoreId={viewMode.viewedStoreId}
            multiStoreEnabled={viewMode.multiStoreEnabled}
            collapsed={collapsed}
          />
        ) : null}
        {renderNavGroups(collapsed)}
        {/* Sidebar version footer */}
        <div className="border-t border-earth-100 px-3 py-2 text-center">

          {collapsed ? (
            <span className="text-[9px] text-earth-300">v{APP_VERSION}</span>
          ) : (
            <span className="text-[10px] text-earth-300">v{APP_VERSION} · {process.env.NEXT_PUBLIC_BUILD_ENV || "dev"}</span>
          )}
        </div>
      </aside>

      {/* Mobile overlay */}
      {mobileOpen && (
        <div data-dashboard-navigation-overlay className={"fixed inset-0 z-40 lg:hidden"}>
          <div
            className="absolute inset-0 bg-earth-900/30 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col bg-white shadow-xl">
            <div className="flex h-14 items-center justify-between border-b border-earth-200 px-4">
              <div className="flex items-center gap-2 min-w-0">
                <Link href={`${dashboardPrefix}/dashboard`} className="text-sm font-bold text-earth-800 truncate" title={headerTitle}>
                  {<SteamButlerLogo compact />}
                </Link>
                {industryModule !== "spa" && <PlanBadge plan={pricingPlan} />}
              </div>
              <button
                type="button"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg p-1.5 text-earth-400 hover:bg-earth-100 hover:text-earth-600"
                aria-label="關閉選單"
              >
                <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            {viewMode ? (
              <StoreViewModeSwitcher
                ownStore={viewMode.ownStore}
                descendantStores={viewMode.descendantStores}
                viewedStoreId={viewMode.viewedStoreId}
                multiStoreEnabled={viewMode.multiStoreEnabled}
              />
            ) : null}
            {storeOptions && storeOptions.length > 0 && (
              <StoreSwitcher stores={storeOptions} activeStoreId={activeStoreId ?? null} />
            )}
            {renderNavGroups(false)}

          </aside>
        </div>
      )}

      {/* Main area — offset by sidebar on desktop */}
      <div
        className={`sidebar-transition ${
          (industryModule === "spa" || isAdmin) ? (collapsed ? "md:pl-(--sidebar-collapsed-width)" : "md:pl-(--sidebar-width)") : (collapsed ? "lg:pl-(--sidebar-collapsed-width)" : "lg:pl-(--sidebar-width)")
        }`}
      >
        {/* Header — 層級導向：系統層級 > 店別 > 使用者 */}
        <header data-dashboard-header className="sticky top-0 z-20 flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-earth-200 bg-white/95 px-3 py-1 backdrop-blur-sm sm:px-6">
          {/* Left: hamburger + breadcrumb + single guide entry */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:min-w-64">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className={(industryModule === "spa" || isAdmin) ? "md:hidden min-h-11 min-w-11 shrink-0 rounded-lg p-1.5 text-earth-600 hover:bg-earth-100 hover:text-earth-800" : "lg:hidden min-h-11 min-w-11 shrink-0 rounded-lg p-1.5 text-earth-600 hover:bg-earth-100 hover:text-earth-800"}
              aria-label="開啟選單"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <div className="flex shrink-0 items-center gap-1">
            {!isHqPlatformView && !isIframePreview && cashDrawerStoreId && <CashDrawerShortcut key={cashDrawerStoreId} storeId={cashDrawerStoreId} prefix={dashboardPrefix} />}
            <OperationGuideTrigger />
            <PreviewToolsMenu key={`${activeStoreId ?? storeName}:${industryModuleId}`} storeName={isHqPlatformView ? undefined : activeStoreName ?? undefined} items={previewItems.filter(item => !(isIframePreview && item.href === "/dashboard/device-preview")).map(item => ({ label: item.label, href: navHref(item.href), ...accessFor(item) })).filter(item => item.visible)} />
            </div>
            {industryModule === "course" && trialStatus?.isFree && <details className="relative max-w-full shrink-0">
              <summary className="flex min-h-11 cursor-pointer items-center rounded-lg border border-gold-300 px-3 text-sm text-primary-800">體驗版 · {trialStatus.pendingActivation ? (musicEnabled ? "待啟用" : `待啟用・${trialStatus.trialDays} 天試用`) : trialStatus.trialExpired ? "已到期" : `剩 ${trialStatus.daysRemaining} 天`}{trialStatus.trialExpired ? " · 到期提醒" : ""}</summary>
              <div className="absolute left-0 top-full z-40 mt-2 max-h-[70dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-earth-200 bg-white p-3 shadow-lg"><TrialProgressBar trial={trialStatus}/></div>
            </details>}
            <div className={industryModule === "course" && guideEnabled ? "hidden" : (industryModule === "spa" || isAdmin) ? "md:hidden min-w-0 max-w-full shrink-0 break-words" : guideEnabled ? "hidden" : "lg:hidden min-w-0 max-w-full shrink-0 break-words"}>
              {<DashboardBreadcrumb mobile />}
            </div>
            <div className={"hidden lg:block"}>
              <DashboardBreadcrumb />
            </div>
          </div>

          {/* Right: store context + user menu */}
          <div className="flex max-w-full flex-wrap items-center gap-2 self-start sm:self-auto sm:gap-3 shrink-0">
            {!isHqPlatformView && industryModule==="course" && courseNoticeStoreId && permissions.includes("booking.read") && <CourseStoreNoticeBell key={courseNoticeStoreId} storeId={courseNoticeStoreId} initialEnabled={noticeInitiallyEnabled} initialSummary={initialNoticeSummary}/> }
            {!isHqPlatformView && industryModule==="steamfoot" && courseNoticeStoreId && permissions.includes("booking.read") && <SteamfootStoreNoticeBell key={courseNoticeStoreId} storeId={courseNoticeStoreId} initialEnabled={noticeInitiallyEnabled} initialSummary={initialNoticeSummary}/> }
            {!isHqPlatformView && industryModule==="beauty" && noticeInitiallyEnabled && courseNoticeStoreId && permissions.includes("booking.read") && <BeautyStoreNoticeBell key={courseNoticeStoreId} storeId={courseNoticeStoreId} initialEnabled={noticeInitiallyEnabled} initialSummary={initialNoticeSummary}/> }
            {/* Store context indicator */}
            {isAdmin ? (
              /* ADMIN: HQ label + store switcher */
              <div className="hidden sm:flex items-center gap-1.5">
                <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-0.5">
                  {isHqStoreView ? "店舖後台" : "HQ 總部・全部店舖"}
                </span>
                {storeOptions && storeOptions.length > 0 && (
                  <StoreSwitcher
                    stores={storeOptions}
                    activeStoreId={activeStoreId ?? null}
                    inline
                  />
                )}
              </div>
            ) : activeStoreName ? (
              /* OWNER/STAFF: 固定店名 */
              <span className="hidden sm:inline-flex items-center gap-1 text-xs text-earth-500">
                <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 21v-7.5a.75.75 0 01.75-.75h3a.75.75 0 01.75.75V21m-4.5 0H2.36m11.14 0H18m0 0h3.64m-1.39 0V9.349m-16.5 11.65V9.35m0 0a3.001 3.001 0 003.75-.615A2.993 2.993 0 009.75 9.75c.896 0 1.7-.393 2.25-1.016a2.993 2.993 0 002.25 1.016c.896 0 1.7-.393 2.25-1.016a3.001 3.001 0 003.75.614m-16.5 0a3.004 3.004 0 01-.621-4.72L4.318 3.44A1.5 1.5 0 015.378 3h13.243a1.5 1.5 0 011.06.44l1.19 1.189a3 3 0 01-.621 4.72" />
                </svg>
                <span className="font-medium text-earth-700">{activeStoreName}</span>
                <span className="text-earth-400">後台</span>
              </span>
            ) : null}

            {/* Divider */}
            <div className="hidden sm:block h-5 w-px bg-earth-200" />

            {/* User menu */}
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen(!userMenuOpen)}
                className="flex min-h-11 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-earth-600 hover:bg-earth-50 hover:text-earth-800 transition-colors"
              >
                <span className="hidden sm:inline max-w-[120px] truncate">{userName}</span>
                <span className="rounded-md bg-primary-100 px-1.5 py-0.5 text-[10px] font-medium text-primary-700 sm:text-xs">
                  {roleLabel}
                </span>
                <svg className={`h-3 w-3 text-earth-400 transition-transform ${userMenuOpen ? "rotate-180" : ""}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 top-full mt-1 w-48 overflow-hidden rounded-lg border border-earth-200 bg-white shadow-lg z-30">
                  {/* User info */}
                  <div className="border-b border-earth-100 px-3 py-2">
                    <p className="text-xs font-medium text-earth-800 truncate">{userName}</p>
                    <p className="text-[10px] text-earth-400">{isAdmin ? "系統管理者" : roleLabel}</p>
                  </div>
                  {/* Mobile-only: show store context */}
                  {(isAdmin || activeStoreName) && (
                    <div className="sm:hidden border-b border-earth-100 px-3 py-2">
                      <p className="text-[10px] text-earth-400">
                        {isAdmin ? "HQ 總部後台" : `${activeStoreName} 後台`}
                      </p>
                    </div>
                  )}
                  {/* Menu items */}
                  <div className="py-1">
                    <button
                      type="button"
                      onClick={() => { setUserMenuOpen(false); setPwModalOpen(true); }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-earth-600 hover:bg-earth-50"
                    >
                      <svg className="h-3.5 w-3.5 text-earth-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
                      </svg>
                      修改密碼
                    </button>
                    {logoutButton}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Content */}

        <main data-dashboard-content className="box-border w-full min-w-0 px-4 py-3 sm:px-6 lg:px-8">

          {industryModule !== "course" && trialStatus && trialStatus.isFree && (trialStatus.course || trialStatus.stage !== "normal") && (
            <div className="mb-3">
              <TrialProgressBar trial={trialStatus} />
            </div>
          )}
          <RightSheetHost>{notices}{children}</RightSheetHost>
        </main>

        <BuildFooter />
      </div>

      {/* 修改密碼 Modal — 只有開啟時才掛載，避免每次切頁都 hydrate / 載入 chunk */}
      {pwModalOpen && (
        <ChangePasswordModal
          open={pwModalOpen}
          onClose={() => setPwModalOpen(false)}
        />
      )}
    </div>
    </OperationGuideShell>
  );
}

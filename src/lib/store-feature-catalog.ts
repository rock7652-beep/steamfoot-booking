import type {
  PricingPlan,
  StoreFeatureEntitlementSource,
  StoreFeatureEntitlementStatus,
} from "@prisma/client";
import {
  FEATURES,
  PRICING_PLAN_INFO,
  hasFeature,
  type FeatureKey,
} from "@/lib/feature-flags";
import { resolveEffectiveEntitlement } from "@/lib/effective-entitlement";

export type StoreFeatureCatalogItem = {
  key: FeatureKey;
  label: string;
  module: string;
  description: string;
};

/** Retired entitlement codes are retained as data, never mapped to an active grant. */
export function isRetiredStoreFeature(feature: string): boolean {
  return feature === FEATURES.ADVANCED_REPORTS;
}

export const STORE_FEATURE_CATEGORIES = [
  "顧客經營",
  "營運",
  "分析",
  "健康",
  "展店",
] as const;

export type StoreFeatureEntitlementSnapshot = {
  status: StoreFeatureEntitlementStatus;
  source: StoreFeatureEntitlementSource;
  startsAt: Date | null;
  expiresAt: Date | null;
};

export type StoreFeatureDisplayState = {
  effectiveAllowed: boolean;
  statusLabel: string;
  statusClass: string;
  sourceLabel: string;
};

export const MANAGEABLE_STORE_FEATURES: StoreFeatureCatalogItem[] = [
  {key:FEATURES.BEAUTY_SERVICE_ADD_ONS,label:"加做服務",module:"營運",description:"僅美業。總部獨立開通，門市另可啟用；每位顧客各選加做，可增加金額與時間。關閉保留原預約、款項及退款。"},
  { key: FEATURES.ADD_ONS, label: "附加項目", module: "營運", description: "需總部獨立開通，門市另可決定是否啟用。隱藏、鎖定或停用停止新增選購；保留設定、既有訂單與原權限下的收退款。非美業附加項目不增加時間。" },
  { key: FEATURES.STORE_OPERATION_AUDIT, label: "門市操作紀錄", module: "營運", description: "預設隱藏，須總部獨立開通。僅本店有效 OWNER 可查看門市業務操作；不含登入、安全、總部事件或完整私人備註。關閉、隱藏或到期不停止記錄，不刪除歷史。總部切店同樣依此開關。" },
  { key: FEATURES.SHARED_CARD, label: "運動共卡", module: "營運", description: "僅運動課程。啟用後仍須逐方案允許共卡；鎖定或隱藏停止新增成員及同行，既有成員使用、取消、點名、更正、退款與紀錄保留在原方案。未覆寫時需總部開通；舊店先經核准初始化明確授權，資格不隨方案開關改變。限時覆寫未開始或到期會停止新增共享，不自動回復。" },
  { key: FEATURES.WORK_ORDERS, label: "工單管理", module: "營運", description: "獨立管理鋼琴調音、管樂與弦樂器維修保養、吉他維修保養，以及其他施工與服務案件。預設未付款，處理進度與付款分開；支援顧客／店家雙聯列印；加入商品材料及扣庫存須搭配已開通的進銷存及相應人員權限，收款紀錄共用。各付費方案皆額外加購 NT$800／月；HQ 可獨立開通、關閉或隱藏，不依進銷存開關。關閉或加購到期保留資料。" },
  { key: FEATURES.FRONTEND_PREVIEW, label: "前台預覽", module: "營運", description: "完整功能試用內含；一般方案需另行開通。依後台權限查看會員與工作前台，預覽不儲存、不發通知。" },
  { key: FEATURES.DEVICE_PREVIEW, label: "裝置預覽", module: "營運", description: "依原權限預覽介面，隱藏或鎖定不變更顧客入口與資料。" },
  { key: FEATURES.CUSTOMER_LABELS, label: "顧客標籤", module: "顧客", description: "三個付費方案皆內含，不占選配名額。全模組共用分類、固定配色與顧客快速標記；關閉保留資料。" },
  {
    // Full single-store trials include Digital Butler; paid plans still
    // require an explicit HQ grant. Conversation activation remains separate.
    key: FEATURES.DIGITAL_BUTLER,
    label: "LINE 自動回覆",
    module: "顧客",
    description: "LINE 與 Messenger 自動回覆對話、名單與真人客服交接。",
  },
  { key: FEATURES.MESSENGER_AI, label: "Messenger AI 客服", module: "顧客", description: "需同時開通 AI 數位管家。店家自行授權粉專及驗證收發，確認開啟後才對外回覆。隱藏或鎖定停止公開 AI 回覆，保留連線。" },
  { key: FEATURES.AI_BUTLER, label: "AI 數位管家", module: "顧客", description: "獨立 AI 產品，不隨 SaaS 方案或體驗版開通，須總部單獨開通；未開通的店家 SaaS 功能完全不受影響。開通後由門市設定開關、服務時間、服務方式、工作權限與門市知識。隱藏或鎖定停止 AI 服務，保留設定。與「LINE 自動回覆」名單流程分開。" },
  {
    key: FEATURES.CUSTOMER_CARE,
    label: "顧客經營",
    module: "顧客",
    description: "待追蹤顧客、好久不見、堂數偏低、方案快到期與追蹤紀錄。額外加購原價 NT$500／月；專業版與展店版內含。",
  },
  {
    key: FEATURES.LINE_REMINDER,
    label: "LINE 提醒",
    module: "顧客",
    description: "三個付費方案皆內含，不占選配名額。預約提醒規則與 LINE 訊息發送；LINE 訊息等外部費用另計。",
  },
  {
    key: FEATURES.MEMBER_PORTAL,
    label: "LINE 顧客入口（LIFF）",
    module: "顧客",
    description: "體驗版與三個付費方案內含；顧客可自行預約、取消與查詢方案堂數。保留門市獨立開關，其他模組依各自權限運作。",
  },
  {
    key: FEATURES.REFERRAL_SHARE,
    label: "推薦分享",
    module: "顧客",
    description: "官方分享模板、店家自訂文案、收藏、最近使用、LINE 分享與推薦追蹤。",
  },
  {
    key: FEATURES.CASH_DRAWER,
    label: "現金抽屜",
    module: "營運",
    description: "每日現金抽屜開關帳與現金流盤點。基本版與資料匯出免費 2 選 1，另一項額外加購原價 NT$500／月；專業版與展店版內含。",
  },
  {
    key: FEATURES.SERVICE_FEE_CALCULATOR,
    label: "月結管理",
    module: "營運",
    description: "每月服務金額、固定月費、分潤、加扣項與月結紀錄，適合合作結算。基本版額外加購原價 NT$800／月；專業版與健康追蹤、課程候補免費 3 選 1，超出名額再加購；展店版內含。",
  },
  {
    key: FEATURES.COURSE_WAITLIST,
    label: "課程候補",
    module: "營運",
    description: "課程滿班後依順位候補、自動遞補與 LINE 通知。適用音樂、運動等課程模組。基本版額外加購原價 NT$500／月；專業版與健康追蹤、月結管理免費 3 選 1，超出名額再加購；展店版內含；店家另可設定是否啟用候補。",
  },
  { key: FEATURES.INVENTORY, label: "進銷存管理", module: "營運", description: "商品、進貨、銷貨與庫存管理。各付費方案皆額外加購 NT$800／月，不列入免費選配或展店版內含。隱藏或鎖定保留資料。" },
  {
    key: FEATURES.DATA_EXPORT,
    label: "資料匯出",
    module: "營運",
    description: "匯出顧客、交易與營運資料。基本版與現金抽屜免費 2 選 1，另一項額外加購原價 NT$500／月；專業版與展店版內含，不占免費任選名額。保留門市獨立開關及人員匯出權限。",
  },
  {
    key: FEATURES.BASIC_REPORTS,
    label: "分析",
    module: "分析",
    description: "基本版加購原價 NT$500／月；專業版與展店版內含，不占選配名額。保留門市獨立開關。查看來客、營收、轉換、回店與趨勢；關閉保留歷史資料。",
  },
  {
    key: FEATURES.AI_HEALTH_SUMMARY,
    label: "健康評估與體態追蹤",
    module: "健康",
    description: "適合有量測與體態追蹤需求的店家。基本版額外加購原價 NT$500／月；專業版與月結管理、課程候補免費 3 選 1，超出名額再加購；展店版內含。量測紀錄、歷史數據與變化趨勢；控制顧客 LIFF 與店長後台健康功能。關閉不刪除歷史資料，不作醫療診斷。",
  },
  {
    key: FEATURES.MULTI_STORE,
    label: "母子店／多店",
    module: "展店",
    description: "跨店管理、母子店關係與跨店檢視。",
  },
];

export function getStoreFeatureCategory(feature: StoreFeatureCatalogItem): string {
  return feature.module === "顧客" ? "顧客經營" : feature.module;
}

const FEATURE_LABELS = new Map(
  MANAGEABLE_STORE_FEATURES.map((feature) => [feature.key, feature.label]),
);

const SOURCE_LABELS: Record<StoreFeatureEntitlementSource, string> = {
  ADDON: "加購",
  MANUAL: "手動開通",
  PROMO: "試用 / 優惠",
  HQ_OVERRIDE: "總部覆寫",
};

export function getStoreFeatureLabel(feature: FeatureKey): string {
  return FEATURE_LABELS.get(feature) ?? feature;
}

export function getStoreFeatureSourceLabel(
  source: StoreFeatureEntitlementSource,
): string {
  return SOURCE_LABELS[source] ?? source;
}

export function resolveStoreFeatureDisplayState(
  plan: PricingPlan,
  feature: FeatureKey,
  entitlement: StoreFeatureEntitlementSnapshot | null,
  now: Date = new Date(),
): StoreFeatureDisplayState {
  if (feature === FEATURES.STORE_OPERATION_AUDIT) {
    const enabled = entitlement?.status === "ENABLED" && (!entitlement.startsAt || entitlement.startsAt <= now) && (!entitlement.expiresAt || entitlement.expiresAt > now);
    return { effectiveAllowed: enabled, statusLabel: enabled ? "啟用" : "隱藏", statusClass: enabled ? "bg-green-50 text-green-700" : "bg-earth-100 text-earth-600", sourceLabel: entitlement ? getStoreFeatureSourceLabel(entitlement.source) : "需總部獨立開通" };
  }
  const baseAllowed = hasFeature(plan, feature);
  const resolution = resolveEffectiveEntitlement(baseAllowed, entitlement, now);
  if (resolution.source === "PLAN_DEFAULT") {
    return {
      effectiveAllowed: resolution.enabled,
      statusLabel: resolution.enabled ? "可用" : "未開通",
      statusClass: resolution.enabled
        ? "bg-green-50 text-green-700"
        : "bg-earth-100 text-earth-500",
      sourceLabel: feature===FEATURES.BEAUTY_SERVICE_ADD_ONS?"需總部獨立開通":resolution.enabled ? PRICING_PLAN_INFO[plan].label : "跟隨方案",
    };
  }

  if (resolution.source === "NOT_STARTED") {
    return {
      effectiveAllowed: baseAllowed,
      statusLabel: "尚未開始",
      statusClass: "bg-blue-50 text-blue-700",
      sourceLabel: `${getStoreFeatureSourceLabel(entitlement!.source)}（回到方案）`,
    };
  }

  if (resolution.source === "EXPIRED") {
    return {
      effectiveAllowed: baseAllowed,
      statusLabel: "已過期",
      statusClass: "bg-amber-50 text-amber-700",
      sourceLabel: `${getStoreFeatureSourceLabel(entitlement!.source)}（回到方案）`,
    };
  }

  if (resolution.source === "HIDDEN" || resolution.source === "LOCKED" || resolution.source === "DISABLED") {
    return {
      effectiveAllowed: false,
      statusLabel: resolution.source === "HIDDEN" ? "隱藏" : "鎖定",
      statusClass: "bg-earth-100 text-earth-600",
      sourceLabel: getStoreFeatureSourceLabel(entitlement!.source),
    };
  }

  return {
    effectiveAllowed: resolution.enabled,
    statusLabel: "啟用",
    statusClass: "bg-green-50 text-green-700",
    sourceLabel: getStoreFeatureSourceLabel(entitlement!.source),
  };
}

/** Applicability is separate from entitlement state; Beauty controls never appear on other modules. */
export function getManageableStoreFeatures(industry:string,supportsSharedCard:boolean){
 return MANAGEABLE_STORE_FEATURES.filter(feature=>(feature.key!==FEATURES.SHARED_CARD||supportsSharedCard)&&(feature.key!==FEATURES.BEAUTY_SERVICE_ADD_ONS||industry==='BEAUTY'));
}

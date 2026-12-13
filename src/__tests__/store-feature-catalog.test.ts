import { describe, expect, it } from "vitest";
import { FEATURES } from "@/lib/feature-flags";
import {
  getStoreFeatureLabel,
  getStoreFeatureCategory,
  MANAGEABLE_STORE_FEATURES,
  STORE_FEATURE_CATEGORIES,
} from "@/lib/store-feature-catalog";

describe("store feature catalog", () => {
  it("shows service_fee_calculator as 月結管理 without changing the feature key", () => {
    const feature = MANAGEABLE_STORE_FEATURES.find(
      (item) => item.key === FEATURES.SERVICE_FEE_CALCULATOR,
    );

    expect(feature).toMatchObject({
      key: "service_fee_calculator",
      label: "月結管理",
      module: "營運",
      description: expect.stringContaining("專業版與健康追蹤、課程候補免費 3 選 1"),
    });
    expect(getStoreFeatureLabel(FEATURES.SERVICE_FEE_CALCULATOR)).toBe("月結管理");
  });

  it("groups and orders the HQ feature catalog without changing feature keys", () => {
    const grouped = Object.fromEntries(
      STORE_FEATURE_CATEGORIES.map((category) => [
        category,
        MANAGEABLE_STORE_FEATURES.filter(
          (feature) => getStoreFeatureCategory(feature) === category,
        ).map((feature) => feature.key),
      ]),
    );

    expect(grouped).toEqual({
      顧客經營: ["customer_labels", "digital_butler", "messenger_ai", "ai_butler", "customer_care", "line_reminder", "member_portal", "referral_share"],
      營運: ["beauty_service_add_ons",
      "add_ons", "store_operation_audit", "shared_card", "work_orders", "frontend_preview", "device_preview", "cash_drawer", "service_fee_calculator", "course_waitlist", "inventory", "data_export"],
      分析: ["basic_reports"],
      健康: ["ai_health_summary"],
      展店: ["multi_store"],
    });
  });

  it("makes Digital Butler HQ-manageable without granting it by plan", () => {
    const feature = MANAGEABLE_STORE_FEATURES.find(
      (item) => item.key === FEATURES.DIGITAL_BUTLER,
    );

    expect(feature).toMatchObject({
      key: "digital_butler",
      label: "LINE 自動回覆",
      module: "顧客",
    });
    expect(getStoreFeatureLabel(FEATURES.DIGITAL_BUTLER)).toBe("LINE 自動回覆");
    expect(MANAGEABLE_STORE_FEATURES.map((item) => item.key)).not.toContain("not_a_feature");
  });

  it("keeps analysis display names and technical identifiers aligned", () => {
    expect(FEATURES.BASIC_REPORTS).toBe("basic_reports");
    expect(FEATURES.ADVANCED_REPORTS).toBe("advanced_reports");
    expect(getStoreFeatureLabel(FEATURES.BASIC_REPORTS)).toBe("分析");
    expect(MANAGEABLE_STORE_FEATURES.some((item) => item.key === FEATURES.ADVANCED_REPORTS)).toBe(false);
  });

  it("shows ai_health_summary as 健康評估 without changing the feature key", () => {
    const feature = MANAGEABLE_STORE_FEATURES.find(
      (item) => item.key === FEATURES.AI_HEALTH_SUMMARY,
    );

    expect(feature).toMatchObject({
      key: "ai_health_summary",
      label: "健康評估與體態追蹤",
      module: "健康",
      description:
        expect.stringContaining("專業版與月結管理、課程候補免費 3 選 1"),
    });
    expect(getStoreFeatureLabel(FEATURES.AI_HEALTH_SUMMARY)).toBe("健康評估與體態追蹤");
  });
});

it('keeps beauty-specific controls out of other HQ store modules',async()=>{
 const {getManageableStoreFeatures}=await import('@/lib/store-feature-catalog');
 expect(getManageableStoreFeatures('BEAUTY',false).some(f=>f.key==='beauty_service_add_ons')).toBe(true);
 for(const industry of ['STEAMFOOT','COURSE']){const features=getManageableStoreFeatures(industry,true);expect(features.some(f=>f.key==='beauty_service_add_ons')).toBe(false);expect(features.some(f=>f.key==='add_ons')).toBe(true);}
});

import { getStoreFeatureLabel } from "@/lib/store-feature-catalog";
import type { FeatureKey } from "@/lib/feature-flags";

/** Ops incident code for a store feature whose end date has passed. */
export const FEATURE_EXPIRED = "FEATURE_EXPIRED";
const SOURCE = "門市功能 · ";
const MODULES: Record<string, string> = { "business.music": "音樂模組", "business.fitness": "運動舞蹈模組" };

export const featureExpiryLabel = (featureKey: string) => MODULES[featureKey] ?? getStoreFeatureLabel(featureKey as FeatureKey);
export const featureExpirySource = (featureKey: string) => SOURCE + featureKey;
export const featureOfSource = (source: string) => (source.startsWith(SOURCE) ? source.slice(SOURCE.length) : source);

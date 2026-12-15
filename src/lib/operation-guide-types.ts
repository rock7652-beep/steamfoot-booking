import type { FeaturePresentationState } from "./effective-entitlement";
import type { FeatureKey } from "./feature-flags";
import type { PermissionCode } from "./permissions";

export interface GuideAccess {
  module: "steamfoot" | "spa" | "course" | "beauty";
  music?: boolean;
  /** Explicit store entitlement; undefined only for unscoped catalog readers. */
  fitness?: boolean;
  /** Server-resolved HQ scope; permission filters still apply. */
  hqScope?: boolean;
  /** Sports presentation only; omitted for music and other module guides. */
  sharedCardState?: FeaturePresentationState;
  permissions: readonly string[];
  features: Partial<Record<FeatureKey, boolean>>;
}
export interface GuideCategory { id: string; label: string; routes: string[] }
export interface OperationGuide {
  /** Approved for generic public directions only. No tenant rights or private metadata. */
  publicHelp?: boolean;
  /** End before any steps that require an authenticated account. */
  publicStepLimit?: number;
  kind: "howto" | "explanation" | "troubleshooting";
  answer: string;
  additionalPermissions?: readonly PermissionCode[];
  references?: readonly { guideId: string; label: string }[];
  id: string; category: string; title: string; summary: string; keywords: string;
  path: string; steps: readonly string[]; important: string; success: string; details: readonly string[];
  modules: readonly GuideAccess["module"][]; permission: PermissionCode | ""; feature: FeatureKey | null;
  sources: readonly string[]; verification: "source-reviewed";
}

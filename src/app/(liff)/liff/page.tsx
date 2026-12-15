import { taggedHealthState } from "@/lib/liff/entry-trace";
import { renderProviderBridge } from "./provider-join/render-provider-bridge";
import { notFound } from "next/navigation";
import { resolveCentralMemberLiffId, resolveStoreSlugForLiff } from "@/lib/store-resolver";
import { liffMessages } from "@/lib/liff/messages";
import { readLiffPublicContext } from "@/server/queries/liff-public-context";
import { LiffShell } from "./liff-shell";
import { publicTrialPrimaryIntent } from "@/lib/liff/public-trial-intent";
import { renderLiffResume } from "./resume/render-resume";
import PublicTrialLiffPage from "./public-trial/page";

/**
 * /s/[storeSlug]/liff — LIFF MVP shell（PR-A）。
 *
 * 流程：
 *   1. resolveStoreSlugForLiff() → 從 proxy x-store-slug header / store-slug cookie 取 slug
 *      - 皆無 → NotOpenForLiff「無法確認分店」（PR-E2：不再靜默 fallback zhubei）
 *   2. resolveStorePresentation → 取得 {name, liffId, contactUrl, address, mapUrl}（PR-E）
 *      - store 找不到 → NotOpenForLiff「找不到分店」
 *      - liffId 為 null → NotOpenForLiff「尚未開通」
 *   3. 把 storeName / liffId / contactUrl 傳給 client shell；shell 跑 liff.init() 顯示三態
 *
 * 本頁刻意 *不* 做：
 *   - 不查 customer / NextAuth session
 *   - 不寫任何 DB
 *   - 不接預約、不接 onboarding（PR-C/D）
 */

export const dynamic = "force-dynamic";

export default async function LiffEntryPage({ searchParams }: {
  searchParams: Promise<{ "liff.state"?: string | string[] }>;
}) {
  const intent = publicTrialPrimaryIntent((await searchParams)["liff.state"]);
  if (intent.kind === "invalid") notFound();
  if (intent.kind === "resume") return renderLiffResume(intent, true);
  // LINE's primary redirect for the store's central LIFF at /provider-join.
  if (intent.kind === "provider-bridge") return renderProviderBridge();
  if (intent.kind === "trial") {
    return PublicTrialLiffPage({ searchParams: Promise.resolve({ bookingStore: intent.bookingStore }) });
  }
  const storeSlug = await resolveStoreSlugForLiff();
  if (!storeSlug) {
    return <NotOpenForLiff message={liffMessages.error.cannotConfirmStore} />;
  }

  if (taggedHealthState((await searchParams)["liff.state"])) {
    console.info("[liff-entry-request]", { source: "rich_menu", page: "health", stage: "primary" });
  }
  const context = await readLiffPublicContext(storeSlug);
  const presentation = context?.store;
  if (!presentation) {
    // PR-E2：店不存在 → notFound() → render (liff)/not-found.tsx
    // 視覺刻意與 NotOpenForLiff 區隔（URL 錯 ≠ LIFF 服務問題）
    notFound();
  }
  const liffId = await resolveCentralMemberLiffId(storeSlug);
  if (!liffId) {
    return <NotOpenForLiff message={`${presentation.name} 尚未開通 LINE Mini App`} />;
  }
  const industryModule = context.industry;
  const healthAssessmentEnabled = context.healthEnabled;

  return (
    <LiffShell
      announcementItems={context.announcementItems}
      storeName={presentation.name}
      storeSlug={presentation.slug}
      liffId={liffId}
      contactUrl={presentation.contactUrl}
      healthAssessmentEnabled={healthAssessmentEnabled}
      terminology={industryModule.customer}
      memberDataSource={industryModule.id}
      bookingHref={
        undefined
      }
    />
  );
}

function NotOpenForLiff({ message }: { message: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-16 text-center">
      <h1 className="text-xl font-semibold text-earth-900">LINE Mini App</h1>
      <p className="text-sm text-earth-600">{message}</p>
      <p className="text-xs text-earth-500">請洽分店人員或回到分店首頁。</p>
    </div>
  );
}

import { notFound } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { checkPermission } from "@/lib/permissions";
import { getActiveStoreForRead } from "@/lib/store";
import { requireDigitalButlerEntitlement } from "@/lib/digital-butler-entitlement";
import {
  hasCompleteDigitalButlerLeadCollection,
  isLeadCollectionTrigger,
} from "@/lib/digital-butler-lead-collection-upgrade";
import { prisma } from "@/lib/db";
import { DigitalButlerService } from "@/server/services/digital-butler";
import { SettingsReturnLink as Link } from "@/components/settings/settings-navigation";
import { PageHeader, PageShell } from "@/components/desktop";
import { DigitalButlerFlowEditor } from "./flow-editor";

export default async function DigitalButlerSettingsPage() {
  const user = await getCurrentUser();
  if (!user || !(await checkPermission(user.role, user.staffId, "plans.edit"))) notFound();
  const storeId = await getActiveStoreForRead(user);
  if (!storeId) notFound();
  await requireDigitalButlerEntitlement(storeId).catch(() => notFound());
  const flows = await new DigitalButlerService().listFlows(storeId);
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: { name: true, slug: true, industryModule: true } });
  if (!store) notFound();
  const canUpgradeLeadCollection = store.industryModule !== "COURSE" && (user.role === "OWNER" || user.role === "ADMIN")
    && flows.some((flow) => flow.enabled && flow.status === "PUBLISHED" && flow.publishedVersion
      && isLeadCollectionTrigger(flow.publishedVersion.definition)
      && !hasCompleteDigitalButlerLeadCollection(flow.publishedVersion.definition));

  return (
    <PageShell>
      <PageHeader
        title="LINE 自動回覆"
        subtitle="建立 LINE 自動互動流程；草稿不會影響已發布版本"
        actions={
          <Link
            href={store.industryModule === "COURSE" ? "/dashboard/courses?view=settings&section=notifications" : "/dashboard/settings?section=notifications"}
            className="rounded-lg border border-earth-200 px-3 py-1.5 text-xs font-medium text-earth-600"
          >
            ← 返回設定
          </Link>
        }
      />
      <DigitalButlerFlowEditor
        key={storeId}
        storeId={storeId}
        flows={flows}
        courseMode={store.industryModule === "COURSE"}
        leadCollectionUpgrade={canUpgradeLeadCollection ? { storeName: store.name, storeSlug: store.slug } : null}
      />
    </PageShell>
  );
}

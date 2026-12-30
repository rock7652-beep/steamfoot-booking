import { purgeExpiredBrandMemory } from "@/server/services/brand-ai-memory";
import { isPreviewExternalIntegrationBlocked } from "@/lib/runtime-env";
import { withOpsHeartbeat } from "@/server/services/ops-heartbeat";
export const dynamic = "force-dynamic";
// Includes reading up to 3 announcement images.
export const maxDuration = 120;
async function run(request: Request) {
  if (
    !process.env.CRON_SECRET ||
    request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`
  )
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (isPreviewExternalIntegrationBlocked())
    return Response.json({ error: "Production only" }, { status: 403 });
  try {
    // Brand and store AI short-term memory share the same expiry sweep.
    const deleted = await purgeExpiredBrandMemory();
    const storeDeleted = await import("@/server/services/store-ai-line")
      .then((m) => m.purgeExpiredStoreAiConversations()).catch(() => null);
    // D long-term memory: a member's preferences unused for 180 days (and earlier refusals) are removed here too.
    const memoriesDeleted = await import("@/server/services/store-ai-customer-memory")
      .then((m) => m.purgeExpiredStoreAiMemories()).catch(() => null);
    // Customer needs the store already handled are kept 180 days, then removed with the same sweep.
    const requestsDeleted = await import("@/server/services/store-customer-requests")
      .then((m) => m.purgeHandledCustomerRequests()).catch(() => null);
    // Same 10-minute schedule: read existing announcements of stores whose AI is live, and retry failures
    // (at most 3 images per run, so the sweep stays short).
    await import("@/server/services/announcement-insights").then((m) => m.sweepAnnouncementInsights()).catch(() => null);
    // Same response shape (a single count): brand plus store expired rows plus handled requests.
    return Response.json({ deleted: deleted + (storeDeleted ?? 0) + (memoriesDeleted ?? 0) + (requestsDeleted ?? 0) });
  } catch {
    return Response.json({ error: "Memory cleanup failed" }, { status: 500 });
  }
}

export const GET = withOpsHeartbeat("brand-ai-memory-cleanup", 10, run);

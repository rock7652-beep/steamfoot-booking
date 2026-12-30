import {digitalManagerCronPreviewScope} from "../../../../../scripts/digital-manager-cron-preview-scope.mjs";
import { NextRequest, NextResponse } from "next/server";
import { runStoreManagerReports } from "@/server/services/daily-action-digest";
import { runResponse, thrownRun, withOpsHeartbeat } from "@/server/services/ops-heartbeat";

export const dynamic = "force-dynamic";

async function run(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error("[StoreManagerReportCron] CRON_SECRET not configured");
    return NextResponse.json({ error: "Cron secret not configured" }, { status: 500 });
  }

  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try { digitalManagerCronPreviewScope(); } catch { return NextResponse.json({error:"Unauthorized"},{status:401}); }
  try {
    const result = await runStoreManagerReports();
    return runResponse(result, { sent: result.storesNotified, skipped: result.storesSkipped, failures: result.failures });
  } catch (error) {
    console.error("[StoreManagerReportCron] failed", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Unknown error", run: thrownRun(error) },
      { status: 500 },
    );
  }
}

export const GET = withOpsHeartbeat("store-manager-report", 1440, run);

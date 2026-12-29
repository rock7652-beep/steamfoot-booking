import { NextRequest, NextResponse } from "next/server";
import { runHumanSupportFinalReminders } from "@/server/services/human-support-handoff";
import { withOpsHeartbeat } from "@/server/services/ops-heartbeat";

export const dynamic = "force-dynamic";

async function run(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error("[HumanSupportReminderCron] CRON_SECRET not configured");
    return NextResponse.json({ error: "Cron secret not configured" }, { status: 500 });
  }

  if (request.headers.get("authorization") !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await runHumanSupportFinalReminders();
    return NextResponse.json(
      { ok: result.failed === 0, ...result },
      { status: result.failed === 0 ? 200 : 500 },
    );
  } catch (error) {
    console.error("[HumanSupportReminderCron] failed", error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : "Unknown error" },
      { status: 500 },
    );
  }
}

export const GET = withOpsHeartbeat("human-support-reminders", 5, run);

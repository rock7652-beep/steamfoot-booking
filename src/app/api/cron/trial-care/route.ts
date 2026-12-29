import { runTrialCare } from "@/server/services/trial-care";
import { withOpsHeartbeat } from "@/server/services/ops-heartbeat";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
async function run(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const started = Date.now();
  const result = await runTrialCare();
  // E6-AI 自動關懷沿用同一排程（不新增排程），須在 55 秒內全部完成（上限 60 秒）；時間不足就不開始下一位。失敗不影響體驗後關懷的結果。
  const careAutomation = await import("@/server/services/care-automation")
    .then((m) => m.runCareAutomation({ deadline: started + 55_000 }))
    .catch((error) => { console.error(JSON.stringify({ event: "care_automation_run_failed", error: error instanceof Error ? error.name : "UnknownError" })); return { failed: 1 }; });
  return Response.json({ ...result, careAutomation }, { status: result.failed ? 500 : 200 });
}

export const GET = withOpsHeartbeat("trial-care", 5, run);

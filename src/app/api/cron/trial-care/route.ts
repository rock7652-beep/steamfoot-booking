import { runTrialCare } from "@/server/services/trial-care";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const started = Date.now();
  const result = await runTrialCare();
  // E6-AI 自動關懷沿用同一排程（不新增排程）；45 秒後不再開始新的顧客。失敗不影響體驗後關懷的結果。
  const careAutomation = await import("@/server/services/care-automation")
    .then((m) => m.runCareAutomation({ deadline: started + 45_000 }))
    .catch((error) => { console.error(JSON.stringify({ event: "care_automation_run_failed", error: error instanceof Error ? error.name : "UnknownError" })); return { failed: 1 }; });
  return Response.json({ ...result, careAutomation }, { status: result.failed ? 500 : 200 });
}

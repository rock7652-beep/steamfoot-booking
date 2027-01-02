import {collectOps} from "@/server/services/ops-incident";
import { deliverOperationAudits } from "@/server/services/operation-audit-outbox";
import { runFeatureExpiry } from "@/server/services/feature-expiry";
import { withOpsHeartbeat } from "@/server/services/ops-heartbeat";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Its own job in the run log: a failure here is reported without making the collector look stopped. */
const checkFeatureExpiry = withOpsHeartbeat("feature-expiry", 5, async () => {
  await runFeatureExpiry();
  return Response.json({ ok: true });
});

async function run(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (process.env.VERCEL_ENV !== "production")
    return Response.json({ error: "Production only" }, { status: 403 });
  const [audit, incidents] = await Promise.allSettled([deliverOperationAudits(),collectOps(),checkFeatureExpiry(request)]);
  if (audit.status==="rejected" || incidents.status==="rejected")
    return Response.json({error:audit.status==="rejected"?"Retry failed":"Incident collection failed"},{status:500});
  return Response.json(audit.value);
}

export const GET = withOpsHeartbeat("operation-audit-retry", 5, run);

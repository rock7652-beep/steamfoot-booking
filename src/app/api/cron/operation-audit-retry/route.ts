import {collectOps} from "@/server/services/ops-incident";
import { deliverOperationAudits } from "@/server/services/operation-audit-outbox";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`)
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (process.env.VERCEL_ENV !== "production")
    return Response.json({ error: "Production only" }, { status: 403 });
  const [audit, incidents] = await Promise.allSettled([deliverOperationAudits(),collectOps()]);
  if (audit.status==="rejected" || incidents.status==="rejected")
    return Response.json({error:audit.status==="rejected"?"Retry failed":"Incident collection failed"},{status:500});
  return Response.json(audit.value);
}

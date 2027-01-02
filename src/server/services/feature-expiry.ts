import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { deriveBaseUrl } from "@/lib/base-url";
import { formatTWDateTime, parseTaiwanDateToDbDate, toLocalDateStr } from "@/lib/date-utils";
import { hasStoreFeature, isFeatureKey } from "@/lib/feature-gate";
import { sendNotificationEmail } from "@/lib/notification-email";
import { addFailure, type RunFailure } from "@/lib/ops-run";
import { featureExpiryLabel, featureExpirySource, FEATURE_EXPIRED } from "@/lib/feature-expiry";
import { isRetiredStoreFeature } from "@/lib/store-feature-catalog";
import { runReason } from "./ops-diagnosis";

const DAY = 86400000;
/** Days before the last usable day. A missed day is caught up by the nearest stage still ahead. */
export const FEATURE_EXPIRY_STAGES = [0, 3, 14] as const;
/** HQ is told during the day, never at midnight. */
const SEND_FROM = "09:00";
/** One row per notice in the existing CronRunLog: it claims the send and a failure is an ops incident like any other job's. */
export const FEATURE_EXPIRY_NOTICE_JOB = "feature-expiry-notice";

const servedStore = { operatingStatus: { in: ["ACTIVE", "TRIAL"] as ("ACTIVE" | "TRIAL")[] }, isDemo: false, archivedAt: null };

function daysLeft(expiresAt: Date, now: Date) {
  return Math.round((parseTaiwanDateToDbDate(toLocalDateStr(expiresAt)).getTime() - parseTaiwanDateToDbDate(toLocalDateStr(now)).getTime()) / DAY);
}

/** At most one caller sends a notice; a failed one is tried again after ten minutes while Resend still knows its key (24 h). */
async function claim(id: string) {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`INSERT INTO "CronRunLog"(id,"jobName","startedAt","finishedAt",status)
    VALUES (${id},${FEATURE_EXPIRY_NOTICE_JOB},timezone('UTC',now()),timezone('UTC',now()),'STARTED')
    ON CONFLICT (id) DO UPDATE SET "finishedAt"=EXCLUDED."finishedAt",status='STARTED'
    WHERE "CronRunLog".status<>'OK' AND "CronRunLog"."finishedAt"<EXCLUDED."finishedAt"-interval '10 minutes'
      AND "CronRunLog"."startedAt">EXCLUDED."finishedAt"-interval '23 hours'
    RETURNING id`;
  return rows.length > 0;
}

async function notifyUpcoming(now: Date) {
  if (formatTWDateTime(now).slice(11, 16) < SEND_FROM) return;
  const grants = await prisma.storeFeatureEntitlement.findMany({
    where: { status: "ENABLED", expiresAt: { gte: now, lt: new Date(now.getTime() + (Math.max(...FEATURE_EXPIRY_STAGES) + 1) * DAY) }, store: servedStore },
    select: { id: true, storeId: true, featureKey: true, expiresAt: true, store: { select: { name: true } } },
    orderBy: { expiresAt: "asc" },
  });
  for (const grant of grants) {
    if (isRetiredStoreFeature(grant.featureKey)) continue;
    const left = daysLeft(grant.expiresAt!, now);
    const stage = FEATURE_EXPIRY_STAGES.find((days) => left <= days);
    if (stage === undefined) continue;
    const lastDay = toLocalDateStr(grant.expiresAt!);
    // The date is part of the key, so an extended feature is announced again before its new date.
    const id = `${FEATURE_EXPIRY_NOTICE_JOB}:${grant.id}:${lastDay}:${stage}`;
    if (!(await claim(id))) continue;
    const failures: RunFailure[] = [];
    let sent = 0;
    try {
      // HQ accounts as they are now; no address is stored in the run log.
      const admins = await prisma.user.findMany({ where: { role: "ADMIN", status: "ACTIVE" }, select: { email: true } });
      const emails = [...new Set(admins.flatMap(({ email }) => (email?.trim() ? [email.trim().toLowerCase()] : [])))];
      if (!emails.length) addFailure(failures, "DELIVER", "ENV_MISSING");
      const label = featureExpiryLabel(grant.featureKey);
      // Worded by date, never by days left: Resend refuses a retry whose content differs under the same key.
      const text = [
        `門市：${grant.store.name}`, `功能：${label}`, `最後可用日：${lastDay}`, "",
        "到期後會回到門市方案的預設。方案沒有包含這項功能時，功能會停用，既有設定與資料保留。",
        "要繼續使用，請到功能設定延長到期日，或清空到期日改為不限期。", "",
        `${deriveBaseUrl()}/hq/dashboard/stores/${grant.storeId}/features`,
      ].join("\n");
      for (const to of emails) {
        try {
          await sendNotificationEmail({ to, subject: `蒸管家｜${grant.store.name}「${label}」將於 ${lastDay} 到期`, text,
            key: createHash("sha256").update(`${id}:${to}`).digest("hex") });
          sent++;
        } catch (error) { addFailure(failures, "DELIVER", runReason(error)); }
      }
    } catch (error) { addFailure(failures, "READ", runReason(error)); }
    await prisma.cronRunLog.update({ where: { id }, data: {
      status: failures.length ? "FAILED" : "OK", finishedAt: new Date(), sent, failed: failures.reduce((n, f) => n + f.count, 0), summary: { failures },
    } });
    // HQ now knows the date, so an earlier stage that never went out is settled instead of sent late as a second email.
    if (!failures.length) await prisma.cronRunLog.updateMany({
      where: { id: { startsWith: `${FEATURE_EXPIRY_NOTICE_JOB}:${grant.id}:${lastDay}:` }, status: { not: "OK" } },
      data: { status: "OK", finishedAt: new Date(), summary: { supersededBy: stage } },
    });
  }
}

const refOf = (grant: { id: string; expiresAt: Date | null }) => `${grant.id}@${grant.expiresAt!.getTime()}`;

/** A feature the store really lost is an incident until HQ extends it, turns it off, or closes the incident. */
async function recordExpired(now: Date) {
  const grants = await prisma.storeFeatureEntitlement.findMany({
    where: { status: "ENABLED", expiresAt: { lt: now, gte: new Date(now.getTime() - 30 * DAY) }, store: servedStore },
    select: { id: true, storeId: true, featureKey: true, expiresAt: true },
  });
  const known = new Set((await prisma.opsIncidentSignal.findMany({
    where: { code: FEATURE_EXPIRED, ok: false, ref: { in: grants.map(refOf) } }, select: { ref: true },
  })).map((row) => row.ref));
  for (const grant of grants) {
    if (known.has(refOf(grant)) || isRetiredStoreFeature(grant.featureKey)) continue;
    // The store's plan may still include it: nothing was lost then.
    if (isFeatureKey(grant.featureKey) && await hasStoreFeature(grant.storeId, grant.featureKey)) continue;
    await prisma.opsIncidentSignal.createMany({ skipDuplicates: true, data: [{
      scope: grant.storeId, source: featureExpirySource(grant.featureKey), code: FEATURE_EXPIRED, ref: refOf(grant), at: grant.expiresAt!, ok: false,
    }] });
  }
  // HQ's own change to that grant is the decision, so it counts as a human closure and never as an automatic repair.
  await prisma.$executeRaw`INSERT INTO "OpsIncidentSignal"(scope,source,code,ref,"at",ok,via)
    SELECT j.scope,j.source,j.code,j.ref,timezone('UTC',now()),true,'review' FROM "OpsIncidentSignal" j
    LEFT JOIN "StoreFeatureEntitlement" e ON e.id=split_part(j.ref,'@',1)
    WHERE j.code=${FEATURE_EXPIRED} AND NOT j.ok
      AND NOT EXISTS(SELECT FROM "OpsIncidentSignal" d WHERE d.scope=j.scope AND d.source=j.source AND d.code=j.code AND d.ref=j.ref AND d.ok)
      AND (e.id IS NULL OR e.status::text<>'ENABLED' OR e."expiresAt" IS NULL OR e."expiresAt">${now})
    ON CONFLICT DO NOTHING`;
}

/** Runs with the five-minute ops job; neither part stops the other. */
export async function runFeatureExpiry(now = new Date()) {
  const results = await Promise.allSettled([recordExpired(now), notifyUpcoming(now)]);
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

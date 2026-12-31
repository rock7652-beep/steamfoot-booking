import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { currentAuditActor, withoutAuditActor, markAuditDeliveryPending } from "@/lib/audit-db-context";
import { redactAuditValue } from "@/lib/audit-redact";
import type { OperationAuditInput } from "./operation-audit";

type Evidence = {
  actorUserId: string; actorNameSnapshot: string | null; actorRoleSnapshot: string | null;
  loginRecordId: string | null; source: string; storeId: string; module: string;
  targetType: string; targetId: string; action: string; summary: string;
  beforeJson?: Prisma.InputJsonValue; afterJson?: Prisma.InputJsonValue;
};

function evidence(input: OperationAuditInput): Evidence {
  const actor = currentAuditActor();
  const matches = actor?.id === input.actorUserId;
  return {
    actorUserId: input.actorUserId, actorNameSnapshot: matches ? actor.name ?? null : input.actorNameSnapshot ?? null,
    actorRoleSnapshot: matches ? actor.role ?? null : null,
    loginRecordId: matches ? actor.loginRecordId ?? null : null,
    source: /(?:^|_)AUTO_/.test(input.action) ? "SYSTEM" : "MANUAL",
    storeId: input.storeId, module: input.module, targetType: input.targetType,
    targetId: input.targetId, action: input.action, summary: input.summary,
    ...(input.before === undefined ? {} : { beforeJson: redactAuditValue(input.before) as Prisma.InputJsonValue }),
    ...(input.after === undefined ? {} : { afterJson: redactAuditValue(input.after) as Prisma.InputJsonValue }),
  };
}

/** Call in the business transaction. Failure rolls back the business change;
 * process exit after COMMIT cannot lose the audit intent. No second connection. */
export async function enqueueOperationAudit(
  input: OperationAuditInput,
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  eventKey?: string,
) {
  const {id,payload}=auditIntent(input,eventKey);
  await tx.$executeRaw`INSERT INTO public."OperationAuditOutbox" (id, payload, "createdAt", "nextAttemptAt", attempts)
    VALUES (${id}, ${JSON.stringify(payload)}::jsonb, NOW(), NOW(), 0) ON CONFLICT (id) DO NOTHING`;
  markAuditDeliveryPending();
  return { id };
}

function auditIntent(input:OperationAuditInput,eventKey?:string){
  const id=eventKey?createHash("sha256").update(JSON.stringify([
    input.storeId,input.module,input.targetType,input.targetId,input.action,eventKey,
  ])).digest("hex"):randomUUID();
  return {id,payload:evidence(input)};
}

/** The same durable event per target, only one insert round trip in the caller's locked transaction.
 * No delivery, no change to event IDs or payloads, and failure still aborts all related bookings. */
export async function enqueueOperationAudits(
  inputs:readonly {input:OperationAuditInput;eventKey:string}[],
  tx:Pick<Prisma.TransactionClient,"$executeRaw">,
){
  if(!inputs.length)return;
  const rows=inputs.map(({input,eventKey})=>auditIntent(input,eventKey));
  await tx.$executeRaw`INSERT INTO public."OperationAuditOutbox" (id,payload,"createdAt","nextAttemptAt",attempts)
    SELECT id,payload,NOW(),NOW(),0 FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS event(id text,payload jsonb)
    ON CONFLICT (id) DO NOTHING`;
  markAuditDeliveryPending();
}

/** Persist-before-delivery fallback for non-transactional events. Callers with
 * business writes must enqueue inside their own transaction instead. */
export async function persistFollowupAudit(input: OperationAuditInput) {
  return prisma.$transaction(tx => enqueueOperationAudit(input, tx));
}

/** Fast retries before HQ is asked to look; then once a day; then stop. Undelivered evidence is never deleted. */
export const AUDIT_FAST_ATTEMPTS = 12;
export const AUDIT_MAX_ATTEMPTS = 40;
/** Consecutive failures that mean the database, not a record, is the problem: leave the rest for the next run. */
const AUDIT_BREAKER = 5;

export async function deliverOperationAudits(limit = 50) {
  // Emergency stop for automatic repair. New evidence keeps queueing and is delivered once this is removed.
  if (process.env.OPS_AUTO_REPAIR === "off") return { delivered: 0, pending: 0, stopped: true };
  const rows = await prisma.operationAuditOutbox.findMany({
    where: { deliveredAt: null, nextAttemptAt: { lte: new Date() }, attempts: { lt: AUDIT_MAX_ATTEMPTS } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: Math.min(Math.max(limit, 1), 100),
  });
  let delivered = 0, consecutive = 0;
  for (const row of rows) {
    if (consecutive >= AUDIT_BREAKER) break;
    try {
      const data = row.payload as unknown as Evidence;
      // Append and acknowledgement are atomic. Stable IDs also make concurrent
      // workers and lost responses harmless; never overwrite audit evidence.
      await withoutAuditActor(() => prisma.$transaction(async tx => {
        let auditModule = data.module;
        if (auditModule === "COURSE") auditModule = await tx.storeFeatureEntitlement.findFirst({
          where: { storeId: data.storeId, featureKey: "business.music", status: "ENABLED" },
          select: { storeId: true },
        }) ? "MUSIC" : "FITNESS";
        const appended = await tx.auditLog.createMany({ data: [{ ...data, module: auditModule, id: `audit-outbox:${row.id}`, createdAt: row.createdAt }], skipDuplicates: true });
        // A lost acknowledgement may be repaired only for the same intent.
        if (appended?.count === 0) {
          const existing = await tx.auditLog.findFirst({
            where: { id: `audit-outbox:${row.id}`, storeId: data.storeId, actorUserId: data.actorUserId,
              action: data.action, targetType: data.targetType, targetId: data.targetId },
            select: { id: true },
          });
          if (!existing) throw new Error("Audit identity mismatch");
        }
        await tx.operationAuditOutbox.update({ where: { id: row.id }, data: { deliveredAt: new Date() } });
      }));
      delivered++;
      consecutive = 0;
    } catch {
      consecutive++;
      // Do not log payloads or database error text.
      const delay = row.attempts + 1 >= AUDIT_FAST_ATTEMPTS ? 86400000 : Math.min(3600000, 30000 * 2 ** Math.min(row.attempts, 7));
      await prisma.operationAuditOutbox.updateMany({ where: { id: row.id, deliveredAt: null },
        data: { attempts: { increment: 1 }, nextAttemptAt: new Date(Date.now() + delay) } });
    }
  }
  return { delivered, pending: rows.length - delivered };
}

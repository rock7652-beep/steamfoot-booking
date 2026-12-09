import "server-only";
import { prisma } from "@/lib/db";
import { appendCustomerRequestHistory } from "./store-customer-requests";
import { parseOperations } from "./store-customer-request-operations";
import { customerRequestProgress, type ProgressCandidate, type RequestProgress, type RequestProgressModule } from "./store-customer-request-progress";

/**
 * M3 work closure (2026-12-08 user decision: work the store or the AI already did is not left for the manager to close
 * again). A customer request closes by itself only when its recorded operations are all fulfilled by the member's own
 * authoritative records (M3 progress DONE): a booking made or moved, a cancellation, a purchase or refund. Never from a
 * LINE reply, a sticker or the request text; a request without recorded operations, one the records only partly meet,
 * or one whose kind no record shows (an extension, "other") stays open for the store. A request the customer updated
 * after it was checked keeps its new content open (revision check). Closing sends nothing to the customer and creates no
 * notice; it marks the request's own reminder read. Shared by every module (the records come from each module's tables).
 */
export const AUTO_CLOSE_BY = "系統（依紀錄確認完成）";

/** Whether a progress result is complete enough to close the request: every recorded operation is verifiably done. */
export function fulfilledForClosing(request: Pick<ProgressCandidate, "operations">, progress: RequestProgress | undefined): boolean {
  if (progress?.state !== "DONE") return false;
  const ops = parseOperations(request.operations);
  // Only structured operations of a kind the records show (legacy audit evidence and extensions stay a hint).
  return !!ops?.length && ops.every((o) => o.intent !== "EXTEND" && o.intent !== "OTHER");
}

const bookingOnly = (r: Pick<ProgressCandidate, "operations">) =>
  (parseOperations(r.operations) ?? []).every((o) => o.intent === "BOOK" || o.intent === "RESCHEDULE" || o.intent === "CANCEL");

/**
 * Closes the given open requests that their progress shows fulfilled. Each close locks its row and re-checks the status
 * and revision it was evaluated at, so a concurrent staff change or customer update wins and nothing closes twice.
 * Returns the ids it closed. Fail-soft per request: a failed close leaves the request open.
 */
export async function closeFulfilledRequests(input: {
  storeId: string; requests: Array<ProgressCandidate & { revision: number }>; progress: Map<string, RequestProgress>;
  database?: typeof prisma; now?: Date;
}): Promise<string[]> {
  const { storeId, requests, progress, database = prisma, now = new Date() } = input;
  const closed: string[] = [];
  for (const r of requests) {
    const p = progress.get(r.id);
    if (r.status === "DONE" || !fulfilledForClosing(r, p)) continue;
    const ok = await database.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<Array<{ status: string; revision: number; history: unknown }>>`
        SELECT status, revision, history FROM public."StoreCustomerRequest" WHERE id=${r.id} AND "storeId"=${storeId} FOR UPDATE`;
      if (!row || row.status === "DONE" || row.revision !== r.revision) return false;
      const history = appendCustomerRequestHistory(row.history, { at: now.toISOString(), kind: "status",
        from: row.status as "PENDING" | "IN_PROGRESS", to: "DONE", by: AUTO_CLOSE_BY, outcome: "HANDLED",
        // The record text names only booking changes: purchase and refund amounts stay behind transaction read access.
        ...(p?.text && bookingOnly(r) ? { evidence: p.text.slice(0, 200) } : {}) });
      await tx.storeCustomerRequest.update({ where: { id: r.id },
        data: { status: "DONE", statusChangedAt: now, statusById: null, statusByName: AUTO_CLOSE_BY, history, revision: { increment: 1 } } });
      await tx.$executeRaw`UPDATE public."DigitalManagerNotice" SET "readAt"=${now},"readByName"=${AUTO_CLOSE_BY},revision=revision+1,"updatedAt"=now()
        WHERE "storeId"=${storeId} AND "eventKey"=${`customer-request:${r.id}`} AND "eventType"='CUSTOMER_REQUEST' AND "readAt" IS NULL`;
      return true;
    }).catch(() => false);
    if (ok) closed.push(r.id);
  }
  return closed;
}

/**
 * Checks a store's (or one member's) open member requests against the records and closes the fulfilled ones. A system
 * check, not a viewer: it reads every record kind the progress check knows. Bounded to the most recent open requests.
 */
export async function closeFulfilledCustomerRequests(input: {
  storeId: string; module: RequestProgressModule; customerId?: string; /** Only these requests (a reminder list). */ ids?: string[];
  database?: typeof prisma; now?: Date;
}): Promise<string[]> {
  const { storeId, module, customerId, ids, database = prisma, now = new Date() } = input;
  if (ids && !ids.length) return [];
  const requests = await database.storeCustomerRequest.findMany({
    where: { storeId, status: { not: "DONE" }, customerId: customerId ?? { not: null }, ...(ids ? { id: { in: ids } } : {}) },
    select: { id: true, customerId: true, category: true, summary: true, preferredDate: true, people: true, status: true, revision: true,
      createdAt: true, history: true, operations: true },
    orderBy: { createdAt: "desc" }, take: 50,
  });
  const candidates = requests.filter((r) => parseOperations(r.operations)?.length);
  if (!candidates.length) return [];
  const progress = await customerRequestProgress(storeId, module, candidates, { plans: true, money: true, bookings: true }, database, now);
  return closeFulfilledRequests({ storeId, requests: candidates, progress, database, now });
}

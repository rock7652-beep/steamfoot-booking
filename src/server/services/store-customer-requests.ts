import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { getUserProfile } from "@/lib/line";
import { recordDigitalManagerNotice } from "./digital-manager-notices";
import { recordOperationAudit } from "./operation-audit";
import { storeOperationModule } from "./store-operation-module";
import { parseOperations } from "./store-customer-request-operations";
import { notifyStoreManagerOnLine } from "./store-manager-line-notifications";

/**
 * Customer needs the store AI cannot complete itself and relays to the store: event sign-up,
 * promotion questions, special requests, refunds or complaints, anything else for a person.
 * Shared by every industry module: it needs only the store and the requester, never a
 * module's booking rules. The reminder-center item is the existing DigitalManagerNotice.
 */
import { CUSTOMER_REQUEST_CATEGORIES, CUSTOMER_REQUEST_OUTCOMES, CUSTOMER_REQUEST_STATUSES, customerRequestOutcome, customerRequestStatusLabel,
  MEMBER_LOGIN_REVIEW_CATEGORY, customerRequestCategoryLabel,
  type CustomerRequestCategory, type CustomerRequestOutcome, type CustomerRequestStatus } from "@/lib/customer-request-categories";
export { CUSTOMER_REQUEST_CATEGORIES, CUSTOMER_REQUEST_OUTCOMES, CUSTOMER_REQUEST_STATUSES, type CustomerRequestCategory, type CustomerRequestOutcome, type CustomerRequestStatus };

/** At most this many needs open per requester: the AI cannot flood the store's reminders. */
const MAX_OPEN_PER_REQUESTER = 5;
/** Content updates and status changes kept per request (the 處理歷程); the oldest drop off. */
const HISTORY_MAX = 20;

/**
 * Lifecycle (shared presentation: 待處理 / 處理中 / 已結案 as 已處理 or 無需處理). Only staff change it, in the reminder center.
 * 「標為已讀」 only records that the notice was seen; it never completes a request.
 */
export type CustomerRequestHistoryEntry =
  | { at: string; kind?: "update"; summary: string; preferredDate: string | null; people: number | null }
  | { at: string; kind: "status"; from: CustomerRequestStatus; to: CustomerRequestStatus; by: string; outcome?: CustomerRequestOutcome;
      /** A close by the system: what the records showed (M3 work closure). */ evidence?: string };

export function appendCustomerRequestHistory(history: unknown, entry: CustomerRequestHistoryEntry) {
  return [...(Array.isArray(history) ? history : []), entry].slice(-HISTORY_MAX);
}

export function customerRequestEventKey(id: string) {
  return `customer-request:${id}`;
}

const normalize = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");

/** Identity of the need itself: the same need retried is recognised; different needs never merge. */
export function customerRequestNeedKey(category: string, summary: string, preferredDate?: string | null) {
  return createHash("sha256").update(`${category}\0${normalize(summary)}\0${preferredDate ?? ""}`).digest("hex");
}

export type OpenCustomerRequest = {
  id: string; category: CustomerRequestCategory; summary: string; preferredDate: string | null; people: number | null;
  status: Exclude<CustomerRequestStatus, "DONE">; createdAt: Date;
  /** Earlier versions of the need (M3: a revision restates it, so progress counts from then, Codex P2). */
  history?: unknown;
  /** AI Native M3: the structured operations the relay tool recorded (null for older requests). */
  operations?: unknown;
};

/**
 * This requester's needs the store has not completed (待處理 or 處理中), however old: an open request
 * stays in the reminder center until staff complete it, so it always has a completion path.
 */
export async function listOpenCustomerRequests(
  storeId: string, requesterKey: string, database: Pick<typeof prisma, "$queryRaw"> = prisma,
): Promise<OpenCustomerRequest[]> {
  return database.$queryRaw<OpenCustomerRequest[]>`
    SELECT r.id, r.category, r.summary, r."preferredDate", r.people, r.status, r."createdAt", r.history, r.operations
    FROM public."StoreCustomerRequest" r
    WHERE r."storeId"=${storeId} AND r."requesterKey"=${requesterKey} AND r.status<>'DONE'
    ORDER BY r."createdAt" DESC LIMIT ${MAX_OPEN_PER_REQUESTER}`;
}

/**
 * M3: open needs this requester (one LINE identity in this store) recorded before being a verified member become that
 * member's. Only requests with no member yet; a closed request or one already linked is never changed.
 */
export async function linkCustomerRequestsToMember(storeId: string, requesterKey: string, customerId: string,
  database: Pick<typeof prisma, "storeCustomerRequest"> = prisma) {
  const { count } = await database.storeCustomerRequest.updateMany({
    where: { storeId, requesterKey, customerId: null, status: { not: "DONE" } }, data: { customerId },
  });
  return count;
}

/** Requests the store completed recently, shown to the AI as 「需求已結案」 (Human-AI Context Sharing, H). */
export const RECENTLY_DONE_DAYS = 7;
export type RecentlyDoneCustomerRequest = {
  id: string; category: CustomerRequestCategory; summary: string; statusChangedAt: Date | null; createdAt: Date; history?: unknown;
};
export async function listRecentlyDoneCustomerRequests(
  storeId: string, requesterKey: string, database: Pick<typeof prisma, "$queryRaw"> = prisma, now = new Date(),
): Promise<RecentlyDoneCustomerRequest[]> {
  const since = new Date(now.getTime() - RECENTLY_DONE_DAYS * 24 * 3_600_000);
  return database.$queryRaw<RecentlyDoneCustomerRequest[]>`
    SELECT r.id, r.category, r.summary, r."statusChangedAt", r."createdAt", r.history
    FROM public."StoreCustomerRequest" r
    WHERE r."storeId"=${storeId} AND r."requesterKey"=${requesterKey} AND r.status='DONE'
      AND COALESCE(r."statusChangedAt", r."updatedAt") >= ${since}
    ORDER BY COALESCE(r."statusChangedAt", r."updatedAt") DESC LIMIT ${MAX_OPEN_PER_REQUESTER}`;
}

/**
 * The AI's view of this customer's needs in three distinct states (docs/ai-native-next-phase-plan.md §H):
 * the request's own status (結案 or not), and the store's executed actions recorded after the request was created.
 * An executed action never closes a request or proves it is related: the AI weighs type, time and content.
 */
export function describeCustomerRequestsWithActions(
  open: OpenCustomerRequest[], done: RecentlyDoneCustomerRequest[], actionsAfter: (createdAt: Date) => string[],
  /** M3: what this member's own records show for each open request (store-customer-request-progress). */
  progress: ReadonlyMap<string, { state: string; text: string | null }> = new Map(),
) {
  const lines = [
    ...open.map((r) => {
      const after = actionsAfter(r.createdAt);
      return `- requestId ${r.id}｜${CUSTOMER_REQUEST_CATEGORIES[r.category] ?? r.category}｜${r.summary}｜需求狀態：門市${CUSTOMER_REQUEST_STATUSES[r.status] ?? "待處理"}（尚未結案）`
        + `${r.preferredDate ? `｜希望日期 ${r.preferredDate}` : ""}${r.people ? `｜${r.people} 位` : ""}`
        + (after.length ? `\n  需求建立後，系統紀錄門市已執行（是否與此需求有關，請依操作類型、時間與內容判斷；不代表需求已結案）：${after.join("；")}` : "")
        + progressLine(progress.get(r.id));
    }),
    // 結案 is the store's record, not a message to the customer: the AI never says the store told them, and a
    // 無需處理 closing is never described as done for the customer. A new need or an objection is a new request.
    ...done.map((r) => `- requestId ${r.id}｜${CUSTOMER_REQUEST_CATEGORIES[r.category] ?? r.category}｜${r.summary}｜需求狀態：門市已結案（${
      customerRequestOutcome(r.history) === "DISMISSED" ? "門市判斷無需處理，不代表已為顧客完成" : "門市已處理"}；結案不代表已通知顧客；不再更新此需求，顧客有新需求或對結果有異議時另行記錄）`),
  ];
  return lines.join("\n");
}


/**
 * M3: the system's view of one open request, for the AI. Done or partly done is something the store executed (the AI
 * may tell the customer that result and does not relay the same need again); none means the store is still on it.
 * Never a closing, never "the store told the customer".
 */
function progressLine(p: { state: string; text: string | null } | undefined) {
  if (!p?.text) return "";
  if (p.state === "DONE") return `\n  系統處理紀錄：已完成——${p.text}（系統已執行，可依此回答顧客；不要再轉達同一件事；不代表門市已結案或已通知顧客）`;
  if (p.state === "PARTIAL") return `\n  系統處理紀錄：部分完成——${p.text}（已完成的部分可告知；其餘仍由門市處理，不要重複轉達）`;
  if (p.state === "NONE") return `\n  系統處理紀錄：尚無對應紀錄（需求已在門市待處理清單；顧客只問進度時回答門市仍在處理即可，不要再記錄或更新需求；有新的日期、人數或內容才更新）`;
  return "";
}

export type RelayCustomerRequestInput = {
  storeId: string; storeSlug: string; requesterKey: string;
  /** Raw LINE user, used only to read the display name for a new non-member request; never stored. */
  lineUserId?: string;
  member?: { customerId: string; userId: string | null; name: string } | null;
  category: CustomerRequestCategory; summary: string; preferredDate?: string | null; people?: number | null;
  /** AI Native M3: what was asked, as structured operations (validated here; never parsed from the summary). */
  operations?: unknown;
  /** Set by the AI when the customer adds to or changes a need the store already has. */
  updatesRequestId?: string | null;
  /** System only (never the AI tool): a member's login confirmation, kept apart from customer needs. */
  memberLoginReview?: true;
  /** Explicit code and scope from the verified login workflow; never accepted from an AI tool. */
  loginReviewEvidence?: { requestKey: string; channelKey: string; verificationCode: string };
  database?: typeof prisma; notify?: typeof notifyStoreManagerOnLine;
  profile?: typeof getUserProfile;
};

export type RelayCustomerRequestResult =
  | { requestRecorded: true; requestId: string; updated: boolean; alreadyRecorded: boolean; managerNotified: boolean }
  | { requestRecorded: false; error: "INVALID_REQUEST" | "TOO_MANY_OPEN_REQUESTS" | "FAILED" };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function displayNameFor(input: RelayCustomerRequestInput) {
  if (input.member) return input.member.name.slice(0, 60);
  if (!input.lineUserId) return null;
  const read = input.profile ?? getUserProfile;
  const profile = await read(input.storeId, input.lineUserId, { signal: AbortSignal.timeout(2_000) }).catch(() => null);
  return profile?.displayName?.trim().slice(0, 60) || null;
}

/**
 * Record (or update) one customer need and tell the store. Recording and the LINE notice are
 * judged separately: the customer may be told the store has the request only when it is
 * recorded; a failed notice never undoes it (the reminder center still shows it).
 */
export async function relayCustomerRequest(input: RelayCustomerRequestInput): Promise<RelayCustomerRequestResult> {
  const { storeId, requesterKey, database = prisma, notify = notifyStoreManagerOnLine } = input;
  const summary = input.summary.normalize("NFC").replace(/\s+/g, " ").trim().slice(0, 200);
  const category: string = input.memberLoginReview ? MEMBER_LOGIN_REVIEW_CATEGORY : input.category;
  const preferredDate = input.preferredDate && DATE.test(input.preferredDate) && !Number.isNaN(Date.parse(input.preferredDate)) ? input.preferredDate : null;
  const people = Number.isInteger(input.people) && input.people! >= 1 && input.people! <= 50 ? input.people! : null;
  if (!summary || !(input.memberLoginReview || category in CUSTOMER_REQUEST_CATEGORIES) || !/^[a-f0-9]{64}$/.test(requesterKey)) {
    return { requestRecorded: false, error: "INVALID_REQUEST" };
  }
  const needKey = customerRequestNeedKey(category, summary, preferredDate);
  const operations = parseOperations(input.operations);
  const sameOps = (before: unknown) => JSON.stringify(parseOperations(before)) === JSON.stringify(operations);
  try {
    // Display name lookup is outside the transaction (a slow LINE call never holds the lock).
    const displayName = input.updatesRequestId ? null : await displayNameFor(input);
    const outcome = await database.$transaction(async (tx) => {
      // Serialize confirmation and notification recording with approval. This
      // optional internal gate is used only by the verified Steamfoot flow.
      let loginReviewWindowStart: Date | null = null;
      if (input.loginReviewEvidence) {
        const proof = input.loginReviewEvidence;
        if (!input.memberLoginReview || !input.member) return null;
        await tx.$queryRaw`SELECT "id" FROM "Store" WHERE "id"=${storeId} FOR UPDATE`;
        const pending = await tx.storeMemberConnection.findFirst({
          where: { storeId, customerId: input.member.customerId, lineUserId: proof.requestKey,
            channelKey: proof.channelKey, identityProvider: "line", verificationCode: proof.verificationCode,
            status: "PENDING", expiresAt: { gt: new Date() } },
          select: { expiresAt: true },
        });
        if (!pending) return null;
        // The confirmation's original 24-hour window is its notification
        // generation, independent of refreshed updatedAt or staff marking DONE.
        loginReviewWindowStart = new Date(pending.expiresAt.getTime() - 24 * 60 * 60_000);
      }
      // One requester at a time: a retry or two quick messages never create the same need twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`store-customer-request:${storeId}:${requesterKey}`}))`;
      let open = await listOpenCustomerRequests(storeId, requesterKey, tx);
      let target = input.updatesRequestId ? open.find((r) => r.id === input.updatesRequestId) : undefined;
      if (target) {
        // Same row lock as a staff status change: whichever comes second sees the other's result, so a
        // completed request is never silently updated and staff 處理歷程 is never overwritten.
        const [locked] = await tx.$queryRaw<Array<{ status: string }>>`
          SELECT status FROM public."StoreCustomerRequest" WHERE id=${target.id} AND "storeId"=${storeId} FOR UPDATE`;
        if (!locked || locked.status === "DONE") { open = open.filter((r) => r.id !== target!.id); target = undefined; }
      }
      if (target) {
        const before = await tx.storeCustomerRequest.findUniqueOrThrow({ where: { id: target.id }, select: { summary: true, preferredDate: true, people: true, revision: true, history: true, category: true, customerId: true, operations: true } });
        if (before.summary === summary && before.preferredDate === preferredDate && before.people === people && before.category === category
          && sameOps(before.operations)) {
          return { id: target.id, updated: false, alreadyRecorded: true, revision: before.revision };
        }
        // The previous content is kept with the status changes (處理歷程); the status itself is untouched. The structured
        // operations are not copied there: staff read the summary, and the row's operations are always the latest need.
        const history = appendCustomerRequestHistory(before.history,
          { at: new Date().toISOString(), kind: "update", summary: before.summary, preferredDate: before.preferredDate, people: before.people });
        const row = await tx.storeCustomerRequest.update({ where: { id: target.id },
          // A requester who became a verified member since (same LINE, now linked) is attached to the same need.
          data: { category, summary, preferredDate, people, needKey, history, revision: { increment: 1 }, operations: operations ?? Prisma.DbNull,
            ...(!before.customerId && input.member ? { customerId: input.member.customerId } : {}) }, select: { revision: true } });
        // The same reminder item comes back to the top as unread; the request keeps its status (待處理 or 處理中).
        await tx.$executeRaw`UPDATE public."DigitalManagerNotice" SET "publishedAt"=now(),"readAt"=NULL,"readById"=NULL,"readByName"=NULL,revision=revision+1,"updatedAt"=now()
          WHERE "storeId"=${storeId} AND "eventKey"=${customerRequestEventKey(target.id)} AND "handledAt" IS NULL`;
        return { id: target.id, updated: true, alreadyRecorded: false, revision: row.revision };
      }
      // A login confirmation has its own per-customer requester key: any open item there is the same
      // confirmation (also one recorded before it had its own category), so it is never recorded or notified twice.
      const same = input.memberLoginReview ? open[0]
        : open.find((r) => customerRequestNeedKey(r.category, r.summary, r.preferredDate) === needKey);
      if (same) return { id: same.id, updated: false, alreadyRecorded: true, revision: 0 };
      if (loginReviewWindowStart) {
        const prior = await tx.storeCustomerRequest.findFirst({ where: { storeId, requesterKey,
          customerId: input.member!.customerId, createdAt: { gte: loginReviewWindowStart } }, select: { id: true } });
        if (prior) return { id: prior.id, updated: false, alreadyRecorded: true, revision: 0 };
      }
      if (open.length >= MAX_OPEN_PER_REQUESTER) return null;
      const id = randomUUID();
      await tx.storeCustomerRequest.create({ data: {
        id, storeId, requesterKey, customerId: input.member?.customerId ?? null, displayName,
        category, summary, preferredDate, people, needKey, ...(operations ? { operations } : {}),
      } });
      await recordDigitalManagerNotice(tx, { storeId, eventKey: customerRequestEventKey(id), eventType: "CUSTOMER_REQUEST", targetId: id });
      return { id, updated: false, alreadyRecorded: false, revision: 0 };
    });
    if (!outcome) return { requestRecorded: false, error: input.loginReviewEvidence ? "INVALID_REQUEST" : "TOO_MANY_OPEN_REQUESTS" };
    if (outcome.alreadyRecorded) return { requestRecorded: true, requestId: outcome.id, updated: false, alreadyRecorded: true, managerNotified: false };

    if (input.member?.userId) {
      const actorUserId = input.member.userId;
      await storeOperationModule(storeId, database).then((auditModule) => recordOperationAudit({ actorUserId, storeId, module: auditModule, targetType: "StoreCustomerRequest",
        targetId: outcome.id, action: "AUTO_AI_CUSTOMER_REQUEST",
        summary: `${customerRequestCategoryLabel(category)}：${summary}`.slice(0, 200), after: { updated: outcome.updated } }, database)).catch(() => undefined);
    }
    const request = await database.storeCustomerRequest.findUniqueOrThrow({ where: { id: outcome.id }, select: { displayName: true, customerId: true } });
    if (input.loginReviewEvidence) {
      // Approval might have won immediately after recording the reminder.
      // Do not call LINE for a request that has already settled; if this
      // read fails, the reminder remains recorded and no delivery is claimed.
      const proof = input.loginReviewEvidence;
      const stillPending = await database.storeMemberConnection.findFirst({
        where: { storeId, customerId: input.member!.customerId, lineUserId: proof.requestKey,
          channelKey: proof.channelKey, identityProvider: "line", verificationCode: proof.verificationCode,
          status: "PENDING", expiresAt: { gt: new Date() } }, select: { id: true },
      }).catch(() => null);
      if (!stillPending) return { requestRecorded: true, requestId: outcome.id, updated: outcome.updated, alreadyRecorded: false, managerNotified: false };
    }
    const sent = await notify({
      type: "CUSTOMER_REQUEST", storeId, storeSlug: input.storeSlug, requestId: outcome.id,
      eventKey: outcome.updated ? `${customerRequestEventKey(outcome.id)}:r${outcome.revision}` : customerRequestEventKey(outcome.id),
      ...(request.customerId ? { customerId: request.customerId } : {}),
      customerName: request.displayName ?? "LINE 顧客", categoryLabel: customerRequestCategoryLabel(category), summary,
      ...(input.memberLoginReview ? { memberLoginReview: true } : {}),
      ...(preferredDate ? { preferredDate } : {}), ...(people ? { people } : {}), updated: outcome.updated,
      ...(input.lineUserId ? { customerLineUserId: input.lineUserId } : {}),
    }).catch(() => ({ status: "failed" as const }));
    return { requestRecorded: true, requestId: outcome.id, updated: outcome.updated, alreadyRecorded: false, managerNotified: sent.status === "sent" };
  } catch (error) {
    console.error("[StoreCustomerRequest] relay failed", { storeId, error: error instanceof Error ? error.message : "unknown" });
    return { requestRecorded: false, error: "FAILED" };
  }
}

/** Completed requests are removed 180 days after completion by the existing AI memory cleanup; open ones are never removed. */
export async function purgeHandledCustomerRequests(database = prisma, olderThanDays = 180) {
  return database.$executeRaw`DELETE FROM public."StoreCustomerRequest"
    WHERE status='DONE' AND "statusChangedAt" < now() - make_interval(days => ${olderThanDays}::int)`;
}

export type SetCustomerRequestStatusResult =
  | { ok: true; status: CustomerRequestStatus; revision: number; statusChangedAt: Date; statusByName: string; history: unknown[] }
  | { ok: false; error: "NOT_FOUND" | "CONFLICT" | "UNCHANGED" };

/**
 * Staff move a request between 待處理 / 處理中 / 已結案 from its reminder item. Closing records its outcome
 * (已處理 or 無需處理, default 已處理) with no reason required; 復原 reopens it to the status it was closed from.
 * A status change only touches the request and its reminder: no payment, plan, booking or LINE message. `revision` is the request's
 * revision the staff member saw: a customer update in between is a conflict, never silently completed.
 * Completing also marks the reminder read (seen); reading alone never completes.
 */
export async function setCustomerRequestStatus(input: {
  storeId: string; noticeId: string; status: CustomerRequestStatus; revision: number;
  outcome?: CustomerRequestOutcome; actor: { id: string; name: string | null };
}, database = prisma): Promise<SetCustomerRequestStatusResult> {
  const { storeId, noticeId, status, revision, actor } = input;
  if (!(status in CUSTOMER_REQUEST_STATUSES)) return { ok: false, error: "NOT_FOUND" };
  const outcome: CustomerRequestOutcome | undefined = status === "DONE" ? (input.outcome === "DISMISSED" ? "DISMISSED" : "HANDLED") : undefined;
  const by = (actor.name ?? "門市人員").slice(0, 60);
  // The store's actual module for the operation record, read before the transaction takes the connection.
  const auditModule = await storeOperationModule(storeId, database);
  return database.$transaction(async (tx) => {
    const [found] = await tx.$queryRaw<Array<{ id: string; status: CustomerRequestStatus; revision: number; history: unknown; summary: string; category: string }>>`
      SELECT r.id, r.status, r.revision, r.history, r.summary, r.category FROM public."DigitalManagerNotice" n
      JOIN public."StoreCustomerRequest" r ON r."storeId"=n."storeId" AND n."eventKey"='customer-request:'||r.id
      WHERE n."storeId"=${storeId} AND n.id=${noticeId} AND n."eventType"='CUSTOMER_REQUEST' FOR UPDATE OF r`;
    if (!found) return { ok: false, error: "NOT_FOUND" } as const;
    if (found.revision !== revision) return { ok: false, error: "CONFLICT" } as const;
    if (found.status === status) return { ok: false, error: "UNCHANGED" } as const;
    const now = new Date();
    const history = appendCustomerRequestHistory(found.history, { at: now.toISOString(), kind: "status", from: found.status, to: status, by, ...(outcome ? { outcome } : {}) });
    const row = await tx.storeCustomerRequest.update({ where: { id: found.id },
      data: { status, statusChangedAt: now, statusById: actor.id, statusByName: by, history, revision: { increment: 1 } },
      select: { revision: true } });
    if (status === "DONE") {
      await tx.$executeRaw`UPDATE public."DigitalManagerNotice" SET "readAt"=${now},"readById"=${actor.id},"readByName"=${by},revision=revision+1,"updatedAt"=now()
        WHERE "storeId"=${storeId} AND id=${noticeId} AND "readAt" IS NULL`;
    }
    await recordOperationAudit({ actorUserId: actor.id, actorNameSnapshot: actor.name, storeId, module: auditModule, targetType: "StoreCustomerRequest",
      targetId: found.id, action: "SET_CUSTOMER_REQUEST_STATUS",
      summary: `顧客需求${customerRequestStatusLabel(found.status, found.history)}→${outcome ? CUSTOMER_REQUEST_OUTCOMES[outcome] : CUSTOMER_REQUEST_STATUSES[status]}：${found.summary}`.slice(0, 200),
      before: { status: found.status }, after: { status, ...(outcome ? { outcome } : {}) } }, tx);
    return { ok: true, status, revision: row.revision, statusChangedAt: now, statusByName: by, history } as const;
  });
}

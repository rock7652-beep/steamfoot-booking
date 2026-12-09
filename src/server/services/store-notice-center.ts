import "server-only";
import { prisma } from "@/lib/db";
import type { StoreNoticeItem, StoreNoticeRequestStatusResult } from "@/lib/store-notices";
import { AppError } from "@/lib/errors";
import { z } from "zod";
import { sortOpenRequests } from "@/lib/store-notice-requests";
import { requestState } from "./store-customer-request-items";

/**
 * Reminder center (提醒中心), shared by every industry module (P3-1).
 *
 * Shared here, written once:
 *  - which DigitalManagerNotice events each module's reminder center lists (the module's existing whitelist);
 *  - event classification (kind and generic label), done after the read so no SQL CASE is repeated per module;
 *  - marking one / all digital notices read;
 *  - customer requests (顧客需求): their pinned list, history and count are read through the main client, as the
 *    request table itself is, so every module (including Beauty's isolated runtime role) sees the same requests.
 *
 * Each module keeps its own notice table, database client, transaction, permission check and audit.
 */
export type NoticeCenterModule = "steamfoot" | "course" | "beauty";

type Raw = { $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T> };
type Exec = { $executeRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<number> };
type Window = { after: Date; through: Date; latestAfter: Date; retainedAfter: Date; now: Date };

const like = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
/** `"eventType"||':'||"eventKey" LIKE ANY(patterns)`: each module's events as [eventType, ...eventKey prefixes]. */
function patterns(events: ReadonlyArray<readonly [string, ...string[]]>) {
  return events.flatMap(([type, ...prefixes]) => (prefixes.length ? prefixes : [""]).map((prefix) => `${like(type)}:${like(prefix)}%`));
}
/** Non-request events per module (unchanged from each module's previous whitelist). */
const MODULE_EVENTS: Record<NoticeCenterModule, ReadonlyArray<readonly [string, ...string[]]>> = {
  steamfoot: [["OUTSTANDING_PAYMENT"], ["DIGITAL_BUTLER_LEAD_CREATED"], ["HUMAN_SUPPORT_REQUESTED"], ["HUMAN_SUPPORT_FINAL_REMINDER"],
    ["VIP_INTEREST"], ["INCOMPLETE_SERVICE_REMINDER"], ["DAILY_ACTION_DIGEST"], ["TRANSFER_PENDING_CONFIRMATION", "pending-payment:"]],
  course: [["VIP_INTEREST"], ["OUTSTANDING_PAYMENT"], ["TRANSFER_PENDING_CONFIRMATION"], ["DIGITAL_BUTLER_LEAD_CREATED"], ["HUMAN_SUPPORT_REQUESTED"],
    ["HUMAN_SUPPORT_FINAL_REMINDER"], ["INCOMPLETE_SERVICE_REMINDER"], ["DAILY_ACTION_DIGEST"]],
  beauty: [["DIGITAL_BUTLER_LEAD_CREATED", "digital-butler-lead:"], ["HUMAN_SUPPORT_REQUESTED", "human-support-requested:"],
    ["HUMAN_SUPPORT_FINAL_REMINDER", "human-support-final-reminder:"], ["VIP_INTEREST", "renewal-interest:", "vip-interest:"],
    ["OUTSTANDING_PAYMENT", "beauty-receivable:"], ["TRANSFER_PENDING_CONFIRMATION", "beauty-purchase-pending:"],
    ["INCOMPLETE_SERVICE_REMINDER", "beauty-incomplete:"], ["DAILY_ACTION_DIGEST", "beauty-digest:"]],
};
/** The module's own digital notices (customer requests are read separately, see readCustomerRequestNotices). */
export function moduleNoticePatterns(module: NoticeCenterModule) { return patterns(MODULE_EVENTS[module]); }
/** Customer request notices: the same event in every module. */
export const CUSTOMER_REQUEST_NOTICE_PATTERNS = patterns([["CUSTOMER_REQUEST", "customer-request:"]]);

const KIND: Record<string, StoreNoticeItem["kind"]> = {
  OUTSTANDING_PAYMENT: "RECEIVABLE", TRANSFER_PENDING_CONFIRMATION: "PAYMENT", DIGITAL_BUTLER_LEAD_CREATED: "LEAD", VIP_INTEREST: "VIP",
  INCOMPLETE_SERVICE_REMINDER: "REMINDER", DAILY_ACTION_DIGEST: "DIGEST", CUSTOMER_REQUEST: "REQUEST",
};
const LABEL: Record<string, string> = {
  OUTSTANDING_PAYMENT: "顧客", TRANSFER_PENDING_CONFIRMATION: "方案付款", DIGITAL_BUTLER_LEAD_CREATED: "顧客詢問", VIP_INTEREST: "續購需求",
  INCOMPLETE_SERVICE_REMINDER: "服務未完成", DAILY_ACTION_DIGEST: "門市",
};

/** Digital rows are read with their raw "eventType", "eventKey" and "targetId"; module rows carry NULL eventType. */
export type DigitalNoticeColumns = { eventType?: string | null; eventKey?: string | null; targetId?: string | null; kind: string; customerName: string };

/**
 * Event classification, written once. Only generic labels: details stay behind each module's own permission checks.
 * The raw event key and target never leave the server except the target of a customer request (resolved to the
 * customer later) and steamfoot's AI manager hand-offs (resolved to the booking's customer by the steamfoot loader).
 */
export function classifyDigitalNotices<T extends DigitalNoticeColumns>(module: NoticeCenterModule, rows: T[]): T[] {
  for (const row of rows) {
    const { eventType, eventKey, targetId } = row;
    delete row.eventType; delete row.eventKey;
    if (!eventType) continue;
    row.kind = KIND[eventType] ?? "SUPPORT";
    if (eventType === "CUSTOMER_REQUEST") { row.customerName = `request:${targetId}`; row.targetId = targetId; continue; }
    if (module === "steamfoot" && eventType === "HUMAN_SUPPORT_REQUESTED" && eventKey?.startsWith("ai-")) {
      row.customerName = `eventKey:${eventKey}`; row.targetId = targetId; continue;
    }
    row.customerName = eventType === "INCOMPLETE_SERVICE_REMINDER" && module === "course" ? "課程出席" : LABEL[eventType] ?? "真人客服";
    row.targetId = null;
  }
  return rows;
}

type MarkedNotice = { id: string; revision: number; handledAt: Date | null; handledByName: string | null };
/**
 * Marks one digital notice read or unread: this store only, within the given events and the expected revision.
 * An open customer request stays markable past the notice retention (it stays pinned until staff complete it).
 */
export async function markDigitalManagerNotice(db: Raw, input: {
  storeId: string; id: string; handled: boolean; revision: number; actorId: string | null; actorName: string;
  patterns: string[]; openRequests: string[]; window: Pick<Window, "retainedAfter" | "now">;
}): Promise<MarkedNotice | undefined> {
  const { storeId, id, handled, revision, actorId, actorName, window } = input;
  const rows = await db.$queryRaw<MarkedNotice[]>`UPDATE public."DigitalManagerNotice" SET "readAt"=${handled ? new Date() : null},"readById"=${handled ? actorId : null},"readByName"=${handled ? actorName : null},revision=revision+1,"updatedAt"=now() WHERE "storeId"=${storeId} AND id=${id} AND ("eventType"||':'||"eventKey") LIKE ANY(${input.patterns}::text[]) AND revision=${revision} AND ("publishedAt">${window.retainedAfter} OR id=ANY(${input.openRequests}::text[])) AND "publishedAt"<=${window.now} RETURNING id,revision,"readAt" AS "handledAt","readByName" AS "handledByName"`;
  return rows[0];
}

/** Marks every unread digital notice of the store within the given events read; open requests stay pinned until completed. */
export function markAllDigitalManagerNotices(db: Exec, input: {
  storeId: string; actorId: string | null; actorName: string; patterns: string[]; window: Pick<Window, "retainedAfter" | "now">;
}) {
  const { storeId, actorId, actorName, window } = input;
  return db.$executeRaw`UPDATE public."DigitalManagerNotice" SET "readAt"=now(),"readById"=${actorId},"readByName"=${actorName},revision=revision+1,"updatedAt"=now() WHERE "storeId"=${storeId} AND ("eventType"||':'||"eventKey") LIKE ANY(${input.patterns}::text[]) AND "readAt" IS NULL AND "publishedAt">${window.retainedAfter} AND "publishedAt"<=${window.now}`;
}

/** Customer request notices for one module's reminder center, in the same row shape as its other digital notices. */
export type RequestNoticeRow = { id: string; kind: "REQUEST"; targetId: string | null; customerName: string; courseName: string; coachName: string;
  previousCoachName: string | null; startsAt: Date; previousStartsAt: Date | null; affectedCount: number; details: unknown;
  handledAt: Date | null; handledByName: string | null; revision: number; createdAt: Date; updatedAt: Date; publishedAt: Date };
/** Open requests listed at the top; more than this is shown as a count (a customer may hold at most five open). */
export const OPEN_REQUEST_LIMIT = 200;

/**
 * 最新消息: every open request (待處理／處理中), pinned above the list and never limited by read state or retention.
 * 歷史訊息: closed or removed requests still within the notice window, merged into the history list by the caller.
 */
export async function readCustomerRequestNotices(storeId: string, input: {
  handled: boolean; offset: number; window: Window; requests: { open: string[]; done: string[] };
}): Promise<{ pinned: RequestNoticeRow[]; history: RequestNoticeRow[] }> {
  const { handled, window, requests } = input;
  if (!handled) {
    if (!requests.open.length) return { pinned: [], history: [] };
    const pinned = await prisma.$queryRaw<RequestNoticeRow[]>`SELECT 'digital:'||id AS id,'REQUEST' AS kind,"targetId",'request:'||"targetId" AS "customerName",''::text AS "courseName",''::text AS "coachName",NULL::text AS "previousCoachName","createdAt" AS "startsAt",NULL::timestamptz AS "previousStartsAt",1 AS "affectedCount",'{}'::jsonb AS details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt" FROM public."DigitalManagerNotice" WHERE "storeId"=${storeId} AND "eventType"='CUSTOMER_REQUEST' AND "handledAt" IS NULL AND id=ANY(${requests.open}::text[]) AND "publishedAt"<=${window.through} ORDER BY "createdAt" DESC LIMIT ${OPEN_REQUEST_LIMIT}`;
    return { pinned, history: [] };
  }
  const history = await prisma.$queryRaw<RequestNoticeRow[]>`SELECT 'digital:'||id AS id,'REQUEST' AS kind,"targetId",'request:'||"targetId" AS "customerName",''::text AS "courseName",''::text AS "coachName",NULL::text AS "previousCoachName","createdAt" AS "startsAt",NULL::timestamptz AS "previousStartsAt",1 AS "affectedCount",'{}'::jsonb AS details,"readAt" AS "handledAt","readByName" AS "handledByName",revision,"createdAt","updatedAt","publishedAt" FROM public."DigitalManagerNotice" WHERE "storeId"=${storeId} AND "eventType"='CUSTOMER_REQUEST' AND "handledAt" IS NULL AND NOT (id=ANY(${requests.open}::text[])) AND ("publishedAt">${window.after} OR id=ANY(${requests.done}::text[])) AND "publishedAt"<=${window.through} ORDER BY "publishedAt" DESC,id DESC LIMIT ${input.offset + 51}`;
  return { pinned: [], history };
}

/** One page (51 rows: 50 shown plus one to know there is more) from the module's rows and request history, both newest first. */
export function mergeNoticePage<T extends { id: string; publishedAt?: Date | null; createdAt: Date }>(moduleRows: T[], requestHistory: T[], offset: number): T[] {
  if (!requestHistory.length) return moduleRows.slice(offset, offset + 51);
  const at = (r: T) => (r.publishedAt ?? r.createdAt).getTime();
  return [...moduleRows, ...requestHistory]
    .sort((a, b) => at(b) - at(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
    .slice(offset, offset + 51);
}

/** Badge count and newest time: the module's unread notices plus the store's open customer requests. */
export function noticeTotals(row: { count: number; latest: Date | null } | undefined, requests: { count: number; latestAt: Date | null }) {
  const latest = [row?.latest ?? null, requests.latestAt].reduce<Date | null>((max, at) => (at && (!max || at > max) ? at : max), null);
  return { count: (row?.count ?? 0) + requests.count, latestAt: latest?.toISOString() ?? null };
}

/** The pinned 顧客需求 section: requests removed meanwhile (no request row) are dropped; the count covers those past the limit. */
export function pinnedRequests(items: StoreNoticeItem[], fetched: number, state: { open: string[] }) {
  const requests = sortOpenRequests(items.filter((n) => n.requestStatus && n.requestStatus !== "DONE"));
  return { requests, requestCount: fetched >= OPEN_REQUEST_LIMIT ? Math.max(requests.length, state.open.length) : requests.length };
}

const noticeId = z.string().min(1).max(100);
/** 待處理 / 處理中 / 已結案（已處理・無需處理）/ 復原 input, the same for every module. */
export const customerRequestStatusInput = z.object({ storeId: noticeId, id: noticeId, status: z.enum(["PENDING", "IN_PROGRESS", "DONE"]),
  outcome: z.enum(["HANDLED", "DISMISSED"]).optional(), revision: z.number().int().nonnegative() });

/** Request status change (待處理／處理中／已結案／復原), the same for every module once the module has checked access. */
export async function changeCustomerRequestStatus(storeId: string, input: {
  id: string; status: "PENDING" | "IN_PROGRESS" | "DONE"; outcome?: "HANDLED" | "DISMISSED"; revision: number;
}, actor: { id: string; name: string | null }): Promise<Extract<StoreNoticeRequestStatusResult, { success: true }>> {
  if (!input.id.startsWith("digital:")) throw new AppError("NOT_FOUND", "找不到顧客需求");
  const { setCustomerRequestStatus } = await import("./store-customer-requests");
  const r = await setCustomerRequestStatus({ storeId, noticeId: input.id.slice(8), status: input.status, outcome: input.outcome, revision: input.revision, actor });
  if (!r.ok) throw new AppError(r.error === "NOT_FOUND" ? "NOT_FOUND" : "CONFLICT", r.error === "NOT_FOUND" ? "找不到顧客需求" : "顧客需求已更新，請重新確認");
  // A closed or reopened request carries no 建議結案 hint until the list is read again.
  return { success: true, storeId, data: { id: input.id, ...requestState({ status: r.status, revision: r.revision, statusByName: r.statusByName, statusChangedAt: r.statusChangedAt, history: r.history }), requestEvidence: null } };
}

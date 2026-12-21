import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { sha256 } from "./line-rebind";

const LOGIN_REVIEW_SUMMARY = "請當面核對本人與顧客手機上的確認碼，在顧客詳情「會員登入待確認」按確認。";

/** One reminder item per store customer (repeated or competing submissions share it). */
export function loginReviewRequesterKey(storeId: string, customerId: string) {
  return sha256(JSON.stringify([storeId, "line-login-review", customerId]));
}

/**
 * A member's pending login confirmation becomes one item in the store's existing reminder center (顧客需求),
 * with the store's existing manager notice, so staff know to check the person and confirm in the customer's
 * details. It grants nothing: approval still happens only through the staff confirmation. One item per customer
 * (repeated or competing submissions are not recorded twice). Never blocks the customer's flow.
 */
export type LoginReviewNotice = "sent" | "recorded" | "not_recorded";
export async function remindStoreOfLoginReview(storeId: string, storeSlug: string, phone: string,
  proof: { lineUserId: string; channelId: string; verificationCode: string }): Promise<LoginReviewNotice> {
  try {
    if (await getStoreIndustryModule(storeId) !== "steamfoot") return "not_recorded";
    const rows = await prisma.customer.findMany({ where: { storeId, phone: normalizePhone(phone), mergedIntoCustomerId: null },
      select: { id: true, name: true, userId: true }, take: 2 });
    if (rows.length !== 1) return "not_recorded";
    const { relayCustomerRequest } = await import("./store-customer-requests");
    // One item per customer (several LINE accounts claiming one record do not
    // repeat the notice). The claimant is not verified, so nothing is recorded
    // as the member's own action.
    const result = await relayCustomerRequest({ storeId, storeSlug, requesterKey: loginReviewRequesterKey(storeId, rows[0].id),
      member: { customerId: rows[0].id, userId: null, name: rows[0].name },
      category: "OTHER", memberLoginReview: true, summary: LOGIN_REVIEW_SUMMARY,
      preferredDate: null, people: null, updatesRequestId: null,
      loginReviewEvidence: { requestKey: loginRequestKey(storeId, proof.lineUserId),
        channelKey: "login:" + proof.channelId, verificationCode: proof.verificationCode } });
    return !result.requestRecorded ? "not_recorded" : result.managerNotified ? "sent" : "recorded";
  } catch {
    console.error(JSON.stringify({ event: "liff_login_review_reminder_failed", storeId }));
    return "not_recorded";
  }
}

/** The StoreMemberConnection key of a login request from this verified LINE subject. */
export function loginRequestKey(storeId: string, lineUserId: string) {
  return "login:" + sha256(JSON.stringify([storeId, "line", lineUserId]));
}

/**
 * The login confirmation for this customer is settled (staff confirmed it, or the member's login completed):
 * its reminder item is closed as 已處理 in the same transaction, so the store is not left with a pending item
 * for something already done. Only the login-review item of this customer is touched.
 */
export async function closeLoginReviewReminder(tx: Prisma.TransactionClient, input: {
  storeId: string; customerId: string; by: string; byUserId?: string | null;
  /** The login request (StoreMemberConnection.lineUserId) this settles. */
  settledRequestKey: string;
}) {
  // Another LINE account's claim on the same customer is still open: keep the item so staff still check it.
  const competing = await tx.storeMemberConnection.count({ where: { storeId: input.storeId, customerId: input.customerId,
    status: "PENDING", expiresAt: { gt: new Date() }, lineUserId: { startsWith: "login:", not: input.settledRequestKey } } });
  if (competing) return 0;
  const requesterKey = loginReviewRequesterKey(input.storeId, input.customerId);
  const open = await tx.storeCustomerRequest.findMany({
    where: { storeId: input.storeId, requesterKey, status: { in: ["PENDING", "IN_PROGRESS"] } },
    select: { id: true, status: true, history: true }, take: 5,
  });
  if (!open.length) return 0;
  const { appendCustomerRequestHistory, customerRequestEventKey } = await import("./store-customer-requests");
  const now = new Date();
  const by = input.by.slice(0, 60);
  for (const request of open) {
    await tx.storeCustomerRequest.update({ where: { id: request.id }, data: {
      status: "DONE", statusChangedAt: now, statusById: input.byUserId ?? null, statusByName: by, revision: { increment: 1 },
      history: appendCustomerRequestHistory(request.history,
        { at: now.toISOString(), kind: "status", from: request.status as "PENDING" | "IN_PROGRESS", to: "DONE", by, outcome: "HANDLED" }) as Prisma.InputJsonValue,
    } });
    // Same as a staff completion: the reminder item is marked seen (not deleted).
    await tx.$executeRaw`UPDATE public."DigitalManagerNotice" SET "readAt"=${now},"readById"=${input.byUserId ?? null},"readByName"=${by},revision=revision+1,"updatedAt"=now()
      WHERE "storeId"=${input.storeId} AND "eventKey"=${customerRequestEventKey(request.id)} AND "readAt" IS NULL`;
  }
  return open.length;
}

import "server-only";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { sha256 } from "./line-rebind";

/**
 * A member's pending login confirmation becomes one item in the store's existing reminder center (顧客需求),
 * with the store's existing manager notice, so staff know to check the person and confirm in the customer's
 * details. It grants nothing: approval still happens only through the staff confirmation. One item per Login
 * subject and need (a repeated submission is not recorded twice). Never blocks the customer's flow.
 */
export async function remindStoreOfLoginReview(storeId: string, storeSlug: string, lineUserId: string, phone: string) {
  try {
    if (await getStoreIndustryModule(storeId) !== "steamfoot") return;
    const rows = await prisma.customer.findMany({ where: { storeId, phone: normalizePhone(phone), mergedIntoCustomerId: null },
      select: { id: true, name: true, userId: true }, take: 2 });
    if (rows.length !== 1) return;
    const { relayCustomerRequest } = await import("./store-customer-requests");
    await relayCustomerRequest({ storeId, storeSlug, requesterKey: sha256(JSON.stringify([storeId, "line-login-review", lineUserId])),
      member: { customerId: rows[0].id, userId: rows[0].userId, name: rows[0].name },
      category: "OTHER", summary: "會員專區登入待核對：請當面核對本人與顧客手機上的確認碼，在顧客詳情「會員登入待確認」按確認。",
      preferredDate: null, people: null, updatesRequestId: null });
  } catch {
    console.error(JSON.stringify({ event: "liff_login_review_reminder_failed", storeId }));
  }
}

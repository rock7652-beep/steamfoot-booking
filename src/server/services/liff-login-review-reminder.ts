import "server-only";
import { prisma } from "@/lib/db";
import { normalizePhone } from "@/lib/normalize";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { sha256 } from "./line-rebind";

/**
 * A member's pending login confirmation becomes one item in the store's existing reminder center (顧客需求),
 * with the store's existing manager notice, so staff know to check the person and confirm in the customer's
 * details. It grants nothing: approval still happens only through the staff confirmation. One item per customer
 * (repeated or competing submissions are not recorded twice). Never blocks the customer's flow.
 */
export async function remindStoreOfLoginReview(storeId: string, storeSlug: string, phone: string) {
  try {
    if (await getStoreIndustryModule(storeId) !== "steamfoot") return;
    const rows = await prisma.customer.findMany({ where: { storeId, phone: normalizePhone(phone), mergedIntoCustomerId: null },
      select: { id: true, name: true, userId: true }, take: 2 });
    if (rows.length !== 1) return;
    const { relayCustomerRequest } = await import("./store-customer-requests");
    // One item per customer (several LINE accounts claiming one record do not
    // repeat the notice). The claimant is not verified, so nothing is recorded
    // as the member's own action.
    await relayCustomerRequest({ storeId, storeSlug, requesterKey: sha256(JSON.stringify([storeId, "line-login-review", rows[0].id])),
      member: { customerId: rows[0].id, userId: null, name: rows[0].name },
      category: "OTHER", summary: "會員專區登入待核對：請當面核對本人與顧客手機上的確認碼，在顧客詳情「會員登入待確認」按確認。",
      preferredDate: null, people: null, updatesRequestId: null });
  } catch {
    console.error(JSON.stringify({ event: "liff_login_review_reminder_failed", storeId }));
  }
}

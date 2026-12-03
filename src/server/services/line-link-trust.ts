import "server-only";
import type { LineLinkSource, Prisma } from "@prisma/client";

/**
 * Whether a store notification recipient (Customer.lineUserId) is evidence of
 * who the LINE user is.
 *
 * - PHONE: sent a phone number to the official account. Anyone who knows the
 *   number can do this, so it only makes the LINE a notification recipient.
 * - NULL: bound before the source was recorded; unknown until proven.
 * - CHAT: the LINE that received a store chat link (e.g. trial booking). A link
 *   can be forwarded, so it proves who received it, not who used it.
 * - CODE / TRIAL / STAFF / LOGIN: a code carried by the customer from the store
 *   or their own booking into their chat, staff approval, or a verified LINE Login.
 */
export function isTrustedLineLinkSource(source: LineLinkSource | null | undefined): boolean {
  return source === "CODE" || source === "TRIAL" || source === "STAFF" || source === "LOGIN";
}

type TrustReader = Pick<Prisma.TransactionClient, "account" | "customerIdentityLink">;

/**
 * A recipient is trusted for the customer's owner when its source is trusted,
 * or when it is exactly one of that owner's verified LINE Login identities
 * (same LINE Provider, so the same person). Phone numbers and names never count.
 */
export async function isTrustedLineRecipient(db: TrustReader, customer: {
  userId: string | null; lineUserId: string | null; lineLinkSource: LineLinkSource | null;
}): Promise<boolean> {
  if (!customer.lineUserId) return false;
  if (isTrustedLineLinkSource(customer.lineLinkSource)) return true;
  if (!customer.userId) return false;
  const [account, link] = await Promise.all([
    db.account.findFirst({ where: { userId: customer.userId, provider: "line", providerAccountId: customer.lineUserId }, select: { id: true } }),
    db.customerIdentityLink.findFirst({ where: { userId: customer.userId, provider: "line", providerAccountId: customer.lineUserId }, select: { id: true } }),
  ]);
  return !!(account || link);
}

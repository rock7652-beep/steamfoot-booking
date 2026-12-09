import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

/**
 * A customer whose identity a server-verified channel already established: a
 * signature-verified LINE webhook user linked (LINKED) to a Customer of the
 * store that received the message. Inside this scope `getCurrentUser()`
 * resolves to that customer's own CUSTOMER login, so the existing customer
 * self-service actions (LIFF booking, reschedule) run unchanged with all of
 * their eligibility, entitlement, capacity, limit and idempotency rules.
 *
 * Only server code can enter the scope; nothing a client sends can set it.
 * It never grants a staff role and never outlives the work it wraps.
 */
export type VerifiedChannelCustomer = {
  id: string; name: string; email: null; role: "CUSTOMER";
  staffId: null; customerId: string; storeId: string; storeSlug: string;
  /** A channel customer has no staff login record. */
  loginRecordId?: undefined;
};

const scope = new AsyncLocalStorage<VerifiedChannelCustomer>();

export function runAsVerifiedChannelCustomer<T>(
  customer: { userId: string; customerId: string; name: string; storeId: string; storeSlug: string },
  work: () => Promise<T>,
): Promise<T> {
  return scope.run(Object.freeze({
    id: customer.userId, name: customer.name, email: null, role: "CUSTOMER" as const,
    staffId: null, customerId: customer.customerId, storeId: customer.storeId, storeSlug: customer.storeSlug,
  }), work);
}

export function verifiedChannelCustomer(): VerifiedChannelCustomer | null {
  return scope.getStore() ?? null;
}

/**
 * The store's own authorization for one booking change the customer cannot make themselves: the AI digital butler
 * reschedules this booking inside the self-service cutoff because the store turned on that work permission. Server
 * code enters it only around a single call, inside the verified customer's scope; nothing a client sends can set it,
 * and it names one booking of that customer in that store. The booking rules themselves stay in the reschedule service.
 */
type StoreAuthorizedChange = { storeId: string; customerId: string; bookingId: string };
const storeAuthorized = new AsyncLocalStorage<StoreAuthorizedChange>();

export function runWithStoreAuthorizedReschedule<T>(grant: StoreAuthorizedChange, work: () => Promise<T>): Promise<T> {
  return storeAuthorized.run(Object.freeze({ ...grant }), work);
}

/** Whether this booking change runs under the store's authorization for this same verified customer and store. */
export function storeAuthorizedReschedule(booking: { id: string; storeId: string; customerId: string }): boolean {
  const grant = storeAuthorized.getStore();
  const customer = verifiedChannelCustomer();
  return !!grant && !!customer && grant.bookingId === booking.id && grant.storeId === booking.storeId && grant.customerId === booking.customerId
    && customer.storeId === booking.storeId && customer.customerId === booking.customerId;
}

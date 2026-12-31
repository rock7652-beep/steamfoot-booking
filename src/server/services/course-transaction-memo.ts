import "server-only";

const transactions = new WeakMap<object, Map<string, Promise<unknown>>>();

/**
 * Runs a check once per interactive transaction. A course transaction holds the store lock and the only pooled
 * connection, so repeating the same check for every lesson of a series makes all other queries of the instance wait.
 * Only for facts this transaction cannot change (installed catalog, store module); never for lesson, booking, card or
 * rule rows. An ordinary client is never cached, a failed check is not kept, and the next transaction checks again.
 */
export function oncePerTransaction<T>(tx: object, key: string, check: () => T | Promise<T>): Promise<T> {
  // Prisma's transaction client has no $transaction; an ordinary client lives across requests.
  if (typeof (tx as { $transaction?: unknown }).$transaction === "function") return Promise.resolve(check());
  let entries = transactions.get(tx);
  if (!entries) transactions.set(tx, entries = new Map());
  const known = entries.get(key);
  if (known) return known as Promise<T>;
  const result = (async () => check())();
  entries.set(key, result);
  result.catch(() => { if (entries.get(key) === result) entries.delete(key); });
  return result;
}

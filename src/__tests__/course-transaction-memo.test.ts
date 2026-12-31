import { expect, it, vi } from "vitest";
import { oncePerTransaction } from "@/server/services/course-transaction-memo";

it("shares one check inside a transaction, also when lessons are read in parallel", async () => {
  const tx = {}, check = vi.fn(async () => true);
  expect(await Promise.all([1, 2, 3].map(() => oncePerTransaction(tx, "ready", check)))).toEqual([true, true, true]);
  await oncePerTransaction(tx, "ready", check);
  expect(check).toHaveBeenCalledTimes(1);
});
it("keeps transactions and checks apart", async () => {
  const tx = {}, check = vi.fn(async () => true);
  await oncePerTransaction(tx, "store-a", check); await oncePerTransaction(tx, "store-b", check); await oncePerTransaction({}, "store-a", check);
  expect(check).toHaveBeenCalledTimes(3);
});
it("never keeps a result for an ordinary client", async () => {
  const client = { $transaction: () => undefined }, check = vi.fn(async () => true);
  await oncePerTransaction(client, "ready", check); await oncePerTransaction(client, "ready", check);
  expect(check).toHaveBeenCalledTimes(2);
});
it("propagates a failed check and does not keep it", async () => {
  const tx = {}, check = vi.fn().mockRejectedValueOnce(new Error("not ready")).mockResolvedValue(true);
  await expect(oncePerTransaction(tx, "ready", check)).rejects.toThrow("not ready");
  expect(await oncePerTransaction(tx, "ready", check)).toBe(true);
});

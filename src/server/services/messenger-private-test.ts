import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

// Only populated by the signed, single-sender webhook or its authenticated ticket exchange.
const scope = new AsyncLocalStorage<string>();

export function withMessengerTest<T>(storeId: string, task: () => Promise<T>) {
  return scope.run(storeId, task);
}

export function messengerTestAllowed(storeId: string, revision: string | null, userId?: string) {
  const env = process.env;
  return scope.getStore() === storeId && !!revision && revision === env.MESSENGER_TEST_SETTINGS_REVISION &&
    env.STORE_AI_MESSENGER_STORE_IDS === storeId && !!env.MESSENGER_MEMBER_PILOT_USER_ID &&
    (!userId || userId === env.MESSENGER_MEMBER_PILOT_USER_ID) &&
    /^[a-f0-9]{64}$/.test(env.STORE_AI_MESSENGER_PILOT_KEY ?? "");
}

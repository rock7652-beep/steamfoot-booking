import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/line-config", () => ({ getLineConfigForStore: (storeId: string) => storeId === "steam-ok" ? { accessToken: "t", channelSecret: "s" } : { accessToken: "", channelSecret: "" } }));

const DEST_A = "U" + "a".repeat(32);
const DEST_B = "U" + "b".repeat(32);
// One physical OA per destination; the fixture follows readStoreLineConfigs' consistency rules.
const entry = (storeId: string, slug: string, destination: string) => {
  const n = destination === DEST_A ? "1" : "2";
  return { storeId, slug, providerId: n, loginChannelId: `2${n}`, messagingProviderId: n, messagingChannelId: `4${n}`, liffId: `2${n}-abc`,
    basicId: `@oa${n}`, destination, accessTokenEnv: "TEST_AI_TOKEN", channelSecretEnv: "TEST_AI_SECRET" };
};

describe("storeAiLineConnected", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });
  async function connected(storeId: string, module: "steamfoot" | "course") {
    const { storeAiLineConnected } = await import("@/server/services/store-ai-module");
    return storeAiLineConnected(storeId, module);
  }

  it("steamfoot keeps the store LINE channel check", async () => {
    expect(await connected("steam-ok", "steamfoot")).toBe(true);
    expect(await connected("steam-none", "steamfoot")).toBe(false);
  });

  it("course needs its own configured OA with both secrets present", async () => {
    vi.stubEnv("STORE_LINE_CONFIG_JSON", JSON.stringify([entry("c1", "c-one", DEST_A)]));
    vi.stubEnv("STORE_LINE_ADDITIONAL_CONFIG_JSON", "");
    expect(await connected("c1", "course")).toBe(false);
    vi.stubEnv("TEST_AI_TOKEN", "x");
    vi.stubEnv("TEST_AI_SECRET", "y");
    expect(await connected("c1", "course")).toBe(true);
    expect(await connected("c2", "course")).toBe(false);
  });

  it("a shared OA is not reported as ready for the AI, and bad config never throws", async () => {
    vi.stubEnv("TEST_AI_TOKEN", "x");
    vi.stubEnv("TEST_AI_SECRET", "y");
    vi.stubEnv("STORE_LINE_CONFIG_JSON", JSON.stringify([{ ...entry("c1", "c-one", DEST_A), sharedAccountKey: "k" }, { ...entry("c2", "c-two", DEST_A), sharedAccountKey: "k" }, entry("c3", "c-three", DEST_B)]));
    vi.stubEnv("STORE_LINE_ADDITIONAL_CONFIG_JSON", "");
    expect(await connected("c1", "course")).toBe(false);
    expect(await connected("c3", "course")).toBe(true);
    vi.stubEnv("STORE_LINE_CONFIG_JSON", "not json");
    expect(await connected("c3", "course")).toBe(false);
  });
});

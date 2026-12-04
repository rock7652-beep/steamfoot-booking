import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { CENTRAL_MEMBER_LIFF_ID_BY_STORE } from "@/lib/liff/central-member-config";

/**
 * A store whose member login moved to its own-Provider channel joins an existing
 * member's new LINE id using the existing central LINE login as proof: on first
 * open the new LIFF hops once through the store's central LIFF in the same LINE
 * app, which verifies the member's central LINE login and leaves this short,
 * single-use, HttpOnly proof for the next request. No customer taps anything.
 */
export const PROVIDER_BRIDGE_PROOF_COOKIE = "sf_provider_bridge";
export const PROVIDER_BRIDGE_ATTEMPT_COOKIE = "sf_provider_bridge_try";
const PROOF_SECONDS = 10 * 60;
const COOKIE_PATH = "/api/liff";

function secret(): string | null {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || null;
}

function sign(body: string, key: string): string {
  return createHmac("sha256", key).update("store-provider-bridge:v1\0").update(body).digest("base64url");
}

export function issueProviderBridgeProof(input: { storeId: string; userId: string; now?: number }): string | null {
  const key = secret();
  if (!key) return null;
  const now = Math.floor((input.now ?? Date.now()) / 1000);
  const body = Buffer.from(JSON.stringify({ s: input.storeId, u: input.userId, e: now + PROOF_SECONDS, n: randomUUID() })).toString("base64url");
  return `${body}.${sign(body, key)}`;
}

export function readProviderBridgeProof(value: string | null, storeId: string, now = Date.now()): { userId: string } | null {
  const key = secret();
  if (!key || !value) return null;
  const [body, mac, extra] = value.split(".");
  if (!body || !mac || extra !== undefined) return null;
  const expected = Buffer.from(sign(body, key));
  const actual = Buffer.from(mac);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { s?: unknown; u?: unknown; e?: unknown };
    if (data.s !== storeId || typeof data.u !== "string" || typeof data.e !== "number" || data.e < Math.floor(now / 1000)) return null;
    return { userId: data.u };
  } catch { return null; }
}

function cookie(name: string, value: string, maxAge: number): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${name}=${value}; Path=${COOKIE_PATH}; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}

export const providerBridgeProofCookie = (value: string) => cookie(PROVIDER_BRIDGE_PROOF_COOKIE, value, PROOF_SECONDS);
export const providerBridgeAttemptCookie = () => cookie(PROVIDER_BRIDGE_ATTEMPT_COOKIE, "1", PROOF_SECONDS);
export const clearProviderBridgeProofCookie = () => cookie(PROVIDER_BRIDGE_PROOF_COOKIE, "", 0);

/** The store's existing central member LIFF, opened at its bridge path. */
export function providerBridgeUrl(storeSlug: string): string | null {
  const centralLiffId = CENTRAL_MEMBER_LIFF_ID_BY_STORE[storeSlug];
  return centralLiffId ? `https://liff.line.me/${centralLiffId}/provider-join` : null;
}

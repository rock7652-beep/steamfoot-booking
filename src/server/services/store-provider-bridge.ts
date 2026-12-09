import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { resolveProviderBridgeCentralLiffId } from "@/lib/liff/central-member-config";

/**
 * A store whose member login moved to its own-Provider channel joins an existing
 * member's new LINE id using the existing central LINE login as proof. On first
 * open of an unclaimed LINE id the new LIFF hops once through the store's central
 * LIFF in the same LINE app. The proof is the two LINE-signed logins, each issued
 * after the previous step (a token captured earlier, or reused across steps, never counts):
 *   1. exchange (new LINE id X, fresh ID token) → signed "pending" cookie {store, X, t1}
 *   2. provider-bridge (central ID token of member U issued at or after t1)
 *      → signed "proof" cookie {store, X, U, t2}
 *   3. exchange (X again, ID token issued at or after t2) → joins X to U only when the proof names X.
 * Cookies are HttpOnly, host-only, short-lived and cleared when used.
 */
const PROOF_SECONDS = 10 * 60;
const TRY_SECONDS = 24 * 60 * 60;
/** An ID token counts as a fresh login only for this long (cached tokens do not). */
export const PROVIDER_BRIDGE_FRESH_SECONDS = 3 * 60;

const secure = () => process.env.NODE_ENV === "production";
const cookieName = (name: string) => (secure() ? "__Host-" : "") + name;
export const providerBridgeCookieNames = () => ({
  pending: cookieName("sf_pbridge_pending"),
  proof: cookieName("sf_pbridge_proof"),
  // Renamed 2026-12-05: the old sf_pbridge_try was set for 24h on every hop, so a member whose
  // hop had failed (or who tested before) was held out and sent to store review. Old markers are ignored.
  attempt: cookieName("sf_pbridge_wait"),
});

function secret(): string | null {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || null;
}

function mac(kind: string, body: string, key: string): string {
  return createHmac("sha256", key).update(`store-provider-bridge:v2:${kind}\0`).update(body).digest("base64url");
}

function seal(kind: string, data: Record<string, string>, now: number): string | null {
  const key = secret();
  if (!key) return null;
  const body = Buffer.from(JSON.stringify({ ...data, e: Math.floor(now / 1000) + PROOF_SECONDS, n: randomUUID() })).toString("base64url");
  return `${body}.${mac(kind, body, key)}`;
}

function open(kind: string, value: string | null, storeId: string, now: number): Record<string, unknown> | null {
  const key = secret();
  if (!key || !value) return null;
  const [body, tag, extra] = value.split(".");
  if (!body || !tag || extra !== undefined) return null;
  const expected = Buffer.from(mac(kind, body, key));
  const actual = Buffer.from(tag);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const data = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    if (data.s !== storeId || typeof data.e !== "number" || data.e < Math.floor(now / 1000)) return null;
    return data;
  } catch { return null; }
}

const issuedAt = (data: Record<string, unknown> | null) => (typeof data?.e === "number" ? data.e - PROOF_SECONDS : 0);

export function issueProviderBridgePending(input: { storeId: string; providerSub: string; now?: number }) {
  return seal("pending", { s: input.storeId, p: input.providerSub }, input.now ?? Date.now());
}

export function readProviderBridgePending(value: string | null, storeId: string, now = Date.now()): { providerSub: string; issuedAt: number } | null {
  const data = open("pending", value, storeId, now);
  return typeof data?.p === "string" ? { providerSub: data.p, issuedAt: issuedAt(data) } : null;
}

export function issueProviderBridgeProof(input: { storeId: string; providerSub: string; userId: string; now?: number }) {
  return seal("proof", { s: input.storeId, p: input.providerSub, u: input.userId }, input.now ?? Date.now());
}

export function readProviderBridgeProof(value: string | null, storeId: string, now = Date.now()): { providerSub: string; userId: string; issuedAt: number } | null {
  const data = open("proof", value, storeId, now);
  return typeof data?.p === "string" && typeof data.u === "string" ? { providerSub: data.p, userId: data.u, issuedAt: issuedAt(data) } : null;
}

/** Clock tolerance between LINE's token time and this server (seconds). */
const STEP_ORDER_TOLERANCE_SECONDS = 1;

/**
 * The ID token was issued by LINE at or after the previous step of this hop: a
 * login captured before the hop started (or the token of an earlier step) is not
 * evidence for this step, so each step needs its own new login.
 */
export function isLoginAfterStep(verified: { issuedAt: number }, stepIssuedAt: number): boolean {
  return stepIssuedAt > 0 && verified.issuedAt >= stepIssuedAt - STEP_ORDER_TOLERANCE_SECONDS;
}

/** A just-issued ID token: a cached token from an earlier login does not count. */
export function isFreshLineLogin(verified: { issuedAt: number }, now = Date.now()): boolean {
  const seconds = Math.floor(now / 1000);
  return verified.issuedAt > 0 && verified.issuedAt <= seconds + 60 && seconds - verified.issuedAt <= PROVIDER_BRIDGE_FRESH_SECONDS;
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure() ? "; Secure" : ""}`;
}

export const providerBridgeCookie = {
  pending: (value: string) => cookie(providerBridgeCookieNames().pending, value, PROOF_SECONDS),
  proof: (value: string) => cookie(providerBridgeCookieNames().proof, value, PROOF_SECONDS),
  /** One hop at a time: a failed hop (network, stale token) is retried on a later open, never sent to review for 24h. */
  attempt: () => cookie(providerBridgeCookieNames().attempt, "1", PROOF_SECONDS),
  /** The fresh central login showed no member: no more hops for a day (non-members are not redirected each time). */
  notMember: () => cookie(providerBridgeCookieNames().attempt, "1", TRY_SECONDS),
  clearPending: () => cookie(providerBridgeCookieNames().pending, "", 0),
  clearProof: () => cookie(providerBridgeCookieNames().proof, "", 0),
};

/** The store's existing central member LIFF, opened at its bridge path. */
export function providerBridgeUrl(storeSlug: string): string | null {
  const centralLiffId = resolveProviderBridgeCentralLiffId(storeSlug);
  return centralLiffId ? `https://liff.line.me/${centralLiffId}/provider-join` : null;
}

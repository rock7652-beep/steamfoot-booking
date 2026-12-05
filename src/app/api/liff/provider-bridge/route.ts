/**
 * POST /api/liff/provider-bridge — the central half of the store-Provider join.
 *
 * Opened only from the store's existing central member LIFF (same LINE app,
 * same browser). Verifies that LIFF's ID token on the central Login channel and,
 * when it is an existing member's central LINE login, leaves a short single-use
 * HttpOnly proof for the store-Provider exchange. No session is created and no
 * data is returned: the proof is never visible to the page or forwardable.
 */
import { z } from "zod";
import { resolveCentralMemberLineLoginChannelId, resolveStoreProviderLogin } from "@/lib/liff/central-member-config";
import { verifyLiffIdToken } from "@/lib/liff/verify-id-token";
import { isSameOriginRequest } from "@/lib/request-origin";
import { resolveStoreBySlug } from "@/lib/store-resolver";
import { traceStoreProviderAcceptance, traceSubject } from "@/server/services/store-provider-acceptance-trace";
import { isFreshLineLogin, isLoginAfterStep, issueProviderBridgeProof, providerBridgeCookie, providerBridgeCookieNames,
  readProviderBridgePending } from "@/server/services/store-provider-bridge";
import { readRequestCookie } from "@/lib/request-origin";
import { resolveVerifiedLineCustomer } from "@/server/services/verified-line-customer";
import { completeApprovedLiffLoginRecovery } from "@/server/services/liff-login-recovery";

export const dynamic = "force-dynamic";

const BodySchema = z.object({ idToken: z.string().min(1), storeSlug: z.string().min(1).max(100) });

export async function POST(req: Request): Promise<Response> {
  if (!isSameOriginRequest(req) || !req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return Response.json({ status: "error" }, { status: 403 });
  }
  let body: z.infer<typeof BodySchema>;
  try { body = BodySchema.parse(await req.json()); } catch { return Response.json({ status: "error" }, { status: 400 }); }
  if (!resolveStoreProviderLogin(body.storeSlug)) return Response.json({ status: "error" }, { status: 404 });
  const done = Response.json({ status: "done" }, { status: 200, headers: { "Cache-Control": "no-store" } });
  try {
    const store = await resolveStoreBySlug(body.storeSlug);
    if (!store) return done;
    // Only continues a hop the store-Provider exchange just started for one LINE id.
    const pending = readProviderBridgePending(readRequestCookie(req, providerBridgeCookieNames().pending), store.id);
    if (!pending) { await traceStoreProviderAcceptance("bridge", { result: "no_pending", pendingCookie: !!readRequestCookie(req, providerBridgeCookieNames().pending) }); return done; }
    done.headers.append("Set-Cookie", providerBridgeCookie.clearPending());
    const centralChannelId = resolveCentralMemberLineLoginChannelId();
    const verified = await verifyLiffIdToken(body.idToken, centralChannelId);
    // A cached token from an earlier login (e.g. a shared browser) is not proof.
    await traceStoreProviderAcceptance("bridge", { stage: "verified", central: traceSubject(verified.lineUserId), x: traceSubject(pending.providerSub),
      tokenAgeSeconds: Math.floor(Date.now() / 1000) - verified.issuedAt, issuedBeforeHopSeconds: pending.issuedAt - verified.issuedAt,
      fresh: isFreshLineLogin(verified), afterHop: isLoginAfterStep(verified, pending.issuedAt) });
    if (!isFreshLineLogin(verified) || !isLoginAfterStep(verified, pending.issuedAt)) {
      console.warn("[liff/provider-bridge] stale central ID token", { storeSlug: store.slug,
        tokenAgeSeconds: Math.floor(Date.now() / 1000) - verified.issuedAt, issuedBeforeHopSeconds: pending.issuedAt - verified.issuedAt });
      return done;
    }
    let customer = await resolveVerifiedLineCustomer(store.id, verified.lineUserId, { identityProvider: "line" });
    // A login request on the central channel that staff already approved completes
    // here as it would in the central member area (existing staff-review flow).
    if (!customer && await completeApprovedLiffLoginRecovery(store.id, verified.lineUserId, centralChannelId)) {
      customer = await resolveVerifiedLineCustomer(store.id, verified.lineUserId, { identityProvider: "line" });
    }
    // The fresh central login proves the member; the store's notification recipient is
    // not required to match (older records hold the central id there, or nothing).
    await traceStoreProviderAcceptance("bridge", { stage: "member", found: !!customer?.userId, active: customer?.user?.status === "ACTIVE" });
    if (!customer?.userId || customer.user?.status !== "ACTIVE") {
      done.headers.append("Set-Cookie", providerBridgeCookie.notMember());
      return done;
    }
    const proof = issueProviderBridgeProof({ storeId: store.id, providerSub: pending.providerSub, userId: customer.userId });
    if (proof) done.headers.append("Set-Cookie", providerBridgeCookie.proof(proof));
  } catch (error) {
    // Any failure leaves no proof; the member continues with the existing first-login flow.
    await traceStoreProviderAcceptance("bridge", { result: "error", error: error instanceof Error ? error.name + ":" + error.message.slice(0, 60) : "unknown" });
  }
  return done;
}

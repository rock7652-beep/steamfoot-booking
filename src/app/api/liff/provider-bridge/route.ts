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
import { issueProviderBridgeProof, providerBridgeProofCookie } from "@/server/services/store-provider-bridge";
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
    const centralChannelId = resolveCentralMemberLineLoginChannelId();
    const verified = await verifyLiffIdToken(body.idToken, centralChannelId);
    let customer = await resolveVerifiedLineCustomer(store.id, verified.lineUserId, { identityProvider: "line" });
    // A login request on the central channel that staff already approved completes
    // here as it would in the central member area (existing staff-review flow).
    if (!customer && await completeApprovedLiffLoginRecovery(store.id, verified.lineUserId, centralChannelId)) {
      customer = await resolveVerifiedLineCustomer(store.id, verified.lineUserId, { identityProvider: "line" });
    }
    if (!customer?.userId || customer.user?.status !== "ACTIVE") return done;
    const proof = issueProviderBridgeProof({ storeId: store.id, userId: customer.userId });
    if (proof) done.headers.append("Set-Cookie", providerBridgeProofCookie(proof));
  } catch {
    // Any failure leaves no proof; the member continues with the existing first-login flow.
  }
  return done;
}

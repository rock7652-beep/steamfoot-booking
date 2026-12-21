import { readEntryTrace } from "@/lib/liff/entry-trace";
import { OperationTiming } from "@/lib/operation-timing";
import { resolveStoreBySlug } from "@/lib/store-resolver";
/**
 * POST /api/liff/exchange — LIFF idToken → NextAuth session bootstrap (PR-B)
 *
 * 接 LIFF client `liff.getIDToken()` 取得的 idToken，後端執行：
 *   1. zod body 驗證
 *   2. LINE `/oauth2/v2.1/verify` 驗 idToken (aud / exp / iss)
 *   3. resolveStoreBySlug(slug) → storeId
 *   4. 查 CustomerIdentityLink(provider+lineUserId+storeId)，legacy fallback 查 Customer(storeId, lineUserId)
 *      - 有 → signIn("liff-token", { idToken, storeSlug }) 寫 session cookie
 *             → 200 { status: "session_created", storeSlug, customerId, displayName }
 *      - 無 → 200 { status: "need_onboarding", lineUserId, displayName, storeSlug }
 *
 * Note: 為深度防禦，authorize() 內會 *再做一次* verify。
 *       LINE verify 是 stateless GET ~150ms，再一次的成本可接受。
 *
 * 不在此 PR 範圍：
 *   - need_onboarding 後的補手機 / 建 Customer (PR-C)
 *   - 預約 (PR-D)
 *
 * 路由公開：proxy.ts 對 /api/* 一律放行 (line 238-240)。
 */

import { z } from "zod";
import { signIn } from "@/lib/auth";
import { resolveStoreProviderLogin } from "@/lib/liff/central-member-config";
import { linkStoreProviderLogin, shouldOfferProviderBridge, storeProviderAccountScope } from "@/server/services/store-provider-login-link";
import { isCrossSiteRequest, isSameOriginRequest, readRequestCookie } from "@/lib/request-origin";
import { isFreshLineLogin, issueProviderBridgePending, providerBridgeCookie, providerBridgeCookieNames,
  providerBridgeUrl, readProviderBridgeProof } from "@/server/services/store-provider-bridge";
import { LineIdentityReviewError } from "@/server/services/line-identity-review";
import { createLiffReviewDiagnostic } from "@/server/services/liff-review-diagnostic";
import { canOnboardCentralLineAccountToCourse } from "@/server/services/course-line-onboarding";
import { canOnboardVerifiedBeautyMember } from "@/server/services/beauty-line-onboarding";
import { getStoreIndustryModule } from "@/lib/industry-module-server";
import { resolveVerifiedLineCustomer } from "@/server/services/verified-line-customer";
import { activateVerifiedNotificationMember } from "@/server/services/verified-notification-first-login";
import { completeApprovedLiffLoginRecovery, settleVerifiedLiffLoginRequest } from "@/server/services/liff-login-recovery";
import {
  LiffIdTokenError,
  verifyLiffIdToken,
} from "@/lib/liff/verify-id-token";
import { assertStoreLiffContext, resolveStoreLiffContext } from "@/server/services/store-liff-context";
import { logLineBindEvent } from "@/lib/line-bind-log";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  idToken: z.string().min(1, "idToken is required"),
  storeSlug: z.string().min(1, "storeSlug is required"),
});

type ResponseBody =
  | {
      status: "session_created";
      storeSlug: string;
      customerId: string;
      displayName: string | null;
    }
  | {
      status: "need_onboarding";
      storeSlug: string;
      lineUserId: string;
      displayName: string | null;
      /** Store-Provider login: open the store's central LIFF once to prove the member. */
      providerBridgeUrl?: string;
    }
  | {
      status: "error";
      code:
        | "INVALID_BODY"
        | "MISSING_CHANNEL_CONFIG"
        | "STORE_NOT_FOUND"
        | "ID_TOKEN_INVALID"
        | "ID_TOKEN_EXPIRED"
        | "ID_TOKEN_AUD_MISMATCH"
        | "ID_TOKEN_ISS_MISMATCH"
        | "VERIFY_NETWORK"
        | "SESSION_MINT_FAILED"
        | "IDENTITY_REVIEW_REQUIRED"
        | "INVALID_ORIGIN"
        | "INTERNAL";
      message: string;
      referenceId?: string;
    };

function json(body: ResponseBody, status: number): Response {
  return Response.json(body, { status });
}

export async function POST(req: Request): Promise<Response> {
  const timing = new OperationTiming("liff.exchange");
  try {
    const cookiesOut: string[] = [];
    const response = await exchange(req, timing, cookiesOut);
    for (const cookie of cookiesOut) response.headers.append("Set-Cookie", cookie);
    response.headers.set("Server-Timing", timing.serverTiming());
    const trace = readEntryTrace(req.headers);
    if (trace) console.info("[liff-entry-exchange]", { ...trace, status: response.status });
    return response;
  } finally { timing.finish(); }
}

async function exchange(req: Request, timing: OperationTiming, cookiesOut: string[]): Promise<Response> {
  // ── 0. Only the LIFF page itself may start a session (no cross-site login) ──
  if (isCrossSiteRequest(req) || !req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return json({ status: "error", code: "INVALID_ORIGIN", message: "invalid request" }, 403);
  }

  // ── 1. Parse + validate body ──
  let parsed: z.infer<typeof BodySchema>;
  try {
    const raw = await req.json();
    parsed = BodySchema.parse(raw);
  } catch (err) {
    return json(
      {
        status: "error",
        code: "INVALID_BODY",
        message: err instanceof z.ZodError ? err.issues[0]?.message ?? "invalid body" : "invalid body",
      },
      400
    );
  }
  const { idToken, storeSlug } = parsed;

  // ── 2. Config check ──
  let context;
  try { context = await resolveStoreLiffContext(storeSlug); }
  catch { return json({ status: "error", code: "MISSING_CHANNEL_CONFIG", message: "本店 LINE 設定尚未確認，請聯絡店家" }, 503); }
  const expectedChannelId = context.channelId;

  // ── 3. Verify idToken ──
  let verified;
  try {
    verified = await timing.measure("line_verify", () => verifyLiffIdToken(idToken, expectedChannelId));
  } catch (err) {
    if (err instanceof LiffIdTokenError) {
      const code =
        err.code === "EXPIRED"
          ? "ID_TOKEN_EXPIRED"
          : err.code === "AUD_MISMATCH"
            ? "ID_TOKEN_AUD_MISMATCH"
            : err.code === "ISS_MISMATCH"
              ? "ID_TOKEN_ISS_MISMATCH"
              : err.code === "NETWORK"
                ? "VERIFY_NETWORK"
                : "ID_TOKEN_INVALID";
      const status = err.code === "NETWORK" ? 502 : 401;
      logLineBindEvent({
        path: "liff-exchange",
        status: "verify_failed",
        storeSlug,
        errorCode: code,
      });
      return json({ status: "error", code, message: err.message }, status);
    }
    console.error("[liff/exchange] unexpected verify error", err);
    logLineBindEvent({
      path: "liff-exchange",
      status: "unexpected_error",
      storeSlug,
      errorCode: "VERIFY_THREW",
    });
    return json({ status: "error", code: "INTERNAL", message: "verify failed" }, 500);
  }

  // ── 4. Resolve store ──
  const store = await timing.measure("store", () => resolveStoreBySlug(storeSlug));
  if (!store || (context.config && (store.id !== context.config.storeId || store.slug !== context.config.slug))) {
    logLineBindEvent({
      path: "liff-exchange",
      status: "store_not_found",
      storeSlug,
      lineUserId: verified.lineUserId,
    });
    return json(
      {
        status: "error",
        code: "STORE_NOT_FOUND",
        message: `store not found: ${storeSlug}`,
      },
      404
    );
  }

  try { await timing.measure("store_config", () => assertStoreLiffContext(store, context)); }
  catch { return json({ status: "error", code: "MISSING_CHANNEL_CONFIG", message: "本店 LINE 設定尚未確認" }, 503); }

  // ── 5. Customer lookup ──
  let customer;
  let bridgeUrl: string | undefined;
  const bridge = () => (bridgeUrl ? { providerBridgeUrl: bridgeUrl } : {});
  try {
    customer = await timing.measure("membership", () => resolveVerifiedLineCustomer(store.id, verified.lineUserId, { explainFailure: true, identityProvider: context.identityProvider }));
    // Store-Provider login (new LINE id for an existing member): joined once to the
    // member whose central LINE login this same LINE app freshly proved for this id.
    const providerLogin = resolveStoreProviderLogin(store.slug);
    if (!customer && providerLogin && verified.channelId === providerLogin.channelId && isSameOriginRequest(req)) {
      const names = providerBridgeCookieNames();
      const proofValue = readRequestCookie(req, names.proof);
      if (proofValue) cookiesOut.push(providerBridgeCookie.clearProof()); // single use
      const proof = readProviderBridgeProof(proofValue, store.id);
      // A fresh store login of the same LINE id. It is normally the token issued when this visit opened
      // (before the proof): LINE on iPhone reuses it on the return (isolated acceptance trace 2026-12-05).
      const freshForProof = !!proof && isFreshLineLogin(verified);
      if (proof && !freshForProof) {
        console.warn("[liff/exchange] store-Provider proof with a stale ID token", { storeSlug: store.slug,
          tokenAgeSeconds: Math.floor(Date.now() / 1000) - verified.issuedAt, issuedBeforeProofSeconds: proof.issuedAt - verified.issuedAt });
      }
      if (proof && proof.providerSub === verified.lineUserId && freshForProof) {
        if (await linkStoreProviderLogin({ storeId: store.id, lineUserId: verified.lineUserId,
          channelId: verified.channelId, providerId: providerLogin.providerId, proofUserId: proof.userId }) === "linked") {
          customer = await timing.measure("membership", () => resolveVerifiedLineCustomer(store.id, verified.lineUserId, { explainFailure: true, identityProvider: context.identityProvider }));
        }
      } else if (!proof && isFreshLineLogin(verified) && !readRequestCookie(req, names.attempt) &&
          await shouldOfferProviderBridge(store.id, verified.lineUserId)) {
        const pending = issueProviderBridgePending({ storeId: store.id, providerSub: verified.lineUserId });
        bridgeUrl = pending ? providerBridgeUrl(store.slug) ?? undefined : undefined;
        if (bridgeUrl && pending) cookiesOut.push(providerBridgeCookie.pending(pending), providerBridgeCookie.attempt());
      }
    }
    if (!customer && !context.config && context.identityProvider === "line" &&
        await getStoreIndustryModule(store.id) === "steamfoot") {
      const activation = await activateVerifiedNotificationMember({ storeId: store.id, lineUserId: verified.lineUserId,
        accountScope: storeProviderAccountScope(store.slug, verified.channelId) });
      if (activation === "unavailable") throw new Error("FIRST_LOGIN_ACTIVATION_UNAVAILABLE");
      if (activation === "activated") {
        // Re-resolve the committed ownership before Credentials verifies the
        // token again. Activation alone never counts as a created session.
        customer = await timing.measure("membership", () => resolveVerifiedLineCustomer(store.id, verified.lineUserId, { explainFailure: true, identityProvider: context.identityProvider }));
        if (!customer) throw new Error("FIRST_LOGIN_OWNERSHIP_UNAVAILABLE");
      } else if (await completeApprovedLiffLoginRecovery(store.id, verified.lineUserId, verified.channelId,
          storeProviderAccountScope(store.slug, verified.channelId))) {
        // An approved request for this exact Login subject completes without
        // asking the member to fill the form again.
        customer = await timing.measure("membership", () => resolveVerifiedLineCustomer(store.id, verified.lineUserId, { explainFailure: true, identityProvider: context.identityProvider }));
      }
    }
  } catch (error) {
    if (error instanceof LineIdentityReviewError) {
      let recoveredApprovedMembership = false;
      if (error.reason === "store_membership_unconfirmed") {
        // No session or membership is granted here. The legacy store form may
        // collect a staff-reviewed recovery request for the verified subject.
        try {
          const industry = await getStoreIndustryModule(store.id);
          if (!context.config && industry === "steamfoot") {
            // A central Account can exist before its store membership is linked.
            // Consume only the exact, already staff-approved grant before asking
            // for the form again; never authorize from a phone or another store.
            if (context.identityProvider === "line" &&
                await completeApprovedLiffLoginRecovery(store.id, verified.lineUserId, verified.channelId,
                  storeProviderAccountScope(store.slug, verified.channelId))) {
              customer = await timing.measure("membership", () => resolveVerifiedLineCustomer(store.id, verified.lineUserId,
                { explainFailure: true, identityProvider: context.identityProvider }));
              if (!customer) throw new Error("APPROVED_LOGIN_MEMBERSHIP_UNAVAILABLE");
              recoveredApprovedMembership = true;
            } else {
              return json({ ...bridge(), status: "need_onboarding", storeSlug: store.slug,
                lineUserId: verified.lineUserId, displayName: verified.displayName ?? null }, 200);
            }
          } else if (industry === "course" && await canOnboardCentralLineAccountToCourse({
            storeId: store.id, lineUserId: verified.lineUserId,
            identityProvider: context.identityProvider,
          })) {
            return json({ ...bridge(), status: "need_onboarding", storeSlug: store.slug,
              lineUserId: verified.lineUserId,
              displayName: verified.displayName ?? null }, 200);
          }
          if (industry === "beauty" && context.config && await canOnboardVerifiedBeautyMember({
            storeId: store.id, lineUserId: verified.lineUserId,
            identityProvider: context.identityProvider,
          })) return json({ ...bridge(), status: "need_onboarding", storeSlug: store.slug,
            lineUserId: verified.lineUserId, displayName: verified.displayName ?? null }, 200);
        } catch {
          // A lookup outage must not turn a real membership conflict into onboarding.
          return json({ status: "error", code: "INTERNAL", message: "identity lookup unavailable" }, 503);
        }
      }
      if (!recoveredApprovedMembership) {
        const diagnostic = createLiffReviewDiagnostic({
          storeId: store.id,
          identityProvider: context.identityProvider,
          channelId: verified.channelId,
          verifiedSubject: verified.lineUserId,
          reason: error.reason,
        });
        logLineBindEvent({
          path: "liff-exchange", status: "identity_review_required",
          storeId: store.id, storeSlug: store.slug,
          errorCode: "IDENTITY_REVIEW_REQUIRED", extra: diagnostic,
        });
        // Ownership details stay server-side. A reference is not an access grant.
        return json({ status: "error", code: "IDENTITY_REVIEW_REQUIRED", message: "membership verification required", referenceId: diagnostic.referenceId }, 409);
      }
    } else {
      logLineBindEvent({ path: "liff-exchange", status: "unexpected_error",
        storeId: store.id, storeSlug: store.slug, errorCode: "IDENTITY_LOOKUP_FAILED" });
      return json({ status: "error", code: "INTERNAL", message: "identity lookup unavailable" }, 503);
    }
  }

  if (!customer || !customer.userId) {
    // 沒 customer 或 customer 還沒綁 user → 走 onboarding 補手機 (PR-C)
    logLineBindEvent({
      path: "liff-exchange",
      status: "need_onboarding",
      storeId: store.id,
      storeSlug: store.slug,
      lineUserId: verified.lineUserId,
      customerId: customer?.id ?? null,
    });
    return json(
      {
        ...bridge(),
        status: "need_onboarding",
        storeSlug: store.slug,
        lineUserId: verified.lineUserId,
        displayName: verified.displayName ?? customer?.lineName ?? customer?.name ?? null,
      },
      200
    );
  }

  // ── 6. Mint session via Credentials provider ──
  // authorize() 會 *再做一次* verify + Customer 查詢，這是 NextAuth 端的安全邊界。
  try {
    await timing.measure("session_mint", () => signIn("liff-token", {
      idToken,
      storeSlug: store.slug,
      redirect: false,
    }));
  } catch (err) {
    // authorize() 返回 null 會被 NextAuth 包成 CredentialsSignin AuthError
    logLineBindEvent({
      path: "liff-exchange",
      status: "session_mint_failed",
      storeId: store.id,
      storeSlug: store.slug,
      lineUserId: verified.lineUserId,
      customerId: customer.id,
      userId: customer.userId,
      errorCode: err instanceof Error ? err.name : "Unknown",
    });
    return json(
      {
        status: "error",
        code: "SESSION_MINT_FAILED",
        message: "failed to mint session",
      },
      401
    );
  }

  // Only after Credentials has re-verified the LINE token and minted the
  // correct member session: settle the exact obsolete confirmation, if any.
  // This is best-effort bookkeeping, never a new authentication grant.
  if (!context.config && context.identityProvider === "line") {
    await settleVerifiedLiffLoginRequest({ storeId: store.id, channelId: verified.channelId,
      lineUserId: verified.lineUserId, customerId: customer.id, userId: customer.userId });
  }

  logLineBindEvent({
    path: "liff-exchange",
    status: "session_created",
    extra: readEntryTrace(req.headers),
    storeId: store.id,
    storeSlug: store.slug,
    lineUserId: verified.lineUserId,
    customerId: customer.id,
    userId: customer.userId,
  });

  return json(
    {
      status: "session_created",
      storeSlug: store.slug,
      customerId: customer.id,
      displayName: verified.displayName ?? customer.lineName ?? customer.name ?? null,
    },
    200
  );
}

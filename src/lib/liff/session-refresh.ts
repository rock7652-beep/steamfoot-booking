import { reportLiffMemberSessionExpired } from "./session-events";

export type LiffSessionInput = { idToken: string; storeSlug: string; chatEntry?: string };
export type LiffSessionResult =
  | { status: "session_created"; displayName: string | null }
  | { status: "need_onboarding"; displayName: string | null }
  | { status: "identity_review_required"; referenceId?: string }
  | { status: "expired" }
  | { status: "service_unavailable" };

// Used only to decide whether the currently rendered view can stay mounted.
let verifiedMember: { storeSlug: string; customerId: string; idToken: string } | undefined;

export function currentVerifiedLiffCustomer(storeSlug: string) {
  return verifiedMember?.storeSlug === storeSlug ? verifiedMember.customerId : undefined;
}

export function hasVerifiedLiffTokenChanged(storeSlug: string, idToken: string | null) {
  return verifiedMember?.storeSlug === storeSlug && verifiedMember.idToken !== idToken;
}

/** Every LIFF entry verifies the current LINE identity before using cookies.
 * No success cache: another entry or account may have replaced the session.
 */
export async function refreshLiffSession(
  input: LiffSessionInput,
  exchange?: (input: LiffSessionInput) => Promise<unknown>,
  signal?: AbortSignal,
): Promise<LiffSessionResult> {
  if (!input.idToken) return { status: "expired" };
  try {
    const body = await (exchange ?? (async (payload: LiffSessionInput) => {
      const response = await fetch("/api/liff/exchange", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify(payload),
        ...(signal ? { signal } : {}),
      });
      const value: unknown = await response.json();
      if (!response.ok && !(value && typeof value === "object" &&
          "status" in value && value.status === "error")) return null;
      return value;
    }))(input);
    if (!body || typeof body !== "object" || !("status" in body)) {
      return { status: "service_unavailable" };
    }
    if (body.status === "session_created" && !exchange && "customerId" in body && typeof body.customerId === "string") {
      verifiedMember = { storeSlug: input.storeSlug, customerId: body.customerId, idToken: input.idToken };
    }
    if (body.status === "session_created" || body.status === "need_onboarding") {
      return { status: body.status, displayName:
        "displayName" in body && typeof body.displayName === "string" ? body.displayName : null };
    }
    if (body.status === "error" && "code" in body && body.code === "IDENTITY_REVIEW_REQUIRED") {
      return { status: "identity_review_required", ...("referenceId" in body && typeof body.referenceId === "string" && /^[a-f0-9-]{36}$/.test(body.referenceId) ? { referenceId: body.referenceId } : {}) };
    }
    if (body.status === "error" && "code" in body &&
        (body.code === "ID_TOKEN_EXPIRED" || body.code === "ID_TOKEN_INVALID")) {
      if (!exchange) reportLiffMemberSessionExpired(input.storeSlug);
      return { status: "expired" };
    }
    return { status: "service_unavailable" };
  } catch {
    return { status: "service_unavailable" };
  }
}

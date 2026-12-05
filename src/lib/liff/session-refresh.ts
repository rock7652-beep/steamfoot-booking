import { reportLiffMemberSessionExpired } from "./session-events";

export type LiffSessionInput = { idToken: string; storeSlug: string };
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
    if (body.status === "need_onboarding" && !exchange && "providerBridgeUrl" in body &&
        followProviderBridge(body.providerBridgeUrl)) {
      // The page is leaving for the store's central LIFF; keep the loading state.
      return await new Promise<never>(() => undefined);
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

/**
 * Store-Provider login, first open of an existing member: hop once through the
 * store's existing central LIFF (same LINE app), which proves the member's
 * central LINE login and returns here. Only a LIFF URL at its bridge path, and
 * never twice in a row.
 */
/** TEMPORARY acceptance diagnostics: the server records it only on the isolated acceptance Preview. */
function notFollowed(reason: string): false {
  try {
    void fetch("/api/liff/provider-bridge/trace", { method: "POST", credentials: "same-origin", keepalive: true,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }) }).catch(() => undefined);
  } catch { /* ignore */ }
  return false;
}

function followProviderBridge(url: unknown): boolean {
  if (typeof window === "undefined" || typeof url !== "string" ||
      !/^https:\/\/liff\.line\.me\/\d+-[A-Za-z0-9]+\/provider-join$/.test(url)) return false;
  // Only inside the LINE app, where the central step can prove the login; elsewhere it would hop on every open.
  if (!/\bLine\//i.test(window.navigator.userAgent)) return notFollowed("not_line_app");
  const query = new URLSearchParams(window.location.search);
  // Returned from the bridge (also before LINE's secondary redirect applies liff.state).
  if (query.has("providerBridge") || (query.get("liff.state") ?? "").includes("providerBridge")) return notFollowed("returned");
  // Also guarded here in case the in-app browser drops the server's try cookie.
  try {
    if (window.sessionStorage.getItem("sf-provider-bridge")) return notFollowed("session_guard");
    window.sessionStorage.setItem("sf-provider-bridge", "1");
  } catch { /* storage unavailable: the server-side try cookie still applies */ }
  window.location.replace(url);
  return true;
}

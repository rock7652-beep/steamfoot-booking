import { reportLiffMemberSessionExpired } from "./session-events";
import { refreshLiffSession } from "./session-refresh";
import {
  fetchLiffHealthSummary,
  type FetchLiffHealthSummaryResult,
} from "@/server/actions/liff-health";

type SessionInput = { idToken: string; storeSlug: string };
type RecoveryResult = {
  status: "need_onboarding" | "identity_review_required" | "expired" | "service_unavailable";
};

/** Verify the current LINE identity before any cookie-authenticated health read. */
export async function loadHealthWithSessionRefresh(
  input: SessionInput,
  deps: {
    signal?: AbortSignal;
    readToken?: () => string | null;
    onVerified?: () => void;
    exchange?: (input: SessionInput) => Promise<unknown>;
    loadHealth?: () => Promise<FetchLiffHealthSummaryResult>;
  } = {},
): Promise<FetchLiffHealthSummaryResult | RecoveryResult> {
  let session = await refreshLiffSession(input, deps.exchange, deps.signal, !!deps.readToken);
  if (deps.signal?.aborted) return { status: "service_unavailable" };
  if (session.status === "expired" && deps.readToken) {
    const idToken = deps.readToken();
    if (idToken && idToken !== input.idToken) {
      session = await refreshLiffSession({ ...input, idToken }, deps.exchange, deps.signal);
    } else if (idToken && !deps.exchange) {
      reportLiffMemberSessionExpired(input.storeSlug);
    }
  }
  if (deps.signal?.aborted) return { status: "service_unavailable" };
  if (session.status !== "session_created") return { status: session.status };
  deps.onVerified?.();
  try {
    return await (deps.loadHealth ?? fetchLiffHealthSummary)();
  } catch {
    return { status: "service_unavailable" };
  }
}

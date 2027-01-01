import { settlePageActions } from "@/server/actions/settle-page-actions";
import type { ActionResult } from "@/types";

/** Rejects when the outcome is unknown. Only an explicit `success: false` means the store was not changed. */
export async function requestStoreView(storeId: string, pathname: string): Promise<ActionResult<{ destination: string }>> {
  // Saves already started on this page may still be queued unsent. Opening a new document
  // would drop them, and changing the store first would send them to the wrong store.
  await settlePageActions();
  const response = await fetch("/api/store-view", {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ storeId, pathname }),
  });
  const result = await response.json();
  if (result?.success === false) return result;
  if (result?.success === true && /^\/s\/[^/]+\/admin\/dashboard/.test(result.data?.destination ?? "")) return result;
  throw new Error("STORE_VIEW_RESULT_UNKNOWN");
}

// Leaving is decided before the switch (course-draft-leave). Once the store has
// changed, a native "unsaved changes" prompt could only strand the user on the
// locked old page. Registered on load so it runs before every editor's listener.
let leaving = false;
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", event => { if (leaving) event.stopImmediatePropagation(); }, true);
}

/** A new document never reuses the old store's router tree, queue or data. */
export function openStoreView(destination: string) {
  leaving = true;
  window.location.replace(destination);
}

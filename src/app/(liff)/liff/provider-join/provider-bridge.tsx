"use client";

import { useEffect } from "react";
import LiffLoading from "../loading";
import { getIDToken, initLiff } from "@/lib/liff/client";

/**
 * Opened by the store's existing central member LIFF. Proves the member's
 * central LINE login to the server (which keeps a short HttpOnly proof), then
 * returns to the store's member LIFF. Shows only the usual loading state; any
 * failure simply returns, and the member continues with the existing flow.
 */
export function ProviderBridge({ storeSlug, centralLiffId, memberLiffId }: {
  storeSlug: string; centralLiffId: string; memberLiffId: string;
}) {
  useEffect(() => {
    let cancelled = false;
    const back = () => { if (!cancelled) window.location.replace(`https://liff.line.me/${memberLiffId}/?providerBridge=done`); };
    (async () => {
      try {
        const liff = await initLiff(centralLiffId);
        // Only inside the LINE app, where each launch carries a fresh login of the
        // app's own LINE account. Outside it, return and keep the existing flow.
        const inClient = liff.isInClient();
        if (inClient && !liff.isLoggedIn()) { liff.login(); return; }
        const idToken = inClient ? getIDToken() : null;
        if (idToken) {
          await fetch("/api/liff/provider-bridge", { method: "POST", credentials: "same-origin", cache: "no-store",
            headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken, storeSlug }) });
        }
      } catch {
        // No proof; the member area continues with the existing first-login flow.
      }
      back();
    })();
    return () => { cancelled = true; };
  }, [storeSlug, centralLiffId, memberLiffId]);
  return <LiffLoading />;
}

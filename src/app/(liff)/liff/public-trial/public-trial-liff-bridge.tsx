"use client";

import { useEffect, useState } from "react";
import { CoursePortalBrand } from "@/components/course-portal-navigation";
import {
  getIDToken,
  initLiff,
  isInLineClient,
  isLineAppUserAgent,
} from "@/lib/liff/client";

type BridgeState = "loading" | "expired" | "unavailable";

export function PublicTrialLiffBridge({
  liffId,
  storeSlug,
  storeName,
  contactUrl,
  bookingPath,
  publicFormWithoutLine = false,
}: {
  liffId: string;
  storeSlug: string;
  storeName: string;
  contactUrl: string;
  bookingPath?: string;
  /** The store's public form books without LINE (steamfoot, beauty). */
  publicFormWithoutLine?: boolean;
}) {
  const [state, setState] = useState<BridgeState>("loading");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const openPublicBooking = (source?: "line") => {
        const publicBooking = new URL(
          bookingPath ?? `/pricing/experience/${storeSlug}/book`,
          window.location.origin,
        );
        if (source) publicBooking.searchParams.set("source", source);
        publicBooking.hash = "booking-form";
        window.location.replace(publicBooking.toString());
      };

      // Outside the LINE app (Messenger, Facebook, Instagram, Chrome, Safari)
      // a form that books without LINE is opened directly instead of starting
      // a LINE login. Inside LINE nothing changes; forms that require a LINE
      // identity (fitness) keep their LINE entry.
      if (publicFormWithoutLine && !isLineAppUserAgent()) {
        openPublicBooking();
        return;
      }

      try {
        const sdk = await initLiff(liffId);
        if (cancelled) return;
        if (!isInLineClient()) {
          if (!sdk.isLoggedIn()) {
            sdk.login({ redirectUri: window.location.href });
            return;
          }
        }

        const chatEntry = new URLSearchParams(window.location.search).get("chat");
        const idToken = getIDToken();
        if (!idToken) {
          setState("expired");
          return;
        }

        const response = await fetch("/api/liff/public-trial-entry", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            idToken, storeSlug,
            // One-time entry from the store chat, if this LIFF was opened from it.
            ...(chatEntry ? { chatEntry } : {}),
          }),
        });
        const body = (await response.json().catch(() => null)) as
          | { status: "ok"; entry: string }
          | { status: "error"; code: string }
          | null;
        if (cancelled) return;

        if (body?.status === "ok" && body.entry) {
          const destination = new URL(
            bookingPath ?? `/pricing/experience/${storeSlug}/book`,
            window.location.origin,
          );
          destination.searchParams.set("entry", body.entry);
          // Reuse the verified-identity success guidance without another chat
          // message or a second phone-binding step. Other stores stay unchanged.
          if (storeSlug === "zhubei") destination.searchParams.set("lineTrial", "1");
          destination.hash = "booking-form";
          window.location.replace(destination.toString());
          return;
        }

        // LINE user IDs are scoped to a Provider. If a centrally managed LIFF
        // lives under a different Provider from the store Messaging API, the
        // identity must not be persisted as a notification recipient. Keep the
        // booking usable by falling back to the store's public form instead.
        if (
          body?.status === "error" &&
          body.code === "IDENTITY_SCOPE_MISMATCH"
        ) {
          openPublicBooking("line");
          return;
        }

        setState(
          body?.status === "error" &&
            (body.code === "ID_TOKEN_EXPIRED" || body.code === "ID_TOKEN_INVALID")
            ? "expired"
            : "unavailable",
        );
      } catch {
        if (!cancelled) setState("unavailable");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [liffId, publicFormWithoutLine, storeSlug, bookingPath]);

  return (
    <>
    <header className="flex items-center gap-2 border-b border-[#c2ad72] bg-white px-4 py-2"><CoursePortalBrand storeFirst storeName={storeName}/></header>
    <main className="mx-auto flex min-h-dvh max-w-md items-center px-5 py-12">
      <section className="w-full rounded-2xl border border-earth-200 bg-white p-6 text-center shadow-sm">
        {state === "loading" ? (
          <>
            <div className="mx-auto mt-5 h-9 w-9 animate-spin rounded-full border-2 border-earth-200 border-t-primary-600" aria-hidden />
            <h1 className="mt-4 text-xl font-bold text-earth-900">正在開啟體驗預約</h1>
            <p className="mt-2 text-sm text-earth-500">即將直接進入日期與時段選擇。</p>
          </>
        ) : (
          <>
            <h1 className="mt-4 text-xl font-bold text-earth-900">
              {state === "expired" ? "LINE 登入已逾時" : "體驗預約暫時無法開啟"}
            </h1>
            <p className="mt-2 text-sm leading-6 text-earth-600">
              {state === "expired" ? "請重新整理後再試一次。" : `請稍後再試，或直接聯繫${storeName}協助預約。`}
            </p>
            <div className="mt-5 grid gap-3">
              <button type="button" onClick={() => window.location.reload()} className="min-h-11 rounded-xl bg-primary-600 px-4 text-sm font-bold text-white">
                重新嘗試
              </button>
              <a href={contactUrl || undefined} aria-disabled={!contactUrl} className="flex min-h-11 items-center justify-center rounded-xl border border-earth-200 px-4 text-sm font-semibold text-earth-700">
                聯繫{storeName}
              </a>
            </div>
          </>
        )}
      </section>
    </main>
    </>
  );
}

"use client";

/**
 * LIFF onboarding form (PR-C2)
 *
 * 流程 (plan §1.1 + §3.4)：
 *   1. mount → initLiff(liffId) + getIDToken() + getProfile().displayName (預填姓名)
 *   2. 課程先輸入電話；單一未綁定名單／新電話再填姓名，多人或身分衝突送門市確認。
 *      其他模組維持姓名 / 手機表單。
 *   3. submit → submitOnboarding(...) (server action)
 *      - ok → refreshLiffSession verifies and creates the session
 *             → router.replace(`/s/{slug}/liff`) → LiffShell 重跑 → signed_in
 *      - invalid_phone → inline form error
 *      - bound_other / phone_taken_by_login_account / ambiguous → 阻擋 + 聯繫店家
 *      - expired → 阻擋 + 重新整理
 *      - service_unavailable → 阻擋 + 重新整理 + 聯繫店家
 *
 * Uses the same session refresh as the member entry pages.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { refreshLiffSession } from "@/lib/liff/session-refresh";
import { courseLineOnboardingReturnPath } from "@/lib/course-delivery-links";
import {
  initLiff,
  isInLineClient,
  getIDToken,
  getProfile,
  LiffInitError,
} from "@/lib/liff/client";
import { liffMessages } from "@/lib/liff/messages";
import {
  submitOnboarding,
  type OnboardingActionResult,
} from "./actions";

type FormState =
  | { kind: "initializing" }
  | { kind: "not_in_line_app" }
  | { kind: "expired" }
  | { kind: "identity_review_required"; referenceId?: string }
  | { kind: "login_review_pending"; referenceId: string; verificationCode: string; notice?: "sent" | "recorded" | "not_recorded" }
  | { kind: "service_unavailable" }
  | { kind: "ready"; idToken: string; defaultName: string; pictureUrl: string | null }
  | { kind: "submitting"; idToken: string; defaultName: string; pictureUrl: string | null }
  | {
      kind: "blocked";
      idToken: string;
      defaultName: string;
      pictureUrl: string | null;
      message: string;
      primaryCta: "reload" | null;
      contactStore: boolean;
    }
  | { kind: "completing" };

interface OnboardingFormProps {
  storeSlug: string;
  storeName: string;
  liffId: string;
  /** PR-E：per-store LINE OA 連結（server resolveStorePresentation 注入）。 */
  contactUrl: string;
  firstRegistration?: boolean;
  coursePhoneBinding?: boolean;
}

export function OnboardingForm({ storeSlug, storeName, liffId, contactUrl, firstRegistration = false, coursePhoneBinding = false }: OnboardingFormProps) {
  const router = useRouter();
  const [state, setState] = useState<FormState>({ kind: "initializing" });
  const [reviewCode, setReviewCode] = useState<string | null>(null);
  const [nameValue, setNameValue] = useState("");
  const [phoneValue, setPhoneValue] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [needsName, setNeedsName] = useState(false);

  // iOS may retain the keyboard's viewport offset after the form is replaced
  // by a result. Release focus and reveal the result/header in normal flow.
  useEffect(() => {
    if (!["blocked", "identity_review_required", "login_review_pending", "service_unavailable", "expired", "completing"].includes(state.kind)) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const frame = requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "instant" }));
    return () => cancelAnimationFrame(frame);
  }, [state.kind]);

  // ── 1. mount: init LIFF + 取 idToken + profile ─────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const sdk = await initLiff(liffId);
        if (cancelled) return;
        if (!isInLineClient()) {
          if (new URLSearchParams(window.location.search).get("booking") !== "1") {
            setState({ kind: "not_in_line_app" });
            return;
          }
          if (!sdk.isLoggedIn()) {
            sdk.login({ redirectUri: window.location.href });
            return;
          }
        }
        const idToken = getIDToken();
        if (!idToken) {
          setState({ kind: "expired" });
          return;
        }
        const session = await refreshLiffSession({ idToken, storeSlug });
        if (cancelled) return;
        if (session.status === "session_created") {
          router.replace(courseLineOnboardingReturnPath(storeSlug, window.location.search, coursePhoneBinding));
          return;
        }
        if (session.status !== "need_onboarding") {
          setState({ kind: session.status, ...(session.status === "identity_review_required" ? { referenceId: session.referenceId } : {}) });
          return;
        }
        let defaultName = "";
        let pictureUrl: string | null = null;
        try {
          const profile = await getProfile();
          defaultName = profile.displayName ?? "";
          pictureUrl = profile.pictureUrl ?? null;
        } catch {
          // best-effort，失敗就空著讓使用者輸入
        }
        if (cancelled) return;
        // The LINE display name is often a nickname; store records use the real
        // name, so the field starts empty and asks for it.
        setNameValue("");
        setState({ kind: "ready", idToken, defaultName, pictureUrl });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof LiffInitError) {
          // init 失敗一律歸 service_unavailable（顧客面不需區分）
          console.warn("[onboarding-form] liff.init failed", err.message);
        } else {
          console.warn("[onboarding-form] liff.init unexpected error", err);
        }
        setState({ kind: "service_unavailable" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [liffId, storeSlug, router, coursePhoneBinding]);

  // ── 2. submit ──────────────────────────────────────────
  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFieldError(null);
    if (state.kind !== "ready" && state.kind !== "blocked") return;

    const name = coursePhoneBinding && !needsName ? "" : nameValue.trim();
    const phone = phoneValue.trim();

    if (!name && (!coursePhoneBinding || needsName)) {
      setFieldError(liffMessages.error.missingName);
      return;
    }
    if (!phone) {
      setFieldError(liffMessages.error.missingPhone);
      return;
    }

    const idToken = state.idToken;
    const defaultName = state.defaultName;
    const pictureUrl = state.pictureUrl;
    setState({ kind: "submitting", idToken, defaultName, pictureUrl });

    let result: OnboardingActionResult;
    try {
      result = await submitOnboarding({ idToken, storeSlug, name, phone,
        reviewMode: reviewCode ? "notify_store" : "show_code",
        ...(reviewCode ? { reviewCode } : {}),
      });
    } catch (err) {
      console.error("[onboarding-form] action throw", err);
      setState({ kind: "service_unavailable" });
      return;
    }

    setReviewCode(null);
    switch (result.status) {
      case "show_review_code":
        setReviewCode(result.verificationCode);
        setState({ kind: "ready", idToken, defaultName, pictureUrl });
        return;
      case "needs_name":
        setNeedsName(true);
        setNameValue("");
        setState({ kind: "ready", idToken, defaultName, pictureUrl });
        return;
      case "login_review_pending":
        setState({ kind: "login_review_pending", referenceId: result.referenceId, verificationCode: result.verificationCode, notice: result.notice });
        return;
      case "ok": {
        setState({ kind: "completing" });
        const session = await refreshLiffSession({ idToken, storeSlug });
        if (session.status !== "session_created") {
          setState(session.status === "identity_review_required"
            ? { kind: "identity_review_required", referenceId: session.referenceId }
            : { kind: session.status === "expired" ? "expired" : "service_unavailable" });
          return;
        }
        router.replace(courseLineOnboardingReturnPath(storeSlug, window.location.search, coursePhoneBinding));
        return;
      }

      case "invalid_phone":
        setFieldError(liffMessages.error.invalidPhone);
        setState({ kind: "ready", idToken, defaultName, pictureUrl });
        return;

      case "bound_other":
      case "phone_taken_by_login_account":
      case "not_found":
      case "identity_review_required":
      case "ambiguous":
        setState({ kind: "identity_review_required", ...("referenceId" in result ? { referenceId: result.referenceId } : {}) });
        return;

      case "expired":
        setState({ kind: "expired" });
        return;

      case "service_unavailable":
        setState({ kind: "service_unavailable" });
        return;
    }
  }

  // ── 3. Render ──────────────────────────────────────────
  return (
    <div className="mx-auto flex max-w-md flex-col gap-6 px-4 py-10">
      <header className="text-center">
        <p className="text-xs uppercase tracking-widest text-earth-500">{storeName}</p>
        <h1 className="mt-2 text-2xl font-semibold text-earth-900">
          {firstRegistration ? "加入本店會員" : liffMessages.onboarding.title}
        </h1>
        <p className="mt-2 text-sm text-earth-600">{coursePhoneBinding ? needsName ? "填寫學員姓名，確認本店資料。" : "輸入學員聯絡電話，連結本店課程資料。" : firstRegistration ? "填寫姓名與手機，完成會員登記。" : liffMessages.onboarding.body}</p>
      </header>

      {state.kind === "initializing" && (
        <Loading text={liffMessages.onboarding.initializing} />
      )}

      {state.kind === "not_in_line_app" && (
        <InfoBlock
          tone="earth"
          title={liffMessages.shell.notInLineApp.title}
          body={liffMessages.shell.notInLineApp.body}
          showContactStore
          contactUrl={contactUrl}
        />
      )}

      {state.kind === "expired" && (
        <InfoBlock
          tone="yellow"
          body={liffMessages.error.expired}
          showRetry
          contactUrl={contactUrl}
        />
      )}

      {state.kind === "identity_review_required" && (
        <InfoBlock
          tone="red"
          body={`${liffMessages.error.identityReview}${state.referenceId ? ` 查核編號：${state.referenceId}` : ""}`}
          showRetry
          showContactStore
          contactUrl={contactUrl}
        />
      )}
      {state.kind === "login_review_pending" && (
        <InfoBlock tone="yellow"
          body={coursePhoneBinding ? `已送出電話綁定申請。請向店家出示確認碼 ${state.verificationCode}，確認後重新進入本店，即可查看同電話學員的課程。` : `${state.notice === "sent" ? "已送出門市通知。" : state.notice === "recorded" ? "門市提醒已建立，LINE 送達未確認。" : "已建立核對申請，門市提醒未確認。"}請向店家出示確認碼 ${state.verificationCode}，門市核對本人並確認後，重新開啟會員專區即可直接登入，不需再填資料。請勿重新註冊或解除 LINE 綁定。查核編號：${state.referenceId}`}
          showRetry showContactStore contactUrl={contactUrl} />
      )}

      {state.kind === "service_unavailable" && (
        <InfoBlock
          tone="red"
          body={liffMessages.error.serviceUnavailable}
          showRetry
          showContactStore
          contactUrl={contactUrl}
        />
      )}

      {state.kind === "completing" && (
        <CompletingBlock firstRegistration={firstRegistration} />
      )}

      {(state.kind === "ready" ||
        state.kind === "submitting" ||
        state.kind === "blocked") && (
        <>
          {state.kind === "blocked" && (
            <InfoBlock
              tone="red"
              body={state.message}
              showContactStore={state.contactStore}
              showRetry={state.primaryCta === "reload"}
              contactUrl={contactUrl}
            />
          )}

          {!reviewCode && state.pictureUrl && (
            <div className="flex flex-col items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={state.pictureUrl}
                alt=""
                className="h-16 w-16 rounded-full border border-earth-200 object-cover"
              />
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-col gap-4">
            {reviewCode ? (
              <section aria-live="polite" className="flex min-w-0 flex-col gap-3 text-center">
                <h2 className="text-lg font-semibold text-earth-800">{liffMessages.onboarding.reviewTitle}</h2>
                <strong className="font-mono text-3xl tracking-widest text-earth-800">{reviewCode}</strong>
                <p className="text-sm leading-relaxed text-earth-700">
                  {liffMessages.onboarding.reviewHint}
                </p>
                <p className="text-sm text-earth-700">{liffMessages.onboarding.reviewExpiry}</p>
              </section>
            ) : (<>
            {(!coursePhoneBinding || needsName) && <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-earth-700">
                {coursePhoneBinding ? "學員姓名" : liffMessages.onboarding.nameLabel}
              </span>
              <input
                name="name"
                type="text"
                required
                maxLength={50}
                value={nameValue}
                onChange={(e) => setNameValue(e.target.value)}
                placeholder={liffMessages.onboarding.namePlaceholder}
                disabled={state.kind === "submitting"}
                className="rounded-lg border border-earth-300 px-3 py-2.5 text-base text-earth-900 focus:border-earth-500 focus:outline-none focus:ring-1 focus:ring-earth-500 disabled:bg-earth-50"
                autoComplete="name"
              />
            </label>}
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-earth-700">
                {liffMessages.onboarding.phoneLabel}
              </span>
              <input
                name="phone"
                type="tel"
                required
                inputMode="tel"
                autoComplete="tel"
                value={phoneValue}
                onChange={(e) => { setPhoneValue(e.target.value); if (coursePhoneBinding) setNeedsName(false); }}
                placeholder={liffMessages.onboarding.phonePlaceholder}
                disabled={state.kind === "submitting"}
                className="rounded-lg border border-earth-300 px-3 py-2.5 text-base text-earth-900 focus:border-earth-500 focus:outline-none focus:ring-1 focus:ring-earth-500 disabled:bg-earth-50"
              />
              <span className="text-[11px] text-earth-500">
                {coursePhoneBinding ? "同電話的學員保留各自課程與堂數。" : firstRegistration ? "手機用於預約聯繫" : liffMessages.onboarding.phoneHelp}
              </span>
            </label>

            </>)}
            {fieldError && (
              <p className="text-xs text-red-700" role="alert">
                {fieldError}
              </p>
            )}

            <button
              type="submit"
              disabled={
                state.kind === "submitting" ||
                ((!coursePhoneBinding || needsName) && !nameValue.trim()) ||
                !phoneValue.trim()
              }
              className="mt-2 rounded-xl bg-earth-800 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-earth-700 active:scale-[0.98] disabled:opacity-60"
            >
              {state.kind === "submitting"
                ? liffMessages.onboarding.submitting
                : reviewCode ? liffMessages.onboarding.reviewNotify
                : firstRegistration ? "完成登記" : liffMessages.onboarding.submit}
            </button>

            {reviewCode ? <button type="button" disabled={state.kind === "submitting"}
              className="min-h-11 text-sm text-earth-700 underline" onClick={() => window.location.reload()}>
              {liffMessages.onboarding.reviewRetry}
            </button> : <p className="text-center text-[11px] text-earth-500">
              {firstRegistration ? "資料僅供本店會員服務與聯繫使用。" : liffMessages.onboarding.privacyNote}
            </p>}
          </form>
        </>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────
// Sub-components
// ──────────────────────────────────────────────────────────

function Loading({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-earth-200 bg-white px-4 py-8 text-center">
      <div
        className="h-8 w-8 animate-spin rounded-full border-2 border-earth-300 border-t-earth-700"
        aria-hidden
      />
      <p className="text-sm text-earth-600">{text}</p>
    </div>
  );
}

function CompletingBlock({ firstRegistration = false }: { firstRegistration?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-green-200 bg-green-50 px-4 py-8 text-center">
      <div
        className="h-8 w-8 animate-spin rounded-full border-2 border-green-300 border-t-green-700"
        aria-hidden
      />
      <p className="text-sm font-medium text-green-900">
        {firstRegistration ? "登記完成" : liffMessages.onboarding.successTitle}
      </p>
      <p className="text-xs text-green-700">{firstRegistration ? "正在開啟會員中心…" : liffMessages.onboarding.successBody}</p>
    </div>
  );
}

function InfoBlock({
  tone,
  title,
  body,
  showRetry,
  showContactStore,
  contactUrl,
}: {
  tone: "green" | "red" | "yellow" | "earth";
  title?: string;
  body: string;
  showRetry?: boolean;
  showContactStore?: boolean;
  /** PR-E：per-store LINE OA 連結；showContactStore=true 時必填。 */
  contactUrl: string;
}) {
  const toneClasses: Record<typeof tone, string> = {
    green: "border-green-200 bg-green-50 text-green-900",
    red: "border-red-200 bg-red-50 text-red-900",
    yellow: "border-amber-200 bg-amber-50 text-amber-900",
    earth: "border-earth-200 bg-earth-50 text-earth-900",
  };
  return (
    <div className={`flex flex-col gap-3 rounded-xl border px-4 py-5 text-sm ${toneClasses[tone]}`}>
      {title && <p className="font-medium">{title}</p>}
      <p className="break-words text-sm leading-6 opacity-90">{body}</p>
      <div className="flex flex-wrap gap-2">
        {showRetry && (
          <button
            type="button"
            onClick={() => {
              if (typeof window !== "undefined") window.location.reload();
            }}
            className="inline-flex min-h-11 items-center rounded-md border border-current bg-white/70 px-3 py-2 text-sm font-medium hover:bg-white"
          >
            {liffMessages.error.retryCta}
          </button>
        )}
        {showContactStore && (
          <a
            href={contactUrl || undefined} aria-disabled={!contactUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-md border border-current bg-white/70 px-3 py-2 text-sm font-medium hover:bg-white"
          >
            {liffMessages.error.contactStoreCta}
          </a>
        )}
      </div>
    </div>
  );
}

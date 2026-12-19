"use server";

import { isStoreAiReplyLink, STORE_AI_REPLY_PATH } from "@/lib/store-ai-reply-path";

import { cookies } from "next/headers";
import { randomUUID } from "node:crypto";
import { signIn, signOut } from "@/lib/auth";
import { recordStaffLogin } from "@/server/services/staff-login-audit";
import { AuthError } from "next-auth";
import { prisma } from "@/lib/db";
import { getStoreSlugById } from "@/lib/store-resolver";
import { clearStoreContextCookies } from "@/server/auth/clear-store-context";
import { resolveLoginRedirect } from "@/server/auth/resolve-login-redirect";
import { logoutRedirectForStore } from "@/lib/logout-redirect";
import { normalizePhone } from "@/lib/normalize";

// ============================================================
// hqLoginAction — 後台登入（/hq/login）
// ============================================================

export type LoginState = { error: string | null; redirectTo?: string };

export async function serviceStaffLoginAction(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const phone = normalizePhone(String(formData.get("phone") ?? ""));
  const password = String(formData.get("password") ?? "");
  const storeSlug = String(formData.get("storeSlug") ?? "");

  if (!/^09\d{8}$/.test(phone) || password.length < 6 || !storeSlug) {
    return { error: "請輸入正確手機號碼與至少 6 碼密碼" };
  }

  try {
    await signIn("service-staff-phone", {
      phone,
      password,
      storeSlug,
      redirectTo: `/s/${storeSlug}/staff/my-bookings`,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return { error: "手機號碼或密碼不正確" };
    }
    throw error;
  }
  return { error: null };
}

export async function serviceStaffLogoutAction(formData: FormData) {
  const storeSlug = String(formData.get("storeSlug") ?? "demo");
  await clearStoreContextCookies();
  await signOut({ redirectTo: `/s/${storeSlug}/staff/login` });
}

export async function hqLoginAction(
  _prev: LoginState,
  formData: FormData
): Promise<LoginState> {
  const email = formData.get("email") as string;
  const password = formData.get("password") as string;
  // 從表單取得 store context（由 /hq/login?store=X 傳入）
  const fromStoreSlug = formData.get("storeSlug") as string | null;

  if (!email || !password) {
    return { error: "請輸入 Email 和密碼" };
  }

  // 查 user — 同時決定 redirectTo、提供錯誤訊息辨識
  // 後台登入（/hq/login）細分錯誤，方便 debug；顧客登入保持模糊以防帳號列舉攻擊
  let user: Awaited<ReturnType<typeof findLoginUser>> = null;
  try {
    user = await findLoginUser(email);
  } catch (err) {
    console.error("[hqLoginAction] DB lookup failed", {
      email,
      error: err instanceof Error ? err.message : String(err),
    });
    return { error: "系統暫時異常，請稍後再試" };
  }

  if (!user) {
    await recordStaffLogin(null, "FAILED", "帳號不存在");
    return { error: "此帳號不存在，請確認 Email 是否正確" };
  }

  if (user.status !== "ACTIVE") {
    await recordStaffLogin(user, "FAILED", "帳號已停用");
    return { error: "此帳號已停用，請聯絡管理員" };
  }

  // 解析 user 所屬店 slug — 給 resolver 用
  let userStoreSlug: string | null = null;
  try {
    const storeId = user.staff?.storeId ?? user.customer?.storeId ?? null;
    userStoreSlug = storeId ? await getStoreSlugById(storeId) : null;
  } catch (err) {
    console.warn("[hqLoginAction] resolve userStoreSlug failed", {
      email,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  // 中樞 redirect 決策 — 所有 role × entry 組合集中在 resolver 處理
  const decision = resolveLoginRedirect({
    userRole: user.role,
    entry: "hq",
    targetStoreSlug: fromStoreSlug,
    userStoreSlug,
  });

  // Only a fixed store dashboard destination may receive the sealed reply reference.
  const replyThread = formData.get("replyThread");
  const destination = isStoreAiReplyLink(replyThread) && /^\/s\/[a-zA-Z0-9_-]{1,100}\/admin\/dashboard$/.test(decision.redirectTo)
    ? `${decision.redirectTo.replace(/\/dashboard$/, STORE_AI_REPLY_PATH)}?thread=${encodeURIComponent(replyThread)}`
    : process.env.SUBSCRIPTION_REFERRALS_ENABLED === "true"
    && formData.get("intent") === "subscription-referral" && user.role === "OWNER"
    && userStoreSlug && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(userStoreSlug)
    ? `/s/${userStoreSlug}/admin/dashboard/settings/subscription-referrals`
    : process.env.SUBSCRIPTION_REFERRALS_ENABLED === "true" && formData.get("intent") === "subscription-referral" && user.role === "ADMIN"
      ? "/hq/dashboard/stores/referrals"
      // LINE 日報「查看待辦」: reopen the reminder center on the dashboard the role resolver already chose; nothing else.
      : formData.get("intent") === "notices" && /^\/(s\/[a-zA-Z0-9_-]{1,100}\/admin|hq)\/dashboard$/.test(decision.redirectTo)
        ? `${decision.redirectTo}?notices=open` : decision.redirectTo;

  if (decision.clearStoreContext) {
    await clearStoreContextCookies();
  }

  (await cookies()).set("course-setup-login-v1",randomUUID(),{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",path:"/"});
  try {
    await signIn("credentials", {
      email,
      password,
      redirectTo: destination,
      // Complete authentication and cookies here, then let the browser navigate.
      // A streamed Server Action redirect can fetch a protected deployment's
      // Vercel authentication page and preload its assets on our own origin.
      redirect: false,
    });
  } catch (e) {
    if (e instanceof AuthError) {
      // user 已確認存在 + ACTIVE → AuthError 代表密碼錯
      return { error: "密碼錯誤，請重新輸入" };
    }
    throw e;
  }

  return { error: null, redirectTo: destination };
}

async function findLoginUser(email: string) {
  return prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      role: true,
      status: true,
      staff: { select: { storeId: true } },
      customer: { select: { storeId: true } },
    },
  });
}

// ============================================================
// loginAction — 保留相容性（legacy /login redirect 到 /hq/login）
// ============================================================

/** @deprecated 使用 hqLoginAction 代替 */
export async function loginAction(
  _prev: LoginState,
  formData: FormData
): Promise<LoginState> {
  return hqLoginAction(_prev, formData);
}

// ============================================================
// logoutAction
// ============================================================

export async function logoutAction(formData?: FormData) {
  const storeSlug = formData?.get("storeSlug") as string | null;
  const redirectTo = logoutRedirectForStore(storeSlug);
  // 清除 store context cookie，避免登出後殘留的 store-slug / active-store-id
  // 污染下一次 HQ 登入流程。signOut() 僅清 NextAuth session cookie。
  await clearStoreContextCookies();
  // signOut() 內部會呼叫 redirect()，Next.js redirect 以 throw 實現。
  // 只 catch 非 redirect error 以加 log；redirect error 必須原樣重拋，
  // 否則登出會卡在 server action 不會跳頁。
  try {
    await signOut({ redirectTo });
  } catch (err) {
    if (isRedirectError(err)) {
      // signOut 成功 → redirect throw。再清一次 store context cookie 作為防呆。
      await clearStoreContextCookies();
      throw err;
    }
    console.error("[logoutAction] signOut failed (non-redirect)", {
      redirectTo,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

/** Next.js 的 redirect() 用 throw 實現；error.digest 以 "NEXT_REDIRECT" 開頭。 */
function isRedirectError(err: unknown): boolean {
  return (
    err instanceof Error &&
    "digest" in err &&
    typeof (err as { digest?: unknown }).digest === "string" &&
    (err as { digest: string }).digest.startsWith("NEXT_REDIRECT")
  );
}

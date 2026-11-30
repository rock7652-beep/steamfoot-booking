import { memoizeReadRequest, verifiedStaffRead } from "@/server/services/read-request-memo";
import {measureMusicRead} from "@/lib/music-read-timing";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { isStaffRole } from "@/lib/permissions";
import { resolveCentralMemberCustomerForStore } from "@/server/services/central-member-resolver";
import { VIEWED_STORE_COOKIE_NAME } from "@/lib/store-view-mode-constants";
import { registerAuditActor } from "@/server/services/audit-actor-context";
import { verifiedChannelCustomer } from "@/lib/verified-channel-customer";

// ============================================================
// Session helpers
// ============================================================

type CustomerSessionUser = {
  id: string;
  role: string;
  staffId: string | null;
  customerId: string | null;
  storeId: string | null;
  storeSlug: string | null;
};

/**
 * 解析這次 request 所屬店舖。
 *
 * 顧客可從不同店舖入口登入，因此 URL/proxy 注入的 store slug 優先於
 * JWT 內可能過期的 storeId。若 request context 不可用，再退回 session store。
 */
async function resolveCustomerRequestStore(user: CustomerSessionUser): Promise<{
  storeId: string;
  storeSlug: string | null;
} | null> {
  let requestStoreSlug: string | null = null;
  try {
    const headerList = await headers();
    const cookieStore = await cookies();
    requestStoreSlug =
      headerList.get("x-store-slug") ??
      cookieStore.get("store-slug")?.value ??
      null;
  } catch {
    // 非 request context（例如部分 isolated tests）時，改用 session store。
  }

  if (requestStoreSlug && requestStoreSlug !== "__hq__") {
    try {
      const store = await prisma.store.findUnique({
        where: { slug: requestStoreSlug },
        select: { id: true, slug: true },
      });
      if (store) return { storeId: store.id, storeSlug: store.slug };
    } catch (error) {
      console.error("[getCurrentUser] request store lookup failed", {
        userId: user.id,
        requestStoreSlug,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return user.storeId
    ? { storeId: user.storeId, storeSlug: user.storeSlug ?? requestStoreSlug }
    : null;
}

/**
 * 防漏網：JWT 可能在 LINE OAuth 綁定 Customer 前就已簽發，造成 session.customerId
 * 暫時為 null，但 DB 的 Customer / CustomerIdentityLink 已經完成。
 *
 * 所有 server page/action 都會經過 getCurrentUser()，因此在這裡依「目前店舖」
 * 找回 canonical Customer，可一次保護預約、方案、健康評估與個人資料等前台功能，
 * 避免各頁用 `if (!user.customerId) redirect(...)` 形成 redirect loop。
 */
async function recoverMissingCustomerIdentity<T extends CustomerSessionUser>(user: T): Promise<T> {
  if (user.role !== "CUSTOMER") return user;

  const requestStore = await resolveCustomerRequestStore(user);
  if (!requestStore) return user;

  try {
    const linkedMembership = await resolveCentralMemberCustomerForStore(
      user.id,
      requestStore.storeId,
    );

    const customer =
      (linkedMembership
        ? {
            id: linkedMembership.customerId,
            storeId: linkedMembership.storeId,
            store: { slug: linkedMembership.storeSlug },
          }
        : null) ??
      (!user.customerId
        ? await prisma.customer.findFirst({
            where: {
              userId: user.id,
              storeId: requestStore.storeId,
              mergedIntoCustomerId: null,
            },
            select: {
              id: true,
              storeId: true,
              store: { select: { slug: true } },
            },
          })
        : null);

    if (!customer) {
      // A store-scoped request must never retain another store's Customer from
      // the JWT. Clearing it makes direct URL tampering fail closed even when a
      // Server Action runs without rendering the customer layout first.
      if (user.customerId && user.storeId !== requestStore.storeId) {
        return {
          ...user,
          customerId: null,
          storeId: requestStore.storeId,
          storeSlug: requestStore.storeSlug,
        };
      }
      return user;
    }

    if (user.customerId !== customer.id || user.storeId !== customer.storeId) {
      console.info("[getCurrentUser] resolved customer for request store", {
        userId: user.id,
        customerId: customer.id,
        storeId: customer.storeId,
        source: linkedMembership ? "identity-link" : "legacy-user-link",
      });
    }

    return {
      ...user,
      customerId: customer.id,
      storeId: customer.storeId,
      storeSlug: customer.store.slug,
    };
  } catch (error) {
    // 同店暫時失敗仍保留 session；跨店查詢失敗不得沿用另一店的 Customer。
    console.error("[getCurrentUser] customer identity recovery failed", {
      userId: user.id,
      storeId: requestStore.storeId,
      error: error instanceof Error ? error.message : String(error),
    });
    if (user.customerId && user.storeId !== requestStore.storeId) {
      return {
        ...user,
        customerId: null,
        storeId: requestStore.storeId,
        storeSlug: requestStore.storeSlug,
      };
    }
    return user;
  }
}

/**
 * Server Actions do not always retain the rewritten page pathname headers that
 * a dashboard render receives. A staff JWT may also predate its Staff relation.
 * Recover the active Staff identity from either the route store slug or the
 * dashboard's selected-store cookie. The cookie only narrows the lookup: the
 * signed-in user must still own an ACTIVE Staff row for that store.
 */
async function recoverMissingStaffIdentity<T extends CustomerSessionUser>(user: T): Promise<T> {
  if (!isStaffRole(user.role) || user.role === "ADMIN" || user.storeId) return user;

  let requestStoreSlug: string | null = null;
  let selectedStoreId: string | null = null;
  try {
    const headerList = await headers();
    const cookieStore = await cookies();
    requestStoreSlug =
      headerList.get("x-store-slug") ??
      cookieStore.get("store-slug")?.value ??
      null;
    selectedStoreId = cookieStore.get(VIEWED_STORE_COOKIE_NAME)?.value ?? null;
  } catch {
    return user;
  }

  if (requestStoreSlug === "__hq__") requestStoreSlug = null;
  if (!requestStoreSlug && !selectedStoreId) return user;

  try {
    const staff = await prisma.staff.findFirst({
      where: {
        userId: user.id,
        status: "ACTIVE",
        ...(requestStoreSlug
          ? { store: { slug: requestStoreSlug } }
          : { storeId: selectedStoreId! }),
      },
      select: { id: true, storeId: true, store: { select: { slug: true } } },
    });
    if (!staff) return user;
    return {
      ...user,
      staffId: staff.id,
      storeId: staff.storeId,
      storeSlug: staff.store.slug,
    };
  } catch (error) {
    console.error("[getCurrentUser] staff identity recovery failed", {
      userId: user.id,
      requestStoreSlug,
      selectedStoreId,
      error: error instanceof Error ? error.message : String(error),
    });
    return user;
  }
}

/** 取得當前 session user（null = 未登入）— React cache 確保同一 request 只查一次 */
const getAuthenticatedUser = cache(async () => {
  const session = await measureMusicRead("session.auth",()=>auth());
  if (!session?.user) return null;
  const user = await recoverMissingStaffIdentity(await recoverMissingCustomerIdentity(session.user));
  if (user.loginRecordId && isStaffRole(user.role)) {
    const { touchStaffLogin } = await import("@/server/services/staff-login-audit");
    await measureMusicRead("session.loginAudit",()=>touchStaffLogin(user.loginRecordId!, user.id));
  }
  return registerAuditActor(user);
});

/** Store switching must recover even when the previous selection was removed. */
export async function requireHqStoreSwitchActor() {
  const user = await getAuthenticatedUser();
  if (!user || user.role !== "ADMIN") throw new AppError("FORBIDDEN", "僅總部可切換店舖");
  return user;
}

const getSessionCurrentUser = cache(() => memoizeReadRequest("session.current-user", async () => {
  const user = await getAuthenticatedUser();
  if (!user) return null;
  if (user.role === "ADMIN") {
    const { isHqStoreView } = await import("@/lib/hq-store-view");
    if (await measureMusicRead("session.hqView",()=>isHqStoreView(user))) {
      const { getActiveStoreForRead } = await import("@/lib/store");
      const storeId = await measureMusicRead("session.routeStore",()=>getActiveStoreForRead(user));
      if (!storeId) throw new AppError("FORBIDDEN", "請先選擇有效的店舖");
      const { registerHqStoreViewContext } = await import("@/lib/hq-store-view-context");
      registerHqStoreViewContext(user, storeId);
    }
  }
  return registerAuditActor(user);
}));

/**
 * 目前使用者。伺服器已驗證的通路顧客（例如官方 LINE 已綁定會員，見
 * verified-channel-customer）只在該範圍內以本人顧客身分執行，不經 cookie session。
 */
export async function getCurrentUser() {
  const channel = verifiedChannelCustomer();
  if (channel) return registerAuditActor(channel);
  return getSessionCurrentUser();
}

/** 取得 session；若未登入拋出 UNAUTHORIZED */
export async function requireSession() {
  const user = await getCurrentUser();
  if (!user) throw new AppError("UNAUTHORIZED", "請先登入");
  return user;
}

/** 要求任意員工身份（ADMIN / OWNER / PARTNER） */
export async function requireStaffSession() {
  const user = await requireSession();
  if (!isStaffRole(user.role)) {
    // 記下呼叫堆疊，方便將來找出哪個 server action / query 在顧客流程裡誤用了 staff guard。
    // 直接走 console（伺服器端）即可，避免帶入 logger 的循環依賴。
    if (process.env.NODE_ENV !== "production" || process.env.LOG_STAFF_GUARD_LEAK === "1") {
      console.warn("[requireStaffSession] non-staff hit staff guard", {
        role: user.role,
        userId: user.id,
        customerId: user.customerId ?? null,
        stack: new Error("staff-guard-stack").stack?.split("\n").slice(1, 6).join("\n"),
      });
    }
    throw new AppError("FORBIDDEN", "此功能僅限員工使用");
  }
  if (!user.storeId && user.role !== "ADMIN") {
    throw new AppError("UNAUTHORIZED", "缺少店舖資訊，請登出後重新登入");
  }
  if (user.role !== "ADMIN" && user.storeId) {
    const {getStoreIndustryModule}=await import("@/lib/industry-module-server");
    const verified=verifiedStaffRead();
    const activeInThisRead=!!verified&&verified.userId===user.id&&verified.role===user.role&&verified.storeId===user.storeId&&verified.staffId===user.staffId;
    await measureMusicRead(activeInThisRead?"session.staffMetadata.hit":"session.staffMetadata.miss",async()=>{});
    if (await getStoreIndustryModule(user.storeId) === "course" && !activeInThisRead && !await prisma.staff.findFirst({where:{id:user.staffId ?? "",userId:user.id,storeId:user.storeId,status:"ACTIVE"}})) throw new AppError("FORBIDDEN","本店工作權限已停用");
  }
  return user;
}

/** 要求 Admin 身份 */
export async function requireAdminSession() {
  const user = await requireSession();
  const { isHqStoreView } = await import("@/lib/hq-store-view");
  if (user.role !== "ADMIN" || await isHqStoreView(user)) {
    throw new AppError("FORBIDDEN", "此功能僅限總部使用，請先返回 HQ 總部");
  }
  return user;
}

/** @deprecated 使用 requireAdminSession() 代替 */
export const requireOwnerSession = requireAdminSession;

/** 取得當前 Staff 記錄（所有員工角色皆有）— React cache 同一 request 只查一次 */
export const getCurrentStaff = cache(async () => {
  const user = await getCurrentUser();
  if (!user?.staffId) return null;
  return prisma.staff.findUnique({
    where: { id: user.staffId },
  });
});

/**
 * 取得當前 Customer 記錄。
 *
 * ⚠ 穩定性提醒：session.user.customerId 可能 stale（JWT 尚未刷新、顧客資料
 * 已被刪除、清庫後殘留 cookie、跨環境 session）。本函式驗 DB；若 stale 會：
 *   - 記 warning（含 staleCustomerId）
 *   - 回傳 null（與「未綁定」同義）
 * 不會 throw、不會用 stale 指向回傳虛假資料。
 *
 * 若 caller 需要進一步走 fallback resolver（用 userId / email / phone 找回），
 * 改呼叫 `resolveCustomerForUser` 而非本函式。
 */
export async function getCurrentCustomer() {
  const user = await getCurrentUser();
  if (!user?.customerId) return null;
  const customer = await prisma.customer.findUnique({
    where: { id: user.customerId },
  });
  if (!customer) {
    console.warn("[getCurrentCustomer] sessionCustomerId STALE — returning null", {
      userId: user.id,
      staleCustomerId: user.customerId,
      sessionStoreId: user.storeId ?? null,
    });
  }
  return customer;
}

/**
 * 驗證 session.user.customerId 是否仍指向真實存在的 Customer row。
 *
 * - 回傳 customerId（合法）：DB 存在
 * - 回傳 null：sessionCustomerId 為 null/空 OR stale（指向不存在的 row）
 *
 * 用法：給「只需要快速判斷有無 customer 上下文」的 page / route handler，
 * 取代裸的 `if (!user.customerId) redirect(...)` 寫法 — 後者在 stale 時
 * 會通過判斷然後查 DB 拿 null，造成 silent 空畫面。
 *
 * 若已經要走完整 resolve（含 userId/email/phone fallback），改用
 * `resolveCustomerForUser`。
 */
export async function resolveValidatedCustomerId(
  user: { id: string; customerId: string | null } | null,
): Promise<string | null> {
  if (!user?.customerId) return null;
  const exists = await prisma.customer.findUnique({
    where: { id: user.customerId },
    select: { id: true },
  });
  if (!exists) {
    console.warn(
      "[resolveValidatedCustomerId] sessionCustomerId STALE — caller should treat as no customer",
      { userId: user.id, staleCustomerId: user.customerId },
    );
    return null;
  }
  return user.customerId;
}

import { getCurrentUser } from "@/lib/session";
import { prisma } from "@/lib/db";
import { AppLink as Link } from "@/components/app-link";
import { ProfileForm } from "./profile-form";
import { missingRequiredFields } from "@/lib/customer-completion";
import { getStoreContext } from "@/lib/store-context";
import { resolveCustomerForUser } from "@/server/queries/customer-completion";
import { customerWelcomeTitle } from "@/lib/customer-welcome";
import { resolveCentralMembershipsForUser } from "@/server/services/central-member-resolver";
import { getCustomerLoginMethods } from "@/server/queries/customer-login-methods";
import { LoginMethodsCard } from "./login-methods-card";
import { CareConsentCard } from "./care-consent-card";
import { getConfiguredStoreLine, storeLineIdentityProvider } from "@/lib/store-line-config";
import { redirect } from "next/navigation";
import { resolveProfileSuccessDestination } from "@/lib/profile-success-destination";

interface PageProps {
  searchParams: Promise<{
    complete?: string;
    next?: string;
    link?: string;
    provider?: string;
  }>;
}

/**
 * 我的資料
 *
 * 兼任「完成註冊」入口：
 *   - ?complete=1 → 顯示 onboarding 提示，按鈕文案改「完成註冊」
 *   - ?next=/s/... → 儲存成功後自動跳回原路徑
 *
 * Hardening:
 *   - 不做 role 檢查（由 (customer)/layout.tsx 處理）
 *   - 不對 !customer 做 redirect("/")（會被 proxy 導回 /book → 看起來像「跳回首頁」）
 *   - 找不到 Customer 時顯示 onboarding 提示並提供空表單，讓顧客完成資料
 */
export default async function ProfilePage({ searchParams }: PageProps) {
  const sp = await searchParams;
  const onboardingMode = sp?.complete === "1";
  const nextPath = sp?.next ?? null;

  const user = await getCurrentUser();
  const profileStoreCtx = await getStoreContext();
  const prefix = `/s/${profileStoreCtx?.storeSlug ?? "zhubei"}`;
  // Customer-facing brand text must come from the same resolved Store record
  // as the page context. Do not map a slug to a brand or silently default to
  // another store's name.
  const profileStore = profileStoreCtx?.storeId
    ? await prisma.store.findUnique({
        where: { id: profileStoreCtx.storeId },
        select: { name: true, industryModule: true },
      })
    : null;
  const welcomeTitle = customerWelcomeTitle(profileStore);
  const storeLineConfig = profileStore?.industryModule === "COURSE" && profileStoreCtx
    ? getConfiguredStoreLine(profileStoreCtx.storeId) : null;
  const storeLineProvider = storeLineConfig ? storeLineIdentityProvider(storeLineConfig) : undefined;
  const centralMember = user
    ? await resolveCentralMembershipsForUser(user.id)
    : { memberships: [], conflicts: [] };
  const loginMethods = user
    ? await getCustomerLoginMethods(user.id, storeLineProvider)
    : {
        phone: { linked: false, maskedValue: null },
        google: { linked: false, maskedValue: null },
        line: { linked: false },
      };
  // ── 以統一 resolver 找出本 session 對應的 customer ──────
  // 同一份邏輯也用於 updateProfileAction，確保「顯示看到的人」= 「儲存更新的人」
  type ProfileCustomer = {
    id: string;
    name: string;
    phone: string;
    email: string | null;
    gender: string | null;
    birthday: Date | null;
    address: string | null;
  };
  let customer: ProfileCustomer | null = null;
  // 表單需要知道 User 是否已有 passwordHash —— 控制密碼欄位是必填還是「留空＝不變更」
  let hasPassword = false;
  if (user) {
    try {
      const storeId = user.storeId ?? profileStoreCtx?.storeId ?? null;
      const [resolved, userPwRow] = await Promise.all([
        resolveCustomerForUser({
          userId: user.id,
          sessionCustomerId: user.customerId ?? null,
          sessionEmail: user.email ?? null,
          storeId,
          storeSlug: profileStoreCtx?.storeSlug ?? null,
        }),
        prisma.user.findUnique({
          where: { id: user.id },
          select: { passwordHash: true },
        }),
      ]);
      hasPassword = !!userPwRow?.passwordHash;
      console.info("[profile.page] resolved", {
        userId: user.id,
        sessionCustomerId: user.customerId ?? null,
        sessionEmail: user.email ?? null,
        storeId,
        resolvedCustomerId: resolved.customer?.id ?? null,
        reason: resolved.reason,
        hasPassword,
      });
      if (resolved.customer) {
        // 取完整欄位（resolver 只回必要欄位）
        const full = await prisma.customer.findUnique({
          where: { id: resolved.customer.id },
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
            gender: true,
            birthday: true,
            address: true,
          },
        });
        if (full) customer = full;
      }
    } catch (err) {
      console.error("[profile.page] resolve failed", err);
    }
  }

  // E6 回店關懷同意：只在蒸足門市、本店已開啟回店關懷或本人已同意（方便取消）時顯示。
  let careConsent: { show: boolean; consented: boolean } = { show: false, consented: false };
  if (customer && profileStoreCtx?.storeId && profileStore?.industryModule === "STEAMFOOT") {
    try {
      const [state, active] = await Promise.all([
        import("@/server/services/care-automation").then((m) => m.readCareConsent(profileStoreCtx.storeId, customer!.id)),
        prisma.careAutomationSetting.count({ where: { storeId: profileStoreCtx.storeId, mode: { not: "OFF" } } }),
      ]);
      careConsent = { show: active > 0 || state.consented, consented: state.consented };
    } catch (err) {
      console.error("[profile.page] care consent read failed", err instanceof Error ? err.name : "UnknownError");
    }
  }

  const birthdayStr = customer?.birthday
    ? customer.birthday.toISOString().slice(0, 10)
    : null;

  // 年齡計算
  let age: number | null = null;
  if (customer?.birthday) {
    const today = new Date();
    const birth = new Date(customer.birthday);
    age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
      age--;
    }
  }

  const customerForForm = customer
    ? {
        name: customer.name ?? "",
        // OAuth 佔位 phone（_oauth_xxx）不顯示給使用者，讓他們自己填
        phone:
          customer.phone && !customer.phone.startsWith("_oauth_")
            ? customer.phone
            : "",
        email: customer.email,
        gender: customer.gender,
        birthday: birthdayStr,
        address: customer.address,
      }
    : {
        name: user?.name ?? "",
        phone: "",
        email: user?.email ?? null,
        gender: null,
        birthday: null,
        address: null,
      };

  const missing = missingRequiredFields({
    name: customerForForm.name,
    phone: customerForForm.phone,
    email: customerForForm.email,
    birthday: customer?.birthday ?? null,
    gender: customerForForm.gender,
  });
  const needsCompletion = missing.length > 0;
  // The action re-renders this page after saving. Use persisted completion
  // instead of leaving ?complete=1 sticky while client session sync runs.
  if (onboardingMode && !needsCompletion) {
    const destination = resolveProfileSuccessDestination({ nextPath, onboardingMode, prefix });
    if (destination) redirect(destination);
  }
  const showOnboardingBanner = onboardingMode || needsCompletion;
  const hasExternalLogin =
    loginMethods.line.linked || loginMethods.google.linked;
  return (
    <div>
      <div className="mb-6 flex items-center gap-3">
        {/* 補件模式：不顯示返回連結，避免顧客繞過 */}
        {!showOnboardingBanner && (
          <Link href={`${prefix}/book`} className="flex min-h-[44px] min-w-[44px] items-center justify-center text-earth-700 hover:text-earth-900 lg:hidden">
            &larr;
          </Link>
        )}
        <h1 className="text-2xl font-bold text-earth-900">我的資料</h1>
      </div>

      <div className="space-y-6">
        {sp.link === "success" && (
          <div className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800">
            登入方式已安全連結。
          </div>
        )}
        {sp.link === "conflict" && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
            此{sp.provider === "line" ? " LINE" : " Google"}帳號已連結其他會員，系統未做任何變更。請聯絡門市協助確認。
          </div>
        )}
        {sp.link === "expired" && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800">
            安全補綁已逾時或驗證不完整，系統未做任何變更。請重新操作一次。
          </div>
        )}
        {/* 完成註冊 / 補件 onboarding 提示 */}
        {showOnboardingBanner && (
          <div className="rounded-2xl border border-primary-200 bg-primary-50/60 px-5 py-5 text-base">
            {!customer ? (
              <>
                <p className="text-lg font-bold text-primary-800">
                  {welcomeTitle}
                </p>
                <p className="mt-2 text-base text-primary-800">
                  請先完成基本資料，才能開始預約與使用服務。
                </p>
              </>
            ) : (
              <>
                <p className="text-lg font-bold text-primary-800">
                  首次使用請完成基本資料
                </p>
                <p className="mt-2 text-base text-primary-800">
                  為了方便預約與聯繫，請先補齊基本資料後再繼續。
                </p>
              </>
            )}
          </div>
        )}

        {/* 基本資料 */}
        {!showOnboardingBanner && <LoginMethodsCard methods={loginMethods} />}

        {!showOnboardingBanner && (
          <Link
            href={`${prefix}/member-link`}
            className="block rounded-2xl border border-primary-200 bg-primary-50/60 p-5 transition hover:border-primary-300 hover:bg-primary-50"
          >
            <p className="font-bold text-primary-800">連結我的會員資料</p>
            <p className="mt-1 text-sm leading-relaxed text-primary-700">
              用同一個中央帳號連結各門市會員，並確認 LINE 通知身份。
            </p>
            <p className="mt-3 text-sm font-semibold text-primary-800">開始安全連結 →</p>
          </Link>
        )}

        <div
          id="phone-login-settings"
          className="scroll-mt-6 rounded-2xl border border-earth-200 bg-white p-4 shadow-sm sm:p-6"
        >
          <h2 className="mb-5 text-lg font-bold text-earth-900">基本資料</h2>
          <ProfileForm
            customer={customerForForm}
            age={age}
            hasPassword={hasPassword}
            hasExternalLogin={hasExternalLogin}
            onboardingMode={showOnboardingBanner}
            nextPath={nextPath}
          />
        </div>

        {!showOnboardingBanner && careConsent.show && profileStore && (
          <CareConsentCard storeName={profileStore.name} initialConsent={careConsent.consented} />
        )}

        {!showOnboardingBanner && (
          <div className="rounded-2xl border border-earth-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-bold text-earth-900">已連結門市</h2>
            <div className="mt-4 divide-y divide-earth-200 rounded-xl border border-earth-200 px-4">
              {centralMember.memberships.map((membership) => (
                <p key={membership.storeId} className="py-4 font-medium text-earth-900">
                  {membership.storeName}
                </p>
              ))}
              {centralMember.memberships.length === 0 && (
                <p className="py-4 text-sm text-earth-600">目前尚未找到已連結門市。</p>
              )}
            </div>
            <p className="mt-4 text-center text-sm text-earth-500">
              資料有誤？請聯絡門市協助
            </p>
          </div>
        )}

      </div>
    </div>
  );
}

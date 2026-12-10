"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/session";
import { getStoreContext } from "@/lib/store-context";
import { resolveCustomerForUser } from "@/server/queries/customer-completion";
import { readMemberCareConsentView, setMemberCareMessage } from "@/server/services/care-automation";

/**
 * 會員本人開關本店的「關懷訊息」（體驗後關懷＋AI 回店關懷）。
 * 只能由顧客本人在會員專區操作；身分沿用「我的資料」同一支 resolver，只寫本店、本人。
 * 店家與員工沒有代為同意的入口。
 */
export async function setMyCareConsentAction(input: { consent: boolean }) {
  try {
    const { consent } = z.object({ consent: z.boolean() }).parse(input);
    const user = await getCurrentUser();
    if (!user || user.role !== "CUSTOMER") return { success: false as const, error: "請先登入會員" };
    const storeCtx = await getStoreContext();
    const storeId = user.storeId ?? storeCtx?.storeId ?? null;
    if (!storeId) return { success: false as const, error: "無法確認門市，請重新整理" };
    const resolved = await resolveCustomerForUser({ userId: user.id, sessionCustomerId: user.customerId ?? null, sessionEmail: user.email ?? null, storeId, storeSlug: storeCtx?.storeSlug ?? null });
    if (!resolved.customer || resolved.customer.storeId !== storeId) return { success: false as const, error: "找不到本店會員資料，請聯絡門市" };
    // 開啟只在本店畫面有提供開關時才接受（與會員專區顯示同一判斷）；關閉隨時可以。
    if (consent && !(await readMemberCareConsentView(storeId, resolved.customer.id)).show) return { success: false as const, error: "本店目前未開放關懷訊息" };
    const result = await setMemberCareMessage(storeId, resolved.customer.id, consent);
    if (consent && result.blocked) return { success: false as const, error: "您先前的會員資料中已停止接收本店關懷，如需恢復請聯絡門市" };
    revalidatePath("/profile");
    return { success: true as const, consent: result.on };
  } catch {
    return { success: false as const, error: "儲存失敗，請稍後再試" };
  }
}

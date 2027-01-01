import { cookies } from "next/headers";
import { requireStaffSession } from "@/lib/session";
import { resolveAuthorizedConcreteStore } from "@/lib/store";
import { OWN_STORE_VALUE, VIEWED_STORE_COOKIE_NAME } from "@/lib/store-view-mode-constants";
import { AppError, handleActionError } from "@/lib/errors";
import type { ActionResult } from "@/types";
import { OperationTiming } from "@/lib/operation-timing";
import { persistFollowupAudit } from "@/server/services/operation-audit-outbox";

/**
 * Switch a non-HQ staff user into a descendant read-only view context.
 *
 * Called only from a route handler. The caller opens `destination` as a fresh
 * document: a Server Action response shares the client router's queue, where a
 * background URL update or slow action of the old page drops or delays it.
 */
export async function switchViewedStore(
  viewedStoreId: string,
  currentPathname = "/dashboard",
): Promise<ActionResult<{ destination: string }>> {
  const timing = new OperationTiming("store.switch.owner");
  let destination: string;
  try {
    const user = await requireStaffSession();
    if (user.role !== "OWNER") {
      throw new AppError("FORBIDDEN", "只有母店店長可切換展店");
    }
    if (!user.storeId) {
      throw new AppError("UNAUTHORIZED", "缺少店舖資訊，請重新登入");
    }

    const cookieStore = await cookies();
    const requestedStoreId = !viewedStoreId || viewedStoreId === OWN_STORE_VALUE
      ? user.storeId
      : viewedStoreId;
    const authorizedStore = await resolveAuthorizedConcreteStore(
      user,
      requestedStoreId,
      "switch",
    );

    // The caller may preserve a dashboard path, never a destination host/store.
    // Drop query filters and reject dot segments, encoded paths and backslashes.
    const dashboardPath = currentPathname.match(
      /^(?:\/s\/[^/]+\/admin|\/hq)?(\/dashboard(?:\/[a-zA-Z0-9_-]+)*\/?)$/,
    )?.[1] ?? "/dashboard";
    destination = `/s/${encodeURIComponent(authorizedStore.slug)}/admin${dashboardPath}`;

    if (authorizedStore.id === user.storeId) {
      cookieStore.delete(VIEWED_STORE_COOKIE_NAME);
    } else {
      await persistFollowupAudit({
        actorUserId: user.id,
        actorNameSnapshot: user.name,
        storeId: authorizedStore.id,
        module: "SHARED",
        targetType: "StoreView",
        targetId: authorizedStore.id,
        action: "VIEW_CROSS_STORE",
        summary: `切換跨店檢視請求「${authorizedStore.name}」`,
        after: {
          ownStoreId: user.storeId,
          viewedStoreId: authorizedStore.id,
          viewedStoreName: authorizedStore.name,
        },
      });
      cookieStore.set(VIEWED_STORE_COOKIE_NAME, authorizedStore.id, {
        path: "/",
        sameSite: "lax",
        httpOnly: true,
      });
    }

  } catch (e) {
    return handleActionError(e);
  } finally {
    timing.finish();
  }
  return { success: true, data: { destination } };
}

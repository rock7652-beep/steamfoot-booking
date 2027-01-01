import { switchViewedStore } from "@/server/services/store-view-switch";

/** Viewing context only; existing OWNER/descendant-store authorization and audit apply. */
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return Response.json({ success: false, error: "請從目前網站切換店舖" }, { status: 403 });
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body.storeId !== "string" || !body.storeId.trim() || body.storeId.length > 100 ||
      typeof body.pathname !== "string" || body.pathname.length > 500) {
    return Response.json({ success: false, error: "請選擇店舖" }, { status: 400 });
  }
  const result = await switchViewedStore(body.storeId, body.pathname);
  return Response.json(result, { status: result.success ? 200 : 403 });
}

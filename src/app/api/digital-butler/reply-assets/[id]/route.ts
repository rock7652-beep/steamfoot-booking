import { prisma } from "@/lib/db";
import { getCurrentUser } from "@/lib/session";
import { checkPermission } from "@/lib/permissions";
import { validateStoreAccess } from "@/lib/store";
import { requireDigitalButlerEntitlement } from "@/lib/digital-butler-entitlement";
import { validDigitalButlerReplyAssetUrl } from "@/server/services/digital-butler-reply-assets";
export const dynamic = "force-dynamic";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  try {
    const { id } = await params;
    const url = new URL(request.url); const storeId = url.searchParams.get("store") ?? "";
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { operatingStatus: true } });
    if (!store || !["ACTIVE", "TRIAL"].includes(store.operatingStatus)) return missing();
    const signed = validDigitalButlerReplyAssetUrl(storeId, id, Number(url.searchParams.get("expires")), url.searchParams.get("signature") ?? "");
    if (!signed) {
      if (url.searchParams.get("preview") !== "1") return missing();
      const user = await getCurrentUser();
      if (!user || !await checkPermission(user.role, user.staffId, "plans.edit")) return missing();
      await validateStoreAccess(user, storeId, "read");
      await requireDigitalButlerEntitlement(storeId);
    }
    const asset = await prisma.digitalButlerReplyAsset.findFirst({ where: { id, storeId }, select: { content: true, mimeType: true } });
    if (!asset) return missing();
    return new Response(Buffer.from(asset.content), { headers: { "Content-Type": asset.mimeType, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" } });
  } catch { return missing(); }
}

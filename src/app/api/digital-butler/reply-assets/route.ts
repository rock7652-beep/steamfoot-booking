import sharp from "sharp";
import { AppError, handleActionError } from "@/lib/errors";
import { createReplyImageAsset } from "@/server/services/digital-butler-reply-assets";
import { requireWritablePermission } from "@/lib/permissions";
import { resolveWriteStoreId } from "@/lib/store";
import { requireDigitalButlerEntitlement } from "@/lib/digital-butler-entitlement";
import { beautySandboxSameOrigin } from "../../../../../scripts/beauty-sandbox-qa-scope.mjs";
export const runtime = "nodejs";
const MAX = 2 * 1024 * 1024;
export async function POST(request: Request) {
  try {
    if (!beautySandboxSameOrigin(request.url, request.headers.get("origin"), process.env)) return Response.json({ error: "請從後台操作" }, { status: 403 });
    const user = await requireWritablePermission("plans.edit");
    const storeId = await resolveWriteStoreId(user);
    if (!storeId || request.headers.get("x-store-id") !== storeId) return Response.json({ error: "門市已切換，請重新開啟設定" }, { status: 403 });
    await requireDigitalButlerEntitlement(storeId);
    const reader = request.body?.getReader();
    if (!reader) throw Error("請選擇圖片");
    const chunks: Uint8Array[] = []; let size = 0;
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > MAX) { await reader.cancel(); return Response.json({ error: "圖片請小於 2 MB" }, { status: 413 }); }
      chunks.push(value);
    }
    const image = sharp(Buffer.concat(chunks), { limitInputPixels: 20_000_000, failOn: "warning" });
    const meta = await image.metadata();
    if (!["jpeg", "png", "webp"].includes(meta.format ?? "") || (meta.pages ?? 1) !== 1) throw Error("請上傳 JPG、PNG 或 WebP 靜態圖片");
    const content = await image.rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer();
    // Bound abandoned drafts too. Uploads are private, immutable and never deleted by announcement saves.
    const id = await createReplyImageAsset(storeId, Uint8Array.from(content));
    if (!id) return Response.json({ error: "圖片已達 100 張上限，請聯絡管理者整理素材" }, { status: 400 });
    return Response.json({ id }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const result = error instanceof AppError ? handleActionError(error) : null;
    return Response.json({ error: result && !result.success ? result.error : "圖片上傳失敗，請確認圖片格式及大小後重試" },
      { status: error instanceof AppError && error.code === "FORBIDDEN" ? 403 : error instanceof AppError && error.code === "UNAUTHORIZED" ? 401 : 400 });
  }
}

import { beforeEach, expect, it, vi } from "vitest";
import sharp from "sharp";
const h = vi.hoisted(() => ({
  writable: vi.fn(), scope: vi.fn(), entitled: vi.fn(), user: vi.fn(), permission: vi.fn(), access: vi.fn(),
  db: { store: { findUnique: vi.fn() }, digitalButlerReplyAsset: { findFirst: vi.fn(), create: vi.fn(), count: vi.fn() }, $transaction: vi.fn(), $executeRaw: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: h.db }));
vi.mock("@/lib/base-url", () => ({ deriveBaseUrl: () => "https://qa.example.invalid" }));
vi.mock("@/lib/permissions", () => ({ requireWritablePermission: h.writable, checkPermission: h.permission }));
vi.mock("@/lib/store", () => ({ resolveWriteStoreId: h.scope, validateStoreAccess: h.access }));
vi.mock("@/lib/session", () => ({ getCurrentUser: h.user }));
vi.mock("@/lib/digital-butler-entitlement", () => ({ requireDigitalButlerEntitlement: h.entitled }));
import { AppError } from "@/lib/errors";
import { POST } from "@/app/api/digital-butler/reply-assets/route";
import { GET } from "@/app/api/digital-butler/reply-assets/[id]/route";
import { digitalButlerReplyAssetUrl } from "@/server/services/digital-butler-reply-assets";
const assetId = "11111111-1111-4111-8111-111111111111";
beforeEach(() => {
  vi.resetAllMocks(); process.env.DIGITAL_BUTLER_ENCRYPTION_KEY = Buffer.alloc(32, 4).toString("base64url");
  h.writable.mockResolvedValue({ id: "owner", role: "OWNER" }); h.scope.mockResolvedValue("store-a"); h.entitled.mockResolvedValue(undefined);
  h.user.mockResolvedValue({ id: "owner", role: "OWNER" }); h.permission.mockResolvedValue(true); h.access.mockResolvedValue("store-a");
  h.db.store.findUnique.mockResolvedValue({ operatingStatus: "ACTIVE" }); h.db.digitalButlerReplyAsset.count.mockResolvedValue(0);
  h.db.digitalButlerReplyAsset.findFirst.mockResolvedValue({ content: new Uint8Array([1]), mimeType: "image/jpeg" });
  h.db.$transaction.mockImplementation(async (fn) => fn(h.db));
});
const request = (body: Uint8Array, headers: Record<string, string> = {}) => new Request("https://qa.example.invalid/api/digital-butler/reply-assets", {
  method: "POST", headers: { origin: "https://qa.example.invalid", "x-store-id": "store-a", ...headers }, body: Buffer.from(body),
});
it("rejects CSRF and changed-store uploads before image persistence", async () => {
  expect((await POST(request(new Uint8Array([1]), { origin: "https://evil.invalid" }))).status).toBe(403);
  expect(h.writable).not.toHaveBeenCalled();
  expect((await POST(request(new Uint8Array([1]), { "x-store-id": "store-b" }))).status).toBe(403);
  expect(h.db.digitalButlerReplyAsset.create).not.toHaveBeenCalled();
});
it("checks writable permission and HQ entitlement independently", async () => {
  h.writable.mockRejectedValueOnce(new AppError("FORBIDDEN", "唯讀"));
  expect((await POST(request(new Uint8Array([1])))).status).toBe(403);
  h.entitled.mockRejectedValueOnce(new AppError("FORBIDDEN", "功能未開通"));
  expect((await POST(request(new Uint8Array([1])))).status).toBe(403);
  expect(h.db.digitalButlerReplyAsset.create).not.toHaveBeenCalled();
});
it("bounds the actual body, rejects SVG and normalizes PNG into a metadata-free JPEG", async () => {
  expect((await POST(request(new Uint8Array(2 * 1024 * 1024 + 1)))).status).toBe(413);
  expect((await POST(request(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')))).status).toBe(400);
  expect(h.db.digitalButlerReplyAsset.create).not.toHaveBeenCalled();
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: "white" } }).png().toBuffer();
  expect((await POST(request(png))).status).toBe(200);
  const data = h.db.digitalButlerReplyAsset.create.mock.calls[0][0].data;
  expect(data.storeId).toBe("store-a"); expect(data.mimeType).toBe("image/jpeg");
  expect((await sharp(data.content).metadata()).format).toBe("jpeg");
});
it("serves confirmed-send bearer URLs without a session, but rejects tampering and unsigned draft reads", async () => {
  h.user.mockResolvedValue(null);
  const url = digitalButlerReplyAssetUrl("store-a", assetId);
  const context = { params: Promise.resolve({ id: assetId }) };
  const response = await GET(new Request(url), context);
  expect(response.status).toBe(200); expect(h.user).not.toHaveBeenCalled();
  expect(response.headers.get("cache-control")).toBe("no-store"); expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect((await GET(new Request(url.replace("store=store-a", "store=store-b")), context)).status).toBe(404);
  expect((await GET(new Request(`https://qa.example.invalid/api/digital-butler/reply-assets/${assetId}?store=store-a`), context)).status).toBe(404);
});
it("keeps draft previews behind permission, store access, entitlement and store operation status", async () => {
  const url = `https://qa.example.invalid/api/digital-butler/reply-assets/${assetId}?store=store-a&preview=1`;
  const context = { params: Promise.resolve({ id: assetId }) };
  h.permission.mockResolvedValueOnce(false);
  expect((await GET(new Request(url), context)).status).toBe(404);
  h.access.mockRejectedValueOnce(new Error("other store"));
  expect((await GET(new Request(url), context)).status).toBe(404);
  h.entitled.mockRejectedValueOnce(new Error("locked"));
  expect((await GET(new Request(url), context)).status).toBe(404);
  h.db.store.findUnique.mockResolvedValueOnce({ operatingStatus: "SUSPENDED" });
  expect((await GET(new Request(url), context)).status).toBe(404);
  expect((await GET(new Request(url), context)).status).toBe(200);
});

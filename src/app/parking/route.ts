import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { resolveStoreAddress } from "@/lib/store-location-defaults";
import { storeParkingMapUrl } from "@/lib/store-parking-map";

/**
 * `/s/[storeSlug]/parking`：轉到 Google 地圖，搜尋該店地址附近的停車場。
 * 目的地只由該店地址（與會員頁顯示的相同）組成，不接受任何網址參數。
 */
export async function GET(request: NextRequest) {
  const slug = request.headers.get("x-store-slug");
  const store = slug ? await prisma.store.findUnique({ where: { slug }, select: { shopConfig: { select: { address: true } } } }) : null;
  const url = slug && store ? storeParkingMapUrl(resolveStoreAddress(slug, store.shopConfig?.address)) : null;
  if (!url) {
    return new Response("這家門市尚未提供地址，請直接詢問門市停車資訊。", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  const response = NextResponse.redirect(url, 302);
  // The store may change its address at any time.
  response.headers.set("cache-control", "no-store");
  return response;
}

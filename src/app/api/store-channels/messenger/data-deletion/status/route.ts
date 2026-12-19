import { prisma } from '@/lib/db';
export const dynamic = 'force-dynamic';
const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow' };
export async function GET(request: Request) {
  const values = new URL(request.url).searchParams.getAll('code');
  if (values.length !== 1 || !/^[a-f0-9]{64}$/.test(values[0])) return new Response('查無此資料刪除請求。', { status: 404, headers });
  try {
    const rows = await prisma.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "MetaDataDeletionReceipt" WHERE "id"=${values[0]}`;
    if (!rows[0]) return new Response('查無此資料刪除請求。', { status: 404, headers });
    return new Response('已完成：已刪除本次 Facebook Login 授權者的粉專授權憑證、粉專名稱與待選粉專清單，並停止相關連接。僅保留防止舊授權恢復所需的授權雜湊對應碼與停用路由記錄，以及此刪除確認碼。本請求不會刪除門市獨立建立的預約、付款及其他顧客資料。', { headers });
  } catch { return new Response('目前無法查詢，請稍後再試。', { status: 503, headers }); }
}

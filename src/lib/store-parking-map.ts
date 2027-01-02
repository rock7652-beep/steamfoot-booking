/** Google 地圖上該地址附近的停車場；沒有地址就沒有連結。免金鑰、免費用，不讀取停車場資料。 */
export function storeParkingMapUrl(address: string | null | undefined): string | null {
  const place = address?.trim();
  return place ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${place} 附近停車場`)}` : null;
}

/** 顧客看到的短連結（由 `/parking` 轉址），AI 不必逐字重現一長串編碼後的地址。 */
export function storeParkingLink(baseUrl: string, slug: string): string {
  return `${baseUrl}/s/${encodeURIComponent(slug)}/parking`;
}

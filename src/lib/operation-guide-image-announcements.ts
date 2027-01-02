import type { OperationGuide } from "./operation-guide-types";
export const imageAnnouncementGuides: OperationGuide[] = [{
  "id": "IMG01", "publicHelp": true,
  "category": "hours",
  "title": "如何在首頁放課表或營業時間圖片？",
  "summary": "在圖片公告上傳、排序及排程圖片，再儲存發布。",
  "answer": "開啟「圖片公告」，上傳 JPG 或 PNG，選填顯示日期，最後儲存。",
  "keywords": "圖片公告 課表 月課表 營業時間 行銷 圖片上傳 輪播 上下架 A4 兩欄 三欄 原比例 橫式橫幅 直式海報 中央裁切 前台版型 全螢幕 店家公告 AI辨識內容 等待辨識 辨識中 重新辨識 停止引用 恢復引用 未發現活動內容 AI已引用 多張海報 公告摘要 活動漏掉 報名方式 優惠條件",
  "path": "店務管理 → 圖片公告",
  "steps": [
    "確認目前門市，點「上傳圖片」，最多保留 5 張。",
    "拖曳或使用上下箭頭排序；點「編輯」設定日期、啟用狀態及每張圖片的前台版型。",
    "點「儲存」，確認顯示「已儲存 ✓」。"
  ],
  "important": "公告只提供圖片資訊，不會變更實際預約時段、課程或名額。圖片只在目前門市使用，不會跨店發布。",
  "success": "有效圖片出現在該門市前台首頁，顧客可點擊放大。",
  "details": [
    "上架日期留空代表立即，下架日期留空代表不限；日期依台灣時間計算，下架當日仍可顯示。",
    "每張圖片可選原比例完整顯示、橫式橫幅中央裁切或直式海報完整顯示；既有圖片預設原比例。含文字的課表先核對橫幅裁切是否遮住內容，需要完整資訊時選原比例或直式海報。透明背景補白，不拉伸圖片。",
    "JPG／PNG 上傳前自動壓縮；解析度偏低會提醒，儲存前確認文字清晰。",
    "管理清單在一般桌機以兩欄、寬螢幕以三欄排列；編輯時上下架日期並排，窄畫面維持單欄，不需縮小文字。",
    "圖片自動顯示於目前門市首頁的「店家公告」，不需選擇模組；顧客點圖後使用全螢幕檢視與左右切換。這是後台設定效果說明，不另建立前台操作文章。更換或刪除圖片，儲存前仍可取消變更。",
    "蒸足門市 AI 已啟用且環境可用時，公告儲存後會排入圖片辨識；展開「AI 辨識內容」查看活動、日期、地點、參加方式與優惠。等待辨識、辨識中、辨識失敗或未發現活動內容都不代表 AI 已引用；測試預覽會阻擋圖片送往模型，不以預覽沒有辨識當正式失效。",
    "具目前門市公告管理權限可「重新辨識」或「停止引用／恢復引用」。重新辨識會排入處理並可能產生模型用量；停止引用只讓 AI 不採用辨識內容，不會下架公告圖片；恢復引用仍須符合顯示日期、啟用與辨識成功等條件。",
    "多張海報中有活動漏掉？逐張核對顯示日期、是否已停止引用，並展開「AI 辨識內容」對照原圖。公告太長時，AI 可能只讀到活動名稱和日期摘要。回覆少了場次、報名方式或優惠條件，先查原圖，不必因為只有摘要就重新辨識。",
    "AI 只引用目前有效、辨識成功且未停止引用的公告；已到期活動不再當有效活動。圖片中的優惠是公告資訊，不會自動改方案價格或承諾報名成功；與正式方案衝突或文字辨識有誤時由門市核對，必要時停止引用並修正原圖。"
  ],
  "modules": [
    "steamfoot",
    "course",
    "beauty"
  ],
  "permission": "business_hours.view",
  "additionalPermissions": [
    "business_hours.manage"
  ],
  "feature": null,
  "kind": "howto",
  "verification": "source-reviewed",
  "sources": [
    "src/app/(dashboard)/dashboard/image-announcements/page.tsx",
    "src/components/image-announcements/manager.tsx",
    "src/components/image-announcements/carousel.tsx",
    "src/app/api/image-announcements/route.ts",
    "src/app/api/image-announcements/[id]/route.ts",
    "src/components/image-announcements/ai-insight.tsx",
    "src/server/actions/announcement-insights.ts",
    "src/server/services/announcement-insights.ts",
    "src/server/services/announcement-knowledge.ts"
  ]
}];

# 2026-12-12 後台指南盤點驗證

main a1254b4；同一草稿#1429。新增MSG01、更新AI-STORE01；241題15類、166題文章差異待驗（93題歷史證據保留／73題無逐題登入證據）。

- PASS：53檔243項指南測試；指南與計數測試lint；兩題來源引用存在；空白差異檢查。
- 型別：初次因暫存Prisma client與新main schema不符失敗，重生client後重驗，最終結果記PR。generate只本機，不連DB。
- 昨日e7806d4完整遠端CI已成功，不替代本版CI。
- BLOCKED：連線Browser缺originating context；可用cloud browser開啟昨日精確Preview，仍顯示Log in to Vercel，無本版已登入證據。沒有登入後搜索／全文／返回／角色／桌機與iPad證據，新截圖0、清題0。
- SKIPPED：粉專OAuth、收發測試、啟停／套用授權、撤銷、Meta送審、LINE、AI模型、migration及所有業務資料變更；不改其他任務或排程。

新版預覽沿既有operation-guide-preview分支的雙DB隔離／通知封鎖／migration前退出，一次必要自動建置；不手動重建同SHA。來源SHA、CI、部署READY與本版登入頁結果記原PR，不假稱可登入或完整驗收。

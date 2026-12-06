# M5 K5 門市知識價格矛盾提示（2026-12-06）

- 隔離預覽：使用真實的 `ReminderSettingRow` 與 `knowledgeConflicts`／`knowledgeConflictHint`，「門市知識」列的寫法與 `ai-butler-workspace.tsx` 相同，示意資料非正式店家。
- 尺寸：桌機 1366、iPad 橫 1180、iPad 直 820、窄容器 390。
- 結果：提示行皆在列內換行，沒有橫向捲動，字級 14px（與「未儲存」狀態行相同），主控台沒有錯誤。詳見 `results.json` 與截圖。
- 「單次體驗 600 元」含體驗字樣，視為條件價格，不提示（設計如此）。
- 未涵蓋：真實登入後的設定頁、實體 iPad Safari。
- 重現：`node preview-server.mjs`，再執行 `node shot.cjs`。

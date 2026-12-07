# CLI 短效下載簽名事件與修正（2026-12-07）

事件：直接執行 `gh run download` 時，CLI 的 Forbidden 錯誤包含 Azure Blob 短效下載 URL。工具錯誤輸出進入本聊天紀錄，違反不輸出 token 的要求。本文件不重錄 URL、簽名或其他授權值。

## 有效期限與可讀範圍

- 依原錯誤中的非敏感 SAS metadata：最早有效時間為台北16:42:27，授權結束為 **2026-12-07 16:52:32（08:52:32 UTC）**。本輪於16:55:11核對時已過期；沒有重放或重新下載該 URL。
- 權限為 `r`（讀取），資源為單一 blob；指向 QA run `47782397224` 的 `qa-framework-sanitized-regression` ZIP，不是帳號、儲存區清單、原始碼寫入權限或正式站存取憑證。
- GitHub artifact metadata：ID `16043935982`，5499 bytes；產物保存至12/14，**產物保存期限不會延長這一筆 SAS 的授權期限**。
- 上傳白名單是去敏 `report.json`、`report.md` 與安全範圍內的遮罩PNG，不含 DB、密碼、session、trace或HAR。這是依來源程式與workflow核對；受限於下載拒絕，沒有聲稱重新解壓遠端 ZIP 完成逐檔檢查。
- 已知暴露位置是本聊天的 CLI 工具錯誤輸出。另檢查本次 PR 檔案、工作區驗收報告／暫存檔及兩支PR本文；檢查只回報命中數與檔名，不印出值。
- 目前沒有 Azure／GitHub 下載存取稽核，因此不能聲稱沒有其他人取用過。連結已到期且無法寫入，不需撤銷正式憑證；沒有為撤銷過期連結而刪除有效的去敏驗收產物，亦未變更平台權限。

## 必要修正

後續開發代理使用 `node scripts/qa/shared-acceptance/safe-cli.mjs gh …`（或 `git …`）處理相關CLI輸出：

- 失敗時不轉送 stdout／stderr 原文，只提供固定錯誤代碼；403／Forbidden不換路重試。
- 成功時亦遮蔽URL userinfo、路徑、query與fragment，包含JSON跳脫及percent-encoded URL；遮蔽明示的憑證欄位。
- 關閉CLI debug／HTTP trace，限制輸出buffer，避免串流切塊漏掉簽名。此工具是輸出邊界，不授予額外存取權限，也不是任意敏感文字的萬能辨識器；只查必要metadata。
- 對外只提供可自行登入的 GitHub PR／Actions canonical入口，不保存或分享暫時簽名URL。

測試使用公開canary字串，不使用真實簽名。涵蓋URL各部分、編碼、憑證欄位、實際子程序的分段失敗輸出與成功輸出；結果另列本輪驗證證據。

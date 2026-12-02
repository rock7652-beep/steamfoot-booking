# 歷史帳務同步重算（2026-12-03）

## 需求與範圍

修改金額或教師拆帳規則後，同步重算相關歷史課次、營收與月結。沿用原交易、收款日期與稽核，已確認月結新增版本；方案剩餘額度不變。本次不處理店長實際退款作業。

原 PR #1664：https://github.com/rock7652-beep/steamfoot-booking/pull/1664 。目前 Draft，未合併／未正式部署。本次沒有新增 migration，也沒有正式資料寫入。

## 已取得的證據

- 23 個相關套件 231 項通過，另有隔離檢查及追加金額／權限／DOM 重試檢查通過。PGlite 測試涵蓋實際 SQL、原收款更正、分次付款、重送、跨店、月界、月結修訂及交易回滾。
- 變更及相依程式的 TypeScript、ESLint、腳本語法與 diff 檢查通過。全量 TypeScript 曾通過；後續全量重跑遇執行器記憶體限制，最終程式碼完成聚焦相依樹檢查。
- 全量 Vitest 初輪 18,035 項通過。本次回歸差異修正後重驗，剩餘 19 項顧客訊息測試已在乾淨基準 740be15e2 原樣重現。不能宣稱全量 CI 全綠。
- 首次 Preview dpl_63DDBUBbjP9zZpUppEAYBpsfWSCm：編譯、TypeScript、靜態產出成功，但 middleware 258.09 MB 超過 Vercel 250 MB 上限，未部署成功。
- 修正沿用既有隔離 Preview 打包流程，只封存驗收圖片並修剪 trace；沒有提高方案限制或放寬資料隔離。兩檔相關隔離與打包測試 16 項通過。
- 修正後來源 dec759c3849deb5a3b89319477577ed49be6e221，Preview dpl_D1KmJoLzcpHauSsJYfPmQmdUbUjv。建置已證實雙連線指向 steamfoot-preview、通知封鎖，並封存 658 張驗收圖片。建置及 TypeScript 成功，部署 READY。修剪後保守 trace 約 202.53 MB，低於安全預算。瀏覽器已驗證後台登入表單可顯示；登入後流程與 RWD 尚未驗收。

## 待完成驗收

隔離站登入後實際修改金額與比例，核對營收／教師費／月結修訂及剩餘額度；真實 Prisma 多連線與桌機／iPad／窄容器 RWD 尚未完成。DOM 元件檢查不替代登入後流程或實體裝置驗收。Music makeup、Mixed enrollment 與 Sports shared-card 三組隔離 PostgreSQL workflows 通過；完整 CI 與程式審查仍待完成。

## 接續

助理接續既有 PR 與隔離預覽完成驗收、補齊證據；正式合併與部署需另取得使用者授權。

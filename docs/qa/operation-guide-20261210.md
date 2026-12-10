# 2026-12-10 後台指南檢查分層

main2939728847e3169d1c7b2aeced2de61fbb00a004；同一草稿#1429，新增0更新8。

| 群組 | 狀態 | 證據與限制 |
|---|---|---|
| 指南單元／lint／引用 | PASS | 53檔243項；4檔ESLint、8題引用與空白／衝突檢查，239題15類、164題差異待驗，93原證據保留 |
| 完整型別 | PASS | 本機client重生、8GB heap，完整tsc成功，未連DB |
| 共用隔離QA | BLOCKED | ISOLATED_PREREQUISITE_UNAVAILABLE，缺PostgreSQL工具，runtime／DB NOT_CREATED，0 PASS；最終相同候選樹記PR |
| Hosted登入／指南操作 | BLOCKED | 需精確Preview與正常隔離登入；最終觀察記PR |
| 正式交易／LINE／模型／migration | SKIPPED | 未執行，不折算PASS |
| 原功能證據 | SKIPPED | 保留各版本範圍，不折算本版文章登入驗收 |

新回覆頁可能自動接手；需求清單可能自動結案，不以表面讀取當無副作用。只驗文章搜尋／全文／返回、角色與桌機iPad模擬尺寸，無真機或效能宣稱。下一步由指南助理完成本機檢查與精確Preview存取核對。

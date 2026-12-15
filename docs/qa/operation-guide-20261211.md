# 2026-12-11 指南檢查分層

main287ead05，原草稿#1429；新增1更新5，最終來源／CI／Preview觀察只記PR。

| 群組 | 狀態 | 證據與限制 |
|---|---|---|
| 指南單元／lint／來源計數 | PASS | 53檔243項、指南及測試lint／6題引用／空白通過；240題15類、165待驗、93原證據保留 |
| 完整型別 | PASS | 新文章型別引用修正後完整tsc成功；client重生、8GB heap，未連DB |
| 共用隔離QA | BLOCKED | ISOLATED_PREREQUISITE_UNAVAILABLE，缺PG工具，runtime／DB NOT_CREATED；0 PASS，候選相同樹記PR |
| Hosted登入／文章操作 | BLOCKED | 需精確Preview正常隔離登入，尚無本版證據 |
| 模型／LINE／開關／交易／migration | SKIPPED | 非本輪範圍，未執行不當PASS |
| 原功能證據 | SKIPPED | 保留各自版本，不折成本版指南驗收 |

只驗6題搜尋、全文、返回與角色／桌機iPad模擬尺寸；不切即時儲存自動關懷開關，不開可能接手或自動結案的正式畫面。下一步由指南助理完成本機檢查及精確Preview核對。

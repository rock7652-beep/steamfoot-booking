# 2026-12-08 後台指南檢查分層

檢查main `6c6b28971541ce77e796238bbbfe5b7448295c6b`，同一草稿#1429；文章新增0、更新5。最終PR head／部署／CI另記PR說明，不用測試取代登入操作。

| 群組 | 狀態 | 證據與限制 |
|---|---|---|
| 後台指南單元 | PASS | 53檔243項；沒有前台教學加入現行題數 |
| 本機型別與lint | PASS | 完整tsc（先重生本機client，8GB heap）；6檔ESLint |
| 來源引用與計數 | PASS | 5題來源存在、239題15類、164題待驗無新增或清除，93題既有證據保留 |
| 本機共用隔離QA | BLOCKED | qa:acceptance 前置 ISOLATED_PREREQUISITE_UNAVAILABLE；Node24.22.3，但無pg_config；runtime／DB未建立（NOT_CREATED）。沒有安裝或修改Framework繞過 |
| 本版Hosted登入／指南操作 | BLOCKED | 需本次精確Preview及可用的隔離原生登入工作階段；最終觀察記PR |
| 正式交易／模型／實際通知 | SKIPPED | 不屬指南盤點，未執行；不計通過 |
| 原功能PR證據 | SKIPPED | 保留各自SHA、模擬與原生登入層級，不重跑交易或折算本版指南PASS |

本輪沒有功能演算法修改；package.json只整合main QA指令與本草稿原封裝。完整CI與Framework遠端報告未完成前不標完整發布通過；不合併正式站。下一步由指南助理核對本版預覽並唯讀驗5題差異。

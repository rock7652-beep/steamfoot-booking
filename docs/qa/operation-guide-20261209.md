# 2026-12-09 後台指南檢查分層

檢查main `f1085ddc08c82506271d19969715a51cf677276a`，同一草稿#1429；新增0、更新6。最終PR head／Preview／CI／登入觀察只記PR，不以單元或READY替代實際操作。

| 群組 | 狀態 | 證據與限制 |
|---|---|---|
| 後台指南單元 | PASS | 53檔243項，沒有加入退役前台 |
| 型別／lint／來源計數 | PASS | 完整tsc（本機client重生、8GB heap）；5檔ESLint、6題引用存在與衝突／空白檢查；239題15類、164題待驗，93題證據保留 |
| 共用隔離QA | BLOCKED | ISOLATED_PREREQUISITE_UNAVAILABLE；Node24.22.3、無pg_config，runtime／DB NOT_CREATED。未安裝或改Framework繞過；最終候選版本記PR |
| 本版Hosted登入／指南操作 | BLOCKED | 需精確Preview與已登入、確認隔離的正常工作階段；最終觀察記PR |
| 正式交易／實模型／實際通知 | SKIPPED | 非本輪範圍，未執行不計通過 |
| 原功能PR證據 | SKIPPED | 原版本範圍保留，不重跑或折算本版指南PASS |

需求清單讀取可能自動結案；驗收只開指南，不讀正式顧客需求。情境02／05／06／08／09／10選測文章與權限、桌機與iPad模擬尺寸；其餘無效能或真機宣稱。本輪無功能演算法修改，不改預約／共卡／扣點／收款規則。下一步由指南助理完成本機檢查並核對本版Preview登入。

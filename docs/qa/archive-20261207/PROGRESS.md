> 歷史QA進度，不是現行配置要求。


## 2026-12-07：#1713／#1714 補驗與獨立審查交接

使用者指定先備妥兩支PR的Claude Code審查交接包；本環境沒有Claude CLI或已配置workflow，沒有冒稱已執行獨立審查。[交接包](https://github.com/rock7652-beep/steamfoot-booking/blob/e0caa99b69fa9aad962f746a68bc0e39e0f86009/steamfoot-acceptance-framework-mvp/CLAUDE_REVIEW_HANDOFF.md)固定#1713來源2389026，Framework補驗程式3797431；僅進入原Draft #1714，不改#1713產品分支。新增同一拋棄式執行器的native-ui補驗選案、四模組MANAGER合成身分（與OWNER分開）、原生頁面／權限／HQ三態／RWD檢查；保留既有444項證據，不加總或拿fixture替代原生帳務。[本輪交接盤點](remaining-1713.summary.json)37 PASS／0 FAIL／24 BLOCKED／4 SKIPPED；受阻中止，非完整run通過。原始37／11／13／4同時保留，11項停止後連帶錯誤於盤點列BLOCKED；取消分類已修正並加入回歸，37項不受修正影響的有效PASS不重跑。已確認隔離schema缺原生SportsStagingSessionRule，四模組完整業務／HQ／帳務／真機仍缺；全部身分與DB銷毀。兩支PR本輪留言同步完整限制；未全通，不可發布。

[CLI短效簽名事件](../CLI_OUTPUT_INCIDENT.md)確認單一去敏QA產物的只讀授權已於台北16:52:32過期，已知暴露在聊天工具錯誤輸出；沒有下載存取稽核，不能聲稱無他人取用。新增safe-cli輸出邊界及永久操作規範，四項canary遮蔽測試、全52項Framework合約、變更ESLint通過。未變更正式資料／權限／功能開關，沒有合併或正式部署。負責者：Codex；下一步按兩支PR交接包保留未驗項目，交由Claude Code獨立審查；交接包完成不代表已受審。


## 2026-12-07：#1714 拋棄式預設完成首例驗證

使用者核准以拋棄式隔離環境為唯一預設、Hosted 按需要補驗，取代下方早期要求維護者綁定固定帳號／GitHub Environment 的下一步。接續原 #1714，與 #1713 保持獨立。已整併自建 PG、精確來源、自動選案、合成身分、原生登入、非零原生購買／補課／月結／教師付款及測後銷毀，清除舊獨立登入流程及九角色強制 gate，保留四態與全部既有 UI／發布規範。

#1713 精確來源2389026首例：444 PASS／0 FAIL／5 BLOCKED／0 SKIPPED；另47項Framework合約、TypeScript、ESLint及whitespace通過。九身分原生登入、實際音樂會員頁六尺寸、3200元四堂與400元拆帳／實付均有實證；續跑9 PASS／0 FAIL／5 BLOCKED／13 SKIPPED，不重算前輪PASS。兩輪自建資料庫與身分均銷毀，沒有正式寫入、通知、合併或部署。[完整證據及五項缺口](SIMPLIFIED_VALIDATION.md)。管理者不需設定Secrets、Environment或固定帳號。負責者：Codex；下一步核對原Draft PR #1714的遠端CI，保持未驗項目與發布授權邊界。


## 2026-12-07：Hosted QA 安全配置接續

接續#1714，以#1713最新2389026／既有READY Preview為受評目標；僅讀設定名稱與scope、合成身分有效性布林及限定QA非零資料是否存在。GitHub secret metadata回403，不解密或換憑證繞過；Cloud無受管綁定，音樂候選SUSPENDED且無密碼，完整帳務baseline與fresh runtime evidence仍缺。新增安全profile入口、九身分先驗gate、精確target-source原生validator委派、browser子程序不繼承credential/token；核心／Chromium／Hosted合約42 PASS及PG adapter6 PASS。Hosted113案維持0 PASS／0 FAIL／113 BLOCKED／0 SKIPPED，未嘗試登入，不以框架單元或舊角色證據代替。沒有正式資料、權限／開關、通知、合併或部署動作。[安全綁定入口與完整缺口](https://github.com/rock7652-beep/steamfoot-booking/blob/e0caa99b69fa9aad962f746a68bc0e39e0f86009/steamfoot-acceptance-framework-mvp/HOSTED_SETUP.md)。負責者：Codex；下一步由環境維護者從合法Vault來源綁定受保護profile並提供有效音樂測試會員reference，之後接續Hosted。

## 2026-12-07：獨立 Automated QA Framework MVP

使用者核准先提交原規劃再獨立實作；分支 `codex/acceptance-framework-mvp`、Draft PR #1714，沒有加入 #1713。沿用 Playwright／原生認證／PostgreSQL，新增測試端 registry、隔離前檢、四模組三角色／RWD、唯讀收據、續跑與四態去敏報告，並更新 AGENTS／PR template。未改產品頁面、登入 provider 或正式資料，支線自動部署關閉，未合併／部署／外發。實作入口與驗證、尚缺的 hosted 配置及原生財務測試差異見 [MVP 驗證紀錄](https://github.com/rock7652-beep/steamfoot-booking/blob/e0caa99b69fa9aad962f746a68bc0e39e0f86009/steamfoot-acceptance-framework-mvp/VALIDATION.md)。Framework／PG adapter共41 PASS，既有單元287 PASS；同程式遠端CI及本機相同UTC環境PG服務37 PASS，原台北環境3項差異保留、不冒稱已修復跨時區一致性。九種身分類型分輪原生認證有實證（8項Email表單＋1項既有手機provider），不冒稱手機表單UI或113案已通過。本機服務已停止。負責者：Codex；下一步在環境維護者完成安全綁定後接續 hosted 矩陣，保留必要未通過項目。

# 必要 Hosted 補驗（非預設配置）

2026-12-07 使用者已取代先前「維護九帳號、建立 GitHub Environment、綁定 QA_HOSTED_PROFILE 後才開始驗收」的方案。日常流程見 [README](README.md)：拋棄式資料庫、自動合成身分及原生操作，不需管理者配置 Secrets。

Hosted 只驗本機不能證明的事實：精確部署 SHA／READY、HTTPS／網域／Secure Cookie／redirect、受管資料庫及 runtime 差異、必要外部 sandbox 整合與真機。使用既有合法連線；不關閉部署保護、不解密平台既有密鑰、不重設固定帳號、不改正式功能開關。

若特定補驗確需原生 Hosted 登入，可由既有已授權隔離執行器建立短期合成身分並清理。缺少合法存取時將該項 BLOCKED，集中提出最小授權與受保護入口，不能因此阻擋無依賴的拋棄式業務測試。

可選 adapter：`npm run qa:hosted -- --only music.CUSTOMER.rwd`。只在已有受保護 runtime 時消費記憶體 `QA_HOSTED_PROFILE`（形狀見 `hosted-profile.example.json`），並委派 exact-source 的原有 Preview validator；這不是要求建立 GitHub Environment、維護長期 profile 或跑滿九角色。範圍外記 SKIPPED，必要未驗不能當 PASS。只允許明確 `.invalid` 合成身分，不保留固定 staging HQ 例外。

## 歷史盤查與尚缺證據

先前盤查 #1713 `2389026bda02cdfb69c7cabaa9636e774a79e2c2`，既有 Preview `dpl_CYRDQhH1PHULM1HFfvSrCGBFpihB` 曾為 READY 且來源相符；這不是永久有效的 runtime 證據。GitHub Secret metadata API 曾回 403，Cloud 無綁定；未嘗試繞過或解密。先前 Hosted113為0 PASS／0 FAIL／113 BLOCKED／0 SKIPPED，登入嘗試0，保留為歷史結果，不移植為新範圍結果。

#1713 仍須以本次報告分清原生業務／登入／UI／財務與 Hosted／實機。手機登入 UI、跨主機時區、實體 iPad／Safari／LIFF 各自保留；原生 phone provider、UTC PG 或 Chromium 模擬通過均不能替代。

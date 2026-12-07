# #1714 Claude 獨立審查修正

審查來源：[留言7478679510](https://github.com/rock7652-beep/steamfoot-booking/pull/1714#issuecomment-7478679510)，受審版本e0caa99；本輪只修正原Draft #1714，不合併、不部署、不修改#1713產品分支。

## 修正對照

- P1-A：依既有測試選案；一般UI不再需要補課fixture，不啟動Next／無關PG回歸。必要未驗UI等列release BLOCKED；缺少／未執行的必要可執行測試仍阻擋CI。整體complete不因CI綠色而變真。
- P1-B：移除專用adapter、注入式補課fixture、來源版本鎖、特定頁面／案例名稱及矩陣。個別功能沿用原功能PR自己的測試和QA腳本；歷史證據封存，沒有在共用runner維護另一份功能案例。
- P1-C：抽出既有course-mixed-enrollment seed的migration table擷取方式，兩處共用；自建PG由同樣來源補齊raw表，並核對server data_directory與結構存在。
- 安全／成本：私人Unix socket與HOME、PID啟動時間校驗、SIGKILL watchdog、stale owned紀錄重收；停止失敗保留data。套件改為已核對安裝的連結，預設不啟動Next，不再重複複製。
- 減法：刪除Hosted矩陣／profiles／DB adapter／專用browser斷言／重複回歸CLI／過時配置文件；AGENTS只保留開發與發布章節內的簡短入口，PR驗證段合併。

## 驗證

使用真實既有測試及本地臨時來源commit（只加註解，不改產品行為）觸發diff；不移動分支、不推送假樣例。[去敏報告與版本](framework-gate-scenarios-20261207.json)記錄每列來源與runner，PASS數是assertion數，這是Framework gate回歸，不是#1713原生UI已完成。

| 情境 | PASS | FAIL | BLOCKED | SKIPPED | CI gate |
|---|---:|---:|---:|---:|---|
| 一般UI | 1 | 0 | 2 | 2 | 通過，未啟PG／Next／補課fixture |
| 補課 | 627 | 0 | 2 | 0 | 通過，擴大四模組 |
| 高風險帳務 | 327 | 0 | 2 | 0 | 通過，真實PG回歸 |
| 故意缺少必要PG suite | 324 | 0 | 3 | 0 | 正確拒絕（exit 1） |
| 故意加入失敗斷言 | 1 | 1 | 2 | 1 | 正確拒絕（exit 1） |

各列必要release證據仍BLOCKED、complete=false，沒有折算成PASS；全部cleanup=DESTROYED。初次補課回歸發現audit helper轉交URL時漏ownership marker，已修正；冷HOME下PGlite constraint單元接近原5秒預設budget，採通用15秒冷啟動test budget，不改DB pool／交易timeout或測試自己的明示限制。其他有效情境保留原版本不重跑，CI會在最終來源統一重驗。

另：25項Framework／Chromium／清理與遮蔽合約通過；2項真實私人PG／Prisma／raw schema／SIGKILL回歸通過；既有URL guard 32項通過。TypeScript、變更ESLint與whitespace通過。watchdog在回覆ready後才允許啟動PG；篡改紀錄／外部cwd程序不會被清理，graceful SIGTERM及owner SIGKILL均有實測。必要測試缺檔／pending與失敗斷言不會被寬鬆gate吞掉。

相較Claude受審e0caa99，JS/TS源碼（含測試，不含文件／JSON／YAML）+501／-1683，淨減1182行。刪除10個舊runner／adapter／專用案例／測試檔及9個過時配置／文件；regression只留既有suite清單。歷史證據與事件文件移至docs/qa。一般UI不再複製node_modules或啟Next；已核對的安裝以連結重用。

Actions改驗證其實際PR merge tree／dispatch ref並記錄精確SHA，未合併PR，也不冒稱是Hosted Preview head；舊功能分支可直接得到main已有的共用工具。新增raw migration初始化在原seed及Framework共用，沒有第二份DDL定義或新管理者設定。

## 剩餘界線

功能原生UI、角色／跨店交易授權、UI帳務與獨立預期值、HQ三態、RWD互動、精確Hosted及真機仍依各PR實際依賴補證；自動檢查成功不是發布授權。初始化是沿用已知原生工作台所需DDL，新增raw SQL需求仍須由功能PR擴充並實測，不能宣稱所有schema永久完整。watchdog／next-start收尾依賴Linux、UID和/proc；主機整體中斷仍由下次啟動重收，不能保證斷電時立即執行。

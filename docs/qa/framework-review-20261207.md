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

各列必要release證據仍BLOCKED、complete=false，沒有折算成PASS；全部cleanup=DESTROYED。初次補課回歸發現audit helper轉交URL時漏ownership marker，已修正；冷HOME下PGlite constraint單元接近原5秒預設budget，採通用15秒冷啟動test budget，不改DB pool／交易timeout或測試自己的明示限制。其他有效本機情境保留原版本。更正：原run47814046093因rg不存在而靜默略過情境回歸，不能作為五情境的遠端執行證據；見下方第二輪修正。

另：25項Framework／Chromium／清理與遮蔽合約通過；2項真實私人PG／Prisma／raw schema／SIGKILL回歸通過；既有URL guard 32項通過。TypeScript、變更ESLint與whitespace通過。watchdog在回覆ready後才允許啟動PG；篡改紀錄／外部cwd程序不會被清理，graceful SIGTERM及owner SIGKILL均有實測。必要測試缺檔／pending與失敗斷言不會被寬鬆gate吞掉。

相較Claude受審e0caa99，JS/TS源碼（含測試，不含文件／JSON／YAML）+501／-1683，淨減1182行。刪除10個舊runner／adapter／專用案例／測試檔及9個過時配置／文件；regression只留既有suite清單。歷史證據與事件文件移至docs/qa。一般UI不再複製node_modules或啟Next；已核對的安裝以連結重用。

Actions改驗證其實際PR merge tree／dispatch ref並記錄精確SHA，未合併PR，也不冒稱是Hosted Preview head；舊功能分支可直接得到main已有的共用工具。新增raw migration初始化在原seed及Framework共用，沒有第二份DDL定義或新管理者設定。

## 剩餘界線

功能原生UI、角色／跨店交易授權、UI帳務與獨立預期值、HQ三態、RWD互動、精確Hosted及真機仍依各PR實際依賴補證；自動檢查成功不是發布授權。初始化是沿用已知原生工作台所需DDL，新增raw SQL需求仍須由功能PR擴充並實測，不能宣稱所有schema永久完整。watchdog／next-start收尾依賴Linux、UID和/proc；主機整體中斷仍由下次啟動重收，不能保證斷電時立即執行。

## 第二輪：僅修正兩項 P1 與 Node 前置檢查

依[複審7481814592](https://github.com/rock7652-beep/steamfoot-booking/pull/1714#issuecomment-7481814592)，前輪三項P1已解除。本輪不處理其餘P2／P3，不改選案策略、產品功能、正式設定或資料。

- P1-1：workflow用既有grep；git diff獨立於if執行，明示set -euo pipefail。情境命令經tee保存TAP，非零仍傳到CI。直接執行同一段workflow shell的合約，證明diff失敗、驗收失敗均非零，只有沒有變更才略過。每列情境輸出精確來源、runner/hash、四態、原生assertion數、exit及cleanup，並上傳原報告與TAP；必須以新run逐列證據認定五情境已跑，不能只看step success。
- P1-2：retry只沿用確實有結果、全數必要PASS、每份scope檔案均有assertion、來源／base／runner hash相符、已結束且前置／清理成功的群組。舊報告缺失、無結果、未完成或版本不符，全部重跑。真實CLI反例先以不可用PG工具造成前置失敗，再retry：工具仍不可用時必須exit1、零原生測試；恢復後必須真正跑unit和PG才能exit0。
- 最新main相容：其新原生PG測試使用既有`*_PG_URL`輸入；僅從已選PG測試識別該命名，綁到當次私人cluster的postgres資料庫，沿用測試自行建schema與清理；不建立特定功能案例或要求外部憑證。初驗三項必要assertion未執行時保留BLOCKED，沒有算PASS。
- Node：低於24在來源／DB解析前以固定NODE_24_OR_NEWER_REQUIRED原因BLOCKED；不新增環境配置。

本機main 72138e7a8合成merge tree 69eca2dc9：28合約通過、ESLint通過；五情境及retry的6個subtest全部通過（含parent共7 PASS）。補課660 PASS／2 release BLOCKED；retry仍受阻時exit1、native=0，恢復後327 PASS（native=324）／2 release BLOCKED、exit0；全部DESTROYED。精確來源、runner/hash、四態與exit均有TAP紀錄。新Actions run及最終head結果以本輪PR交接留言記錄。先前JSON仍僅保留各版本的本機歷史證據，不能當新CI結果。合併／部署仍未授權。

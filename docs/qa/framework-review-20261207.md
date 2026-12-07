# #1714 Claude 獨立審查修正

審查來源：[留言7478679510](https://github.com/rock7652-beep/steamfoot-booking/pull/1714#issuecomment-7478679510)，受審版本e0caa99；本輪只修正原Draft #1714，不合併、不部署、不修改#1713產品分支。

## 修正對照

- P1-A：依既有測試選案；一般UI不再需要補課fixture，不啟動Next／無關PG回歸。必要未驗UI等列release BLOCKED；缺少／未執行的必要可執行測試仍阻擋CI。整體complete不因CI綠色而變真。
- P1-B：移除專用adapter、注入式補課fixture、來源版本鎖、特定頁面／案例名稱及矩陣。個別功能沿用原功能PR自己的測試和QA腳本；歷史證據封存，沒有在共用runner維護另一份功能案例。
- P1-C：抽出既有course-mixed-enrollment seed的migration table擷取方式，兩處共用；自建PG由同樣來源補齊raw表，並核對server data_directory與結構存在。
- 安全／成本：私人Unix socket與HOME、PID啟動時間校驗、SIGKILL watchdog、stale owned紀錄重收；停止失敗保留data。套件改為已核對安裝的連結，預設不啟動Next，不再重複複製。
- 減法：刪除Hosted矩陣／profiles／DB adapter／專用browser斷言／重複回歸CLI／過時配置文件；AGENTS只保留開發與發布章節內的簡短入口，PR驗證段合併。

## 驗證

本節在實測後補入三種情境、必要檢查缺失反例、合約／PG／格式檢查與程式碼增減量。不以保留的歷史PASS冒稱新版完整產品UI驗收。

## 剩餘界線

功能原生UI、角色／跨店交易授權、UI帳務與獨立預期值、HQ三態、RWD互動、精確Hosted及真機仍依各PR實際依賴補證；自動檢查成功不是發布授權。初始化是沿用已知原生工作台所需DDL，新增raw SQL需求仍須由功能PR擴充並實測，不能宣稱所有schema永久完整。watchdog／next-start收尾依賴Linux、UID和/proc；主機整體中斷仍由下次啟動重收，不能保證斷電時立即執行。

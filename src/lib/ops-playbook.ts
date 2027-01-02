// The reviewed repair knowledge of the ops center: one entry per known cause. It lives in git on purpose, so a
// new cause, a higher repair level or a "confirmed" root cause can only arrive through a reviewed pull request.
// Nothing here executes; the level states what the system may do by itself:
//   L0 watch and tell the store   L1 safe automatic retry   L2 needs a code fix   L3 needs a human decision
export type OpsLevel="L0"|"L1"|"L2"|"L3";
export type Playbook={
  level:OpsLevel;
  /** confirmed: reproduced by a test. suspected: matches the evidence. unknown: evidence is missing. */
  certainty:"confirmed"|"suspected"|"unknown";
  symptom:string; cause:string; repair:string; proof:string; rollback?:string;
  files?:string[]; tests?:string[]; pr?:number;
};
const resend="不補發已失去時效的訊息，也不重送交易。";
const samePath="同一作業之後兩次成功，相隔至少 1 小時，且後一次距異常滿 24 小時。";
const sameTask="以原紀錄本身完成為準。其他訊息或對話成功不算數。";
const human="須由總部查核後結案。系統沒有可自動證明恢復的資料。";

export const playbooks={
  SLOW_OPERATION:{level:"L2",certainty:"unknown",symptom:"既有作業計時記錄到至少一次過慢的伺服器作業：操作 3 秒以上，背景作業 10 秒以上。每 15 分鐘、同一作業只計一筆。",
    cause:"僅能確認耗時超過門檻；請求放大、資料庫或外部服務需由原計時日誌與查詢明細佐證。",
    repair:"核對同一作業的計時階段、請求數及最近部署，修正已證實的瓶頸。系統不重新送出原操作。",
    proof:"同一情境重測並核對請求數、完整資料可用時間；由總部確認結案。"},
  CARD_NOTICE_POOL:{level:"L2",certainty:"confirmed",
    symptom:"課程低堂數、到期或體驗關懷提醒沒有送出，紀錄顯示「發送結果未確認」。",
    cause:"發送時已占用唯一的資料庫連線，又向外部要第二條連線，等到逾時。訊息並未送到 LINE。",
    repair:"改用同一條連線完成檢查與發送。"+resend,proof:sameTask+"原提醒若不再需要，由總部確認結案。",
    rollback:"還原共用發送函式即可，未變更資料結構。",
    files:["src/server/services/course-card-notification-delivery.ts"],tests:["course-card-notification-pool.pg","transaction-connection-guard"]},
  CALENDAR:{level:"L2",certainty:"suspected",
    symptom:"開啟課表時，固定課同步失敗。",
    cause:"大量固定課在同一筆交易展開，占住唯一的資料庫連線，造成等待與交易逾時。兩筆就緒檢查的原因未確認。",
    repair:"#1800 已改為分批展課。不重送交易。",proof:"實際展課後核對課次、名單及扣堂。需兩次通過，相隔至少 1 小時，且後一次距異常滿 24 小時。",
    rollback:"還原 #1800。已展開的課次保留。",
    files:["src/server/services/sports-permanent-series.ts"],tests:["calendar-ops-31","course-mixed-enrollment.pg"],pr:1800},
  AUDIT:{level:"L1",certainty:"suspected",symptom:"操作已完成，但操作紀錄沒有寫入。",
    cause:"寫入紀錄時資料庫暫時無法使用。",repair:"系統以原識別碼補寫，不重做原操作。",
    proof:"逐筆核對門市、操作人、動作與對象。",files:["src/server/services/operation-audit-outbox.ts"],tests:["ops-lifecycle.pg"]},
  NOTICE_RETRY:{level:"L1",certainty:"suspected",symptom:"通知沒有送出。",cause:"LINE 暫時沒有接受，或回應中斷。",
    repair:"系統以同一識別碼重試，最多 5 次、23 小時。超過後停止，不重複通知。",proof:sameTask},
  MESSAGE:{level:"L3",certainty:"unknown",symptom:"有訊息沒有送出。",cause:"目前證據不足以判斷原因。",
    repair:"請核對發送紀錄，視需要人工聯絡顧客。"+resend,proof:sameTask},
  LINE_QUOTA:{level:"L0",certainty:"confirmed",symptom:"LINE 官方帳號無法再發送訊息。",cause:"已達當月訊息上限。",
    repair:"請店長核對 LINE 官方帳號額度。系統不購買額度，也不補發。",proof:"同店官方帳號恢復發送。"+samePath},
  AI_CLAIM:{level:"L2",certainty:"suspected",symptom:"AI 客服想說已完成操作，但沒有執行紀錄。",
    cause:"回覆兩次都未通過檢查，系統已擋下並改用保底回覆。",repair:"以相同情境重測並修正 AI 指示或工具。不補發原訊息。",
    proof:"相同情境重測通過後，由總部確認結案。其他對話成功不算數。",
    files:["src/server/services/store-ai-dialogue.ts"]},
  AI_PRICE:{level:"L2",certainty:"suspected",symptom:"AI 客服想報出未核准的價格。",
    cause:"回覆兩次都未通過檢查，系統已擋下並改用保底回覆。",repair:"核對門市價目與該情境，修正後重測。不補發原訊息。",
    proof:"相同情境重測通過後，由總部確認結案。其他對話成功不算數。",files:["src/server/services/store-ai-dialogue.ts"]},
  AI_CHECK:{level:"L2",certainty:"suspected",symptom:"AI 客服的回覆未通過檢查。",
    cause:"回覆兩次都未通過檢查，系統已擋下並改用保底回覆。",repair:"以相同情境重測並修正。不補發原訊息。",
    proof:"相同情境重測通過後，由總部確認結案。其他對話成功不算數。",files:["src/server/services/store-ai-dialogue.ts"]},
  AI_SERVICE:{level:"L1",certainty:"suspected",symptom:"AI 客服暫時無法回覆。",cause:"AI 服務逾時或暫時中斷。",
    repair:"下一則訊息會重新連線，不補發原訊息。",proof:samePath},
  RUN:{level:"L1",certainty:"unknown",symptom:"排程沒有完整完成。",cause:"部分工作失敗，須看執行紀錄才能確定原因。",
    repair:"排程會依時再執行。既有備援只補跑未完成的部分，不重複發送。",proof:samePath},
  RUN_DEFECT:{level:"L2",certainty:"confirmed",symptom:"排程有工作沒有完成。",cause:"至少一項失敗來自系統內部的程式或資料。",
    repair:"依失敗階段與原因定位並修正。不手動重跑，也不補發。",proof:samePath,files:["src/server/services/ops-heartbeat.ts"],tests:["ops-run"]},
  LATE:{level:"L3",certainty:"unknown",symptom:"排程沒有按時執行。",cause:"平台排程停止、設定遺漏或執行逾時。",
    repair:"請核對 Vercel 排程與最近一次部署。",proof:samePath},
  DB_TRANSACTION:{level:"L2",certainty:"suspected",symptom:"操作時資料庫連線或交易逾時。",
    cause:"長交易或交易內重複要求連線，占滿唯一的資料庫連線。",repair:"定位該交易後修正。未確認寫入結果前不重送。",proof:human},
  FEATURE_EXPIRED:{level:"L3",certainty:"confirmed",symptom:"門市有一項功能已到期，目前無法使用。既有設定與資料保留。",
    cause:"總部設定的到期日已過，且門市方案沒有包含這項功能。",repair:"請到該店的功能設定延長到期日，或改為鎖定／隱藏。系統不自行續期。",
    proof:"總部延長、清空到期日，或改為鎖定／隱藏後自動結案。決定不續期時，也可直接查核結案。",
    files:["src/server/services/feature-expiry.ts"],tests:["feature-expiry.pg"]},
  RATE:{level:"L0",certainty:"suspected",symptom:"外部服務拒絕請求。",cause:"呼叫太頻繁，達到服務限制。",repair:"核對呼叫頻率與額度。",proof:human},
  NETWORK:{level:"L0",certainty:"suspected",symptom:"外部服務沒有回應。",cause:"連線中斷或名稱解析失敗。",repair:"核對該服務狀態。",proof:human},
  PERMISSION:{level:"L3",certainty:"suspected",symptom:"操作被權限檢查擋下。",cause:"角色或資料存取範圍不符。",repair:"核對權限設定。系統不自行變更權限。",proof:human},
  UNIQUE_VIOLATION:{level:"L2",certainty:"suspected",symptom:"資料沒有寫入。",cause:"已有相同的唯一資料。",repair:"先核對原紀錄，不重送。",proof:human},
  FK_VIOLATION:{level:"L2",certainty:"suspected",symptom:"資料沒有寫入。",cause:"關聯資料不存在，或仍被使用。",repair:"核對關聯資料。",proof:human},
  ENV_MISSING:{level:"L3",certainty:"suspected",symptom:"功能無法啟動。",cause:"缺少必要的環境設定。",repair:"由管理者補上設定。系統不變更正式設定。",proof:human},
  UNKNOWN:{level:"L3",certainty:"unknown",symptom:"系統記錄到一筆錯誤。",cause:"目前證據不足。",repair:"請核對來源紀錄。未確認寫入結果前不重送。",proof:human},
} satisfies Record<string,Playbook>;
export type OpsCause=keyof typeof playbooks;

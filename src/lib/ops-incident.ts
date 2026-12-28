export const firstCase = {
  id:"OPS-1800", title:"固定課同步與連線逾時", repair:"58d6035c",
  status:"待確認恢復",
  // Matched against the verified 31 original UTC events, never a broad date range.
  originalTimes:[1798122351261,1798122351277,1798122351285,1798122351302,1798122351324,1798122354086,1798122356336,1798122374882,1798122375004,1798122377301,1798122379455,1798180459381,1798180464045,1798180605611,1798180607276,1798180607545,1798180610120,1798210118635,1798210123704,1798210143554,1798210158545,1798210158571,1798210158599,1798210158627,1798210163639,1798210199143,1798210297296,1798304445197,1798304446708,1798304446839,1798304449801],
  deployed:"2026-12-28T08:26:44.306Z", observations:31,
  signals:["POOL_WAIT","TX_EXPIRED","TX_LOST","READINESS_CHECK"],
  evidence:"12/24～12/27 共 31 筆，含連線等待 21、交易過期 3、交易失效 5、就緒檢查 2。兩筆就緒檢查的底層原因未確認。",
  deployment:"正式部署已核對。仍需確認同店實際展課成功、課次及名單完整，並核對同類錯誤是否復發。",
} as const;

export type OpsRow={findings?:string[]|null;recovered?:boolean;hypothesis?:string|null;cycle?:number;closed?:Date|null;verified?:Date|null;closures?:Date[]|null;source:string;code:string;scope:string;store:string|null;industry:string|null;recent?:Date[];count:number;first:Date;last:Date};
export const labels:Record<string,string>={
  AUDIT:"紀錄補寫",RUN:"排程執行",CALENDAR:firstCase.title,POOL_WAIT:"等待連線逾時",TX_EXPIRED:"交易過期",TX_LOST:"交易失效",READINESS_CHECK:"固定課就緒檢查",
  STORE_MISSING:"店舖資訊",ENV_MISSING:"系統設定",EXTERNAL_API:"外部服務",FK_VIOLATION:"資料關聯",MISSING_FIELD:"資料欄位",UNIQUE_VIOLATION:"重複資料",
  DB_CONNECTION:"資料庫連線",AUTH:"登入驗證",PERMISSION:"權限檢查",UNKNOWN:"待分類",
  LINE_QUOTA:"LINE 每月額度已用完",FAILED:"執行失敗",ERROR:"服務錯誤",PARTIAL:"部分失敗",
  COMPLETED_WITH_ERRORS:"部分異常",STALE:"超過 30 分鐘未完成",
};
export function opsVisible(role:string,scope:string|null,storeView:boolean){
  return role==="ADMIN" && scope===null && !storeView;
}
export function classify(row:OpsRow){
  const candidate=!row.closed && row.source==="系統" && firstCase.signals.some(s=>s===row.code)
    && row.last.getTime()>=Date.parse(firstCase.deployed);
  const owner=row.code==="LINE_QUOTA"?"門市處理":"總部查核";
  const advice=owner==="門市處理"?"請店長核對 LINE 官方帳號額度。系統不購買額度或補發。":
    candidate?"核對 #1800 的門市及課表路徑。訊號相似，尚未確認復發。":
    row.source.startsWith("排程")?"核對主批次、備援和已送達紀錄，避免重複發送。":
    "核對來源紀錄、影響範圍與最近成功操作。未確認寫入結果前不要重送。";
  return {candidate,owner,advice};
}

export function incidentStatus(row:OpsRow){
 if(row.closed)return "已結案";
 if(row.verified)return "觀察中";
 if((row.cycle??1)>1)return "復發重開";
 if(row.code==="AUDIT")return "修復中";
 if(row.code==="LINE_QUOTA")return "待店長處理";
 return row.source===firstCase.id?firstCase.status:"待查核";
}

const reasons:Record<string,string>={
 POOL_WAIT:"連線池未在期限內提供可用連線。請核對長交易和同時請求量。",
 TX_EXPIRED:"交易超過有效時間，須先查明是否已寫入。",
 TX_LOST:"交易識別已失效，需核對連線與交易生命週期。",
 READINESS_CHECK:"固定課就緒檢查未通過，尚無證據區分版本與權限問題。",
 RATE:"服務端限制請求頻率，需核對額度與呼叫頻率。",
 NETWORK:"連線中斷或名稱解析失敗，需核對服務可用性。",
 PERMISSION:"權限檢查失敗。請核對角色與資料存取範圍。",
 UNIQUE_VIOLATION:"寫入內容與既有唯一值衝突，請先核對原紀錄。",
 FK_VIOLATION:"關聯資料不存在或仍被引用。",
 ENV_MISSING:"執行環境缺少必要設定。",
 CALENDAR:"固定課展開曾出現連線等待與交易逾時。需再次確認課次與名單。",
 LINE_QUOTA:"LINE 官方帳號已達當月訊息上限。",
 AUDIT:"操作稽核曾寫入失敗，原操作無須重做。底層失敗原因尚待確認。",
 RUN:"排程失敗、部分完成或逾時。須核對各子任務結果。",
};
export function explainOps(r:OpsRow){
 const inferred=!reasons[r.code]&&r.hypothesis&&reasons[r.hypothesis];
 const findings=[
  r.findings?.includes("OPERATION_CLAIM")?"客服回覆宣稱已執行操作，但缺少執行證據。":"",
  r.findings?.includes("UNAPPROVED_PRICE")?"客服回覆含未經核准的價格。":"",
 ].filter(Boolean).join("");
 const reason=findings||reasons[r.code]||(inferred?"可能原因 · "+inferred:"目前證據不足，保留原案等待查核。");
 const action=r.recovered?"既有提醒備援已完成本次重跑，不重複發送。":
 findings?"沿用客服驗證機制，核對工具執行結果與核准價目。系統不會補發原訊息。":
 r.code==="AUDIT"?"系統按原識別碼補寫稽核，逐筆核對門市、操作人、動作與對象。":
 r.code==="CALENDAR"?"同步修正已部署。系統只在實際展課後核對課次與名單，不重送交易。":
 r.code==="LINE_QUOTA"?classify(r).advice:r.closed?"已從來源確認恢復，未重送操作。":classify(r).advice;
 return {reason,action};
}
export function groupOps(r:OpsRow){
 if(r.closed)return "已結案";
 if(r.verified)return "觀察中";
 return r.code==="AUDIT"?"修復中":"待處理";
}
